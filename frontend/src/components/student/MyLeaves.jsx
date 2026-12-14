import { PermissionButton as Button } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import StudentRequestPage from './StudentRequestPage';
import StudentApplicationDetails from './StudentApplicationDetails';
import { RequestPanel, RequestSearch, requestPagination } from '../common/RequestQueue';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Form, Select, Typography, Space, Table, Tag, Modal, Input, ConfigProvider, Empty } from 'antd';
import { message } from '../common/workspaceFeedback';
import { RefreshCw } from 'lucide-react';
import { studentAPI } from '../../services/api';
import { fetchMyHostelWorkflowSettings } from '../../services/workflowSettingsClient';
import { WorkflowStepsTags } from '../common/WorkflowStageBadge';
import { isLeavePendingStatus } from '../../../../shared/workflowSettings.js';
import moment from 'moment';

const { Text } = Typography;
const { Option } = Select;
const { TextArea } = Input;

const leaveTypes = {
  casual: 'Casual leave', sick: 'Sick leave', emergency: 'Emergency leave',
  vacation: 'Semester break', other: 'Other leave',
};
const statusColors = {
  pending: 'gold', pending_parent: 'gold', pending_tutor: 'gold', pending_warden: 'gold',
  approved: 'green', rejected: 'red', cancelled: 'default',
};
const statusLabels = {
  pending: 'Pending', pending_parent: 'Awaiting parent', pending_tutor: 'Awaiting tutor',
  pending_warden: 'Pending warden', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled',
};
const requestRef = leave => `LR-${leave.id}`;
const leaveLabel = type => leaveTypes[type] || 'Leave request';
const timestamp = value => Date.parse(value) || 0;
const formatDate = value => value && moment(value).isValid() ? moment(value).format('DD MMM YYYY') : '—';

const LeaveManagement = () => {
  const [form] = Form.useForm();
  
  // --- States ---
  const [leaves, setLeaves] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [selectedLeave, setSelectedLeave] = useState(null);
  const [studentProfile, setStudentProfile] = useState(null);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [leaveFile, setLeaveFile] = useState(null);
  const [leaveRules, setLeaveRules] = useState(null);

  const fetchLeaves = useCallback(async () => {
    setLoading(true);
    try {
      const response = await studentAPI.getMyLeaves();
      setLeaves(response.data.data || []);
    } catch (error) {
      message.error('Failed to sync leave history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLeaves();
    fetchMyHostelWorkflowSettings().then(data => {
      setLeaveRules(data?.configuration?.leave || null);
    });
  }, [fetchLeaves]);

  const openLeave = async leave => {
    setSelectedLeave(leave);
    if (studentProfile) return;
    try { setStudentProfile((await studentAPI.getProfile()).data.data || null); }
    catch { /* Leave details remain available if the profile request fails. */ }
  };

  const filteredLeaves = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return leaves.filter(leave => {
      const matchesSearch = !query || [requestRef(leave), leaveLabel(leave.leave_type), leave.leave_type, leave.reason]
        .some(value => value?.toLowerCase().includes(query));
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'pending' ? isLeavePendingStatus(leave.status) : leave.status === statusFilter);
      return matchesSearch && matchesStatus
        && (typeFilter === 'all' || leave.leave_type === typeFilter);
    }).sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt) || Number(b.id) - Number(a.id));
  }, [leaves, statusFilter, searchText, typeFilter]);

  const onFinish = async (values) => {
    setSubmitting(true);
    try {
      const payload = new FormData();
      payload.append('leave_type', values.leave_type);
      payload.append('from_date', values.dates[0].format('YYYY-MM-DD'));
      payload.append('to_date', values.dates[1].format('YYYY-MM-DD'));
      payload.append('reason', values.reason.trim());
      if (leaveFile) payload.append('document', leaveFile);
      await studentAPI.applyLeave(payload);
      message.success('Leave application submitted successfully');
      form.resetFields();
      setLeaveFile(null);
      fetchLeaves();
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: 'Request',
      key: 'details',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{leaveLabel(r.leave_type)}</Text>
          <Text type="secondary">{requestRef(r)}</Text>
        </Space>
      )
    },
    {
      title: 'Leave dates',
      key: 'duration',
      render: (_, r) => {
        if (!r.from_date || !r.to_date || !moment(r.from_date).isValid() || !moment(r.to_date).isValid()) return '—';
        const from = moment(r.from_date).startOf('day');
        const to = moment(r.to_date).startOf('day');
        const days = to.diff(from, 'days') + 1;
        return (
          <Space direction="vertical" size={0}>
            <Text>{from.isSame(to, 'day') ? formatDate(r.from_date) : `${formatDate(r.from_date)} – ${formatDate(r.to_date)}`}</Text>
            {days > 0 && <Text type="secondary">{days} {days === 1 ? 'day' : 'days'}</Text>}
          </Space>
        );
      }
    },
    { title: 'Submitted', dataIndex: 'createdAt', render: formatDate },
    {
      title: 'Status',
      dataIndex: 'status',
      render: (status, row) => (
        <Space direction="vertical" size={4}>
          <Tag color={statusColors[status]}>{statusLabels[status] || status || 'Unknown'}</Tag>
          <WorkflowStepsTags steps={row.ApprovalSteps} />
        </Space>
      ),
    },
    {
      title: 'Details',
      key: 'detailsAction',
      align: 'right',
      render: (_, r) => (
        <Button size="small" aria-label={`View details for ${requestRef(r)}`} onClick={() => openLeave(r)}>View details</Button>
      )
    }
  ];

  const hasFilters = searchText.trim() || statusFilter !== 'all' || typeFilter !== 'all';
  const clearFilters = () => { setSearchText(''); setStatusFilter('all'); setTypeFilter('all'); };

  const requestForm = (
    <RequestPanel title="New leave application" padded>
      <Form className="student-request-form" form={form} layout="vertical" onFinish={onFinish} initialValues={{ leave_type: 'casual' }}>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Form.Item name="leave_type" label="Category" rules={[{ required: true }]}>
            <Select>
              <Option value="casual">Casual Leave</Option>
              <Option value="sick">Sick/Medical</Option>
              <Option value="emergency">Emergency Leave</Option>
              <Option value="vacation">Semester Break</Option>
              <Option value="other">Other</Option>
            </Select>
          </Form.Item>
          <Form.Item name="dates" label="Leave dates" rules={[{ required: true }]}>
            <DatePicker.RangePicker className="w-full" disabledDate={date => date && date < moment().startOf('day')} />
          </Form.Item>
        </div>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true }]}>
          <TextArea rows={4} placeholder="Where are you going and why?" />
        </Form.Item>
        <div className="mb-4">
          <label className="block text-sm font-medium mb-1">Supporting document (optional unless required by hostel policy — PDF/PNG/JPEG, max 5 MB)</label>
          <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={e => setLeaveFile(e.target.files?.[0] || null)} />
        </div>
        {leaveRules && (leaveRules.require_parent_approval || leaveRules.require_tutor_approval) && (
          <div className="mb-4 text-xs text-slate-600">
            Hostel approval chain: {[leaveRules.require_parent_approval && 'Parent', leaveRules.require_tutor_approval && 'Tutor', 'Warden'].filter(Boolean).join(' → ')}
          </div>
        )}
        <Button permissionAction="create" type="primary" htmlType="submit" loading={submitting}>Submit application</Button>
      </Form>
    </RequestPanel>
  );

  const requestHistory = (
    <RequestPanel title="Leave history" count={loading ? undefined : filteredLeaves.length} filters={<>
      <RequestSearch label="Search leave requests" placeholder="Reference, type, or reason" value={searchText} onChange={setSearchText} />
      <Select aria-label="Leave status" value={statusFilter} onChange={setStatusFilter}>
        <Option value="all">All statuses</Option>
        <Option value="pending">Pending</Option>
        <Option value="approved">Approved</Option>
        <Option value="rejected">Rejected</Option>
      </Select>
      <Select aria-label="Leave type filter" value={typeFilter} onChange={setTypeFilter} options={[
        { value: 'all', label: 'All leave types' },
        ...Array.from(new Set(['casual', 'sick', 'emergency', 'vacation', 'other', ...leaves.map(row => row.leave_type).filter(Boolean)]))
          .map(value => ({ value, label: leaveTypes[value] || value })),
      ]} />
      {hasFilters && <Button onClick={clearFilters}>Clear filters</Button>}
      <Button icon={<RefreshCw size={16} />} onClick={fetchLeaves} loading={loading}>Refresh</Button>
    </>}>
      <Table columns={columns} dataSource={filteredLeaves} rowKey="id" loading={loading}
        scroll={{ x: 700 }} pagination={requestPagination}
        locale={{ emptyText: loading ? null : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={hasFilters ? 'No leave requests match your filters.' : 'No leave requests yet.'} /> }}
      />
    </RequestPanel>
  );

  return (
    <ConfigProvider>
      <StudentRequestPage title="My Leaves" description="Track your leave requests and submit a new application." defaultTab="history"
        tabs={[
          { key: 'request', label: 'New request', children: requestForm },
          { key: 'history', label: 'Request history', children: requestHistory },
        ]}>
        {/* Details Modal */}
        <Modal
          title={selectedLeave ? `Leave request · LR-${selectedLeave.id}` : 'Leave request'}
          open={!!selectedLeave}
          onCancel={() => setSelectedLeave(null)}
          footer={<Button type="primary" onClick={() => setSelectedLeave(null)} className="rounded-control h-10 px-8">Close</Button>}
          className="rounded-surface"
        >
          {selectedLeave && <StudentApplicationDetails kind="leave" row={selectedLeave} student={studentProfile} />}
        </Modal>
      </StudentRequestPage>
    </ConfigProvider>
  );
};

export default LeaveManagement;
