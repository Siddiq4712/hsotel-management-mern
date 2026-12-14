import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import { PermissionButton as Button } from '../common/PermissionControls';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Input, Select, Space, Table, Tag, Typography } from 'antd';
import { RefreshCw } from 'lucide-react';
import Alert from '../common/WorkspaceAlert';
import StudentRequestPage from './StudentRequestPage';
import { RequestPanel, RequestSearch, requestPagination } from '../common/RequestQueue';
import ComplaintPhotos from '../common/ComplaintPhotos';
import { studentAPI } from '../../services/api';
import moment from 'moment';

const { Text, Paragraph } = Typography;

const complaintCategories = [
  { value: 'room', label: 'Room Issues', description: 'Problems related to your room, bed, or fixtures.' },
  { value: 'mess', label: 'Mess Issues', description: 'Food quality, dining hall, or mess service issues.' },
  { value: 'facility', label: 'Facility Issues', description: 'Problems with hostel common facilities or utilities.' },
  { value: 'maintenance', label: 'Maintenance', description: 'Electrical, plumbing, carpentry, or repair requests.' },
  { value: 'discipline', label: 'Discipline Issues', description: 'Behavioral or hostel rule-related concerns.' },
  { value: 'other', label: 'Other', description: 'Any other hostel-related issue.' },
];

const complaintPriorities = [
  { value: 'low', label: 'Low', color: 'green' },
  { value: 'medium', label: 'Medium', color: 'blue' },
  { value: 'high', label: 'High', color: 'orange' },
  { value: 'urgent', label: 'Urgent', color: 'red' },
];

const statusConfig = {
  submitted: { color: 'gold', label: 'Submitted' },
  in_progress: { color: 'blue', label: 'In progress' },
  resolved: { color: 'green', label: 'Resolved' },
  closed: { color: 'default', label: 'Closed' },
};

const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const empty = { subject: '', category: '', priority: 'medium', description: '' };

export default function MyComplaints() {
  const { message } = useWorkspaceFeedback();
  const [values, setValues] = useState(empty);
  const [photos, setPhotos] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const fileInput = useRef(null);
  const submitting = useRef(false);

  const selectedCategory = complaintCategories.find(c => c.value === values.category);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await studentAPI.getMyComplaints();
      setComplaints(response.data.data || []);
    } catch (error) {
      message.error(error.message || 'Could not load complaints.');
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => () => {
    photos.forEach(item => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
  }, [photos]);

  const reset = () => {
    photos.forEach(item => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
    setValues(empty);
    setPhotos([]);
    if (fileInput.current) fileInput.current.value = '';
  };

  const change = e => setValues(v => ({ ...v, [e.target.name]: e.target.value }));

  const handlePhotoSelect = e => {
    const picked = Array.from(e.target.files || []);
    if (!picked.length) return;
    const remaining = MAX_PHOTOS - photos.length;
    if (remaining <= 0) {
      message.error(`You can attach up to ${MAX_PHOTOS} photos per complaint.`);
      if (fileInput.current) fileInput.current.value = '';
      return;
    }

    const next = [];
    let skippedReason = '';
    for (const file of picked) {
      if (!ALLOWED_TYPES.includes(file.type)) {
        skippedReason = skippedReason || 'Choose PNG, JPEG, or WebP images only.';
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        skippedReason = skippedReason || 'Each photo must be 5 MB or smaller.';
        continue;
      }
      const duplicate = photos.some(p => p.file.name === file.name && p.file.size === file.size)
        || next.some(p => p.file.name === file.name && p.file.size === file.size);
      if (!duplicate) {
        next.push({ file, previewUrl: URL.createObjectURL(file) });
      }
    }

    const accepted = next.slice(0, remaining);
    if (next.length > remaining) {
      skippedReason = skippedReason || `Up to ${MAX_PHOTOS} photos can be attached.`;
    }
    if (accepted.length) setPhotos(prev => [...prev, ...accepted]);
    if (skippedReason) message.warning(skippedReason);
    if (fileInput.current) fileInput.current.value = '';
  };

  const removePhoto = index => {
    setPhotos(prev => {
      const target = prev[index];
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const submit = async e => {
    e.preventDefault();
    if (submitting.current) return;
    if (!values.subject.trim() || !values.category || values.description.trim().length < 5) {
      return message.error('Enter a subject, select a category, and provide a description of at least 5 characters.');
    }

    let payload = {
      subject: values.subject.trim(),
      category: values.category,
      priority: values.priority,
      description: values.description.trim(),
    };

    if (photos.length > 0) {
      const data = new FormData();
      Object.entries(payload).forEach(([key, value]) => data.append(key, value));
      photos.forEach(({ file }) => data.append('photos', file));
      payload = data;
    }

    submitting.current = true;
    setSaving(true);
    try {
      const response = await studentAPI.createComplaint(payload);
      message.success(response.data?.message || 'Complaint submitted successfully');
      reset();
      await load();
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Failed to submit complaint');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const filteredComplaints = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return complaints.filter(c => {
      const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
      const matchesSearch = !query
        || c.subject?.toLowerCase().includes(query)
        || c.description?.toLowerCase().includes(query);
      return matchesStatus && matchesSearch
        && (categoryFilter === 'all' || c.category === categoryFilter)
        && (priorityFilter === 'all' || c.priority === priorityFilter);
    });
  }, [complaints, statusFilter, searchText, categoryFilter, priorityFilter]);

  const requestForm = (
    <div className="student-request-tab-content">
      <Alert
        type="info"
        showIcon
        message="Report hostel, room, mess, or maintenance issues"
        description="Provide factual details and specific room or location information so the hostel team can investigate and resolve your complaint quickly. Attaching photos is optional."
      />

      <RequestPanel title="Submit a complaint" padded>
        <form onSubmit={submit} className="student-request-form space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <label className="flex flex-col gap-2">
              Subject
              <Input
                name="subject"
                aria-label="Complaint subject"
                required
                maxLength={200}
                value={values.subject}
                onChange={change}
                disabled={saving}
                placeholder="Brief summary of your complaint"
              />
            </label>
            <label className="flex flex-col gap-2">
              Category
              <select
                aria-label="Complaint category"
                required
                name="category"
                value={values.category}
                onChange={change}
                disabled={saving}
                className="border rounded-control p-2 bg-white"
              >
                <option value="">Select a category</option>
                {complaintCategories.map(c => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2">
              Priority
              <select
                aria-label="Complaint priority"
                required
                name="priority"
                value={values.priority}
                onChange={change}
                disabled={saving}
                className="border rounded-control p-2 bg-white"
              >
                {complaintPriorities.map(p => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </label>
          </div>

          {selectedCategory && (
            <Alert type="info" message={`${selectedCategory.label}: ${selectedCategory.description}`} />
          )}

          <label className="flex flex-col gap-2">
            Description
            <Input.TextArea
              aria-label="Complaint description"
              name="description"
              required
              minLength={5}
              maxLength={2000}
              rows={3}
              value={values.description}
              onChange={change}
              disabled={saving}
              placeholder="Provide detailed information about your complaint (room number, location, time, etc.)"
            />
          </label>

          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-2">
              Photos (optional) — PNG, JPEG, WebP; up to {MAX_PHOTOS} photos, maximum 5 MB each
              <input
                ref={fileInput}
                aria-label="Complaint photos"
                className="student-request-file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                disabled={saving}
                onChange={handlePhotoSelect}
              />
            </label>
            {photos.length > 0 && (
              <div className="flex flex-wrap gap-3 pt-1">
                {photos.map((item, index) => (
                  <div
                    key={`${item.file.name}-${item.file.size}-${index}`}
                    className="flex items-center gap-2 rounded-control border bg-slate-50 p-2"
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className="h-12 w-12 rounded object-cover"
                    />
                    <div className="text-xs">
                      <div className="font-medium max-w-[160px] truncate">{item.file.name}</div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => removePhoto(index)}
                        className="text-red-600 hover:underline mt-0.5"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Space>
            <Button permissionAction="create" type="primary" htmlType="submit" loading={saving}>
              Submit complaint
            </Button>
            <Button disabled={saving} onClick={reset}>
              Reset
            </Button>
          </Space>
        </form>
      </RequestPanel>
    </div>
  );

  const requestHistory = (
    <div className="student-request-tab-content">
      <dl className="student-metrics" aria-label="Complaint totals">
        {[
          ['Total', complaints.length],
          ...['submitted', 'in_progress', 'resolved'].map(status => [
            statusConfig[status].label, complaints.filter(row => row.status === status).length,
          ]),
        ].map(([label, total]) => <div key={label} className="student-panel student-metric"><dt>{label}</dt><dd>{total}</dd></div>)}
      </dl>
      <RequestPanel
        title="My complaints"
        count={filteredComplaints.length}
        filters={
          <>
            <RequestSearch
              label="Search complaints"
              placeholder="Search subject or description"
              value={searchText}
              onChange={setSearchText}
            />
            <Select
              aria-label="Complaint status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All statuses' },
                ...Object.entries(statusConfig).map(([value, cfg]) => ({ value, label: cfg.label })),
              ]}
            />
            <Select aria-label="Filter complaint category" value={categoryFilter} onChange={setCategoryFilter}
              options={[{ value: 'all', label: 'All categories' }, ...complaintCategories]} />
            <Select aria-label="Filter complaint priority" value={priorityFilter} onChange={setPriorityFilter}
              options={[{ value: 'all', label: 'All priorities' }, ...complaintPriorities]} />
            <Button icon={<RefreshCw size={15} />} onClick={load} loading={loading}>
              Refresh
            </Button>
          </>
        }
      >
        <Table
          rowKey="id"
          loading={loading}
          dataSource={filteredComplaints}
          scroll={{ x: 900 }}
          pagination={{ ...requestPagination, pageSize: 8 }}
          locale={{ emptyText: 'No complaints match these filters.' }}
          columns={[
            {
              title: 'Subject',
              key: 'subject',
              render: (_, row) => (
                <>
                  <Text strong>{row.subject}</Text>
                  <div className="text-xs text-slate-500">#CMP-{row.id}</div>
                </>
              ),
            },
            {
              title: 'Category',
              key: 'category',
              render: (_, row) => complaintCategories.find(c => c.value === row.category)?.label || row.category || '—',
            },
            {
              title: 'Priority',
              key: 'priority',
              render: (_, row) => {
                const cfg = complaintPriorities.find(p => p.value === row.priority);
                return <Tag color={cfg?.color || 'default'}>{cfg?.label || row.priority || 'Medium'}</Tag>;
              },
            },
            {
              title: 'Reported on',
              key: 'createdAt',
              render: (_, row) => moment(row.createdAt).format('DD MMM YYYY'),
            },
            {
              title: 'Status',
              key: 'status',
              render: (_, row) => {
                const cfg = statusConfig[row.status];
                return (
                  <>
                    <Tag color={cfg?.color || 'default'}>{cfg?.label || row.status}</Tag>
                    {row.resolution && <div className="text-xs text-slate-600 mt-1">{row.resolution}</div>}
                  </>
                );
              },
            },
            {
              title: 'Photos',
              key: 'photos',
              render: (_, row) => <ComplaintPhotos role="student" complaint={row} />,
            },
          ]}
          expandable={{
            expandedRowRender: row => (
              <div className="space-y-2">
                <Paragraph style={{ marginBottom: 4 }}>{row.description}</Paragraph>
                {row.AssignedTo && <Text type="secondary">Assigned to: {row.AssignedTo.userName}</Text>}
                {row.resolved_date && (
                  <div>
                    <Text type="secondary">Resolved on {moment(row.resolved_date).format('DD MMM YYYY')}</Text>
                  </div>
                )}
                {row.resolution && (
                  <div>
                    <Text strong>Official resolution: </Text>
                    <Text>{row.resolution}</Text>
                  </div>
                )}
              </div>
            ),
          }}
        />
      </RequestPanel>
    </div>
  );

  return (
    <StudentRequestPage title="Complaints"
      description="Report a hostel issue and track the response."
      tabs={[
        { key: 'request', label: 'New request', children: requestForm },
        { key: 'history', label: 'Request history', children: requestHistory },
      ]}
    />
  );
}
