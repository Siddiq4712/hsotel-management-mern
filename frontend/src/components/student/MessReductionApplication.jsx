import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import { PermissionButton as Button } from '../common/PermissionControls';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Input, Modal, Select, Space, Table, Tag } from 'antd';
import Alert from '../common/WorkspaceAlert';
import StudentRequestPage from './StudentRequestPage';
import StudentApplicationDetails from './StudentApplicationDetails';
import { RequestPanel, requestPagination } from '../common/RequestQueue';
import { reductionAPI } from '../../services/api';
import { fetchMyHostelWorkflowSettings } from '../../services/workflowSettingsClient';
import { approvedReduction, categoryInfo, reductionCategories, reductionStatus } from '../../utils/reductionOptions';
import ReductionEvidence from '../common/ReductionEvidence';
import { WorkflowStepsTags } from '../common/WorkflowStageBadge';

const empty = { category: '', from_date: '', to_date: '', reason: '', activity: '' };
export default function MessReductionApplication() {
  const { message } = useWorkspaceFeedback();
  const [values, setValues] = useState(empty), [file, setFile] = useState(null), [editing, setEditing] = useState(null);
  const [rows, setRows] = useState([]), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('request');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reductionRules, setReductionRules] = useState(null);
  const fileInput = useRef(null), submitting = useRef(false);
  const info = categoryInfo(values.category);
  const count = values.from_date && values.to_date ? Math.round((Date.parse(values.to_date) - Date.parse(values.from_date)) / 86400000) + 1 : 0;
  const load = useCallback(async () => {
    setLoading(true);
    try { setRows((await reductionAPI.list('student')).data.data); }
    catch (error) { message.error(error.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    load();
    fetchMyHostelWorkflowSettings().then(data => {
      setReductionRules(data?.configuration?.reduction || null);
    });
  }, [load]);
  const reset = () => { setValues(empty); setFile(null); setEditing(null); if (fileInput.current) fileInput.current.value = ''; };
  const change = e => setValues(v => ({ ...v, [e.target.name]: e.target.value }));
  const submit = async e => {
    e.preventDefault();
    if (submitting.current) return;
    if (!info || !Number.isFinite(count) || count < 1 || count > 366) return message.error('Select a category and a valid date range of up to 366 days.');
    if (!file && !editing?.document) return message.error('Upload the required supporting document.');
    if (file && (file.size > 5 * 1024 * 1024 || !['application/pdf', 'image/png', 'image/jpeg'].includes(file.type))) return message.error('Choose a PDF, PNG, or JPEG up to 5 MB.');
    const data = new FormData();
    Object.entries(values).forEach(([key, value]) => data.append(key, value));
    if (file) data.append('document', file);
    submitting.current = true; setSaving(true);
    try {
      const response = editing ? await reductionAPI.revise(editing.id, data) : await reductionAPI.submit(data);
      message.success(response.data.message); reset(); await load();
    } catch (error) { message.error(error.message); }
    finally { submitting.current = false; setSaving(false); }
  };
  const edit = row => {
    setSelectedId(null);
    setActiveTab('request');
    setEditing(row); setValues({ category: row.category || '', from_date: row.from_date, to_date: row.to_date, reason: row.reason, activity: row.activity || '' });
    setFile(null); if (fileInput.current) fileInput.current.value = '';
  };
  const cancel = async () => {
    if (submitting.current || cancelReason.trim().length < 5) return;
    submitting.current = true; setSaving(true);
    try {
      await reductionAPI.decide('student', cancelling.id, { action: 'cancel', remarks: cancelReason.trim() });
      setCancelling(null);
      message.success('Request cancelled'); await load();
    } catch (error) { message.error(error.message); }
    finally { submitting.current = false; setSaving(false); }
  };
  const selected = rows.find(row => row.id === selectedId);
  const visibleRows = rows.filter(row => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'approved') return approvedReduction(row);
    if (statusFilter === 'rejected') return row.status?.startsWith('rejected');
    return row.status === statusFilter;
  });
  const requestForm = <div className="student-request-tab-content">
    <Alert persistent type="info" showIcon message="Documented requests need warden or admin approval"
      description="Attendance and billing are separate. Only approved operational days reduce food charges. Approval marks the requested dates OD for internship/OD, or Absent for medical absence or study holiday. Water and other charges are unchanged." />
    <RequestPanel title={editing ? `Resubmit request #${editing.id}` : 'Apply for a reduction'} padded>
      <form onSubmit={submit} className="student-request-form space-y-4">
        <div className="grid md:grid-cols-2 gap-4">
          <label className="flex flex-col gap-2">Reduction category
            <select aria-label="Reduction category" required name="category" value={values.category} onChange={change} disabled={saving} className="border rounded-control p-2 bg-white">
              <option value="">Select a category</option>{reductionCategories.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-2">Activity / organization (optional)
            <Input name="activity" aria-label="Activity or organization" maxLength={150} value={values.activity} onChange={change} disabled={saving} placeholder="NSS camp, NCC camp, college event, company…" />
          </label>
          <label className="flex flex-col gap-2">Start date
            <input aria-label="Start date" type="date" required name="from_date" value={values.from_date} onChange={change} disabled={saving} className="border rounded-control p-2" />
          </label>
          <label className="flex flex-col gap-2">End date
            <input aria-label="End date" type="date" required name="to_date" min={values.from_date || undefined} value={values.to_date} onChange={change} disabled={saving} className="border rounded-control p-2" />
          </label>
        </div>
        <div>{count > 0 ? `${count} requested days (both dates included). Billing counts only eligible mess operational days.` : 'Choose both dates to see the requested duration.'}</div>
        {reductionRules && (
          <div className="text-xs text-slate-600 space-y-1">
            {reductionRules.min_consecutive_days > 1 && <div>Minimum consecutive days required: {reductionRules.min_consecutive_days}</div>}
            {reductionRules.max_days_per_month > 0 && <div>Monthly cap: {reductionRules.max_days_per_month} days</div>}
            {(reductionRules.require_parent_approval || reductionRules.require_tutor_approval) && (
              <div>Additional approvals: {[reductionRules.require_parent_approval && 'Parent', reductionRules.require_tutor_approval && 'Tutor'].filter(Boolean).join(', ')}</div>
            )}
          </div>
        )}
        {info && <Alert type="info" message={`Required: ${info.document}. Attendance after approval: ${info.attendance}.`} />}
        <label className="flex flex-col gap-2">Reason
          <Input.TextArea aria-label="Reduction reason" name="reason" required minLength={5} maxLength={2000} rows={3} value={values.reason} onChange={change} disabled={saving} />
        </label>
        <label className="flex flex-col gap-2">Supporting document — PDF, PNG, JPEG; maximum 5 MB
          <input
            ref={fileInput}
            aria-label="Supporting document"
            className="student-request-file"
            type="file"
            accept="application/pdf,image/png,image/jpeg"
            required={!editing?.document}
            disabled={saving}
            onChange={e => setFile(e.target.files?.[0] || null)}
          />
        </label>
        {editing?.document && <p>Current document: {editing.document.name}. Choose a replacement if the reviewer requested one.</p>}
        <Space><Button permissionAction={editing ? 'edit' : 'create'} type="primary" htmlType="submit" loading={saving}>{editing ? 'Resubmit for approval' : 'Submit for approval'}</Button>{editing && <Button disabled={saving} onClick={reset}>New request</Button>}</Space>
      </form>
    </RequestPanel>
  </div>;
  const requestHistory = (
    <RequestPanel title="My requests" count={visibleRows.length} filters={<>
      <Select aria-label="Filter reduction requests" value={statusFilter} onChange={setStatusFilter} options={[
        { value: 'all', label: 'All requests' }, { value: 'pending_admin', label: 'Pending review' },
        { value: 'approved', label: 'Approved' }, { value: 'needs_correction', label: 'Returned' },
        { value: 'rejected', label: 'Rejected' }, { value: 'cancelled', label: 'Cancelled' },
      ]} />
      <Button onClick={load} loading={loading}>Refresh</Button>
    </>}>
      <Table rowKey="id" loading={loading} dataSource={visibleRows} scroll={{ x: 900 }} pagination={requestPagination} columns={[
      { title: 'Category', key: 'category', render: (_, row) => <>{categoryInfo(row.category)?.label || 'Legacy request'}<div>#{row.id}</div></> },
      { title: 'Start → end date', key: 'period', render: (_, row) => <>{row.from_date} → {row.to_date}<div>{row.requested_days} days</div></> },
      { title: 'Status', key: 'status', render: (_, row) => <><Tag color={approvedReduction(row) ? 'green' : row.status === 'pending_admin' ? 'gold' : 'default'}>{reductionStatus(row)}</Tag><div>{row.admin_remarks || row.warden_remarks}</div></> },
      { title: 'Evidence', key: 'evidence', render: (_, row) => <ReductionEvidence role="student" request={row} /> },
      { title: 'Actions / history', key: 'actions', render: (_, row) => <Space direction="vertical">
        <Button size="small" onClick={() => setSelectedId(row.id)}>View details</Button>
        {['pending_admin', 'needs_correction', 'rejected_by_admin', 'rejected_by_warden'].includes(row.status) && <Button permissionAction="edit" size="small" disabled={saving} onClick={() => edit(row)}>Edit / resubmit</Button>}
        {['pending_admin', 'needs_correction'].includes(row.status) && <Button permissionAction="delete" size="small" danger disabled={saving}
          onClick={() => { setCancelReason(''); setCancelling(row); }}>Cancel request</Button>}
        {(row.Decisions || []).slice().sort((a, b) => b.id - a.id).slice(0, 3).map(d => <small key={d.id}>{d.action} · {d.Actor?.userName || d.actor_role} · {new Date(d.createdAt).toLocaleDateString()} {d.remarks}</small>)}
      </Space> }
      ]} />
    </RequestPanel>
  );
  return (
    <StudentRequestPage title="Mess Reductions"
      description="Apply for a mess reduction and track its approval."
      activeTab={activeTab} onTabChange={setActiveTab}
      tabs={[
        { key: 'request', label: 'New request', children: requestForm },
        { key: 'history', label: 'Request history', children: requestHistory },
      ]}
    >
      <Modal title={selected ? `Mess reduction · MR-${selected.id}` : 'Mess reduction'}
        open={!!selected} onCancel={() => setSelectedId(null)} footer={null} width={680}>
        {selected && <StudentApplicationDetails kind="reduction" row={selected} />}
      </Modal>
      <Modal title="Cancel reduction request" open={!!cancelling} onCancel={() => !saving && setCancelling(null)}
        footer={<Space>
          <Button onClick={() => setCancelling(null)} disabled={saving}>Back</Button>
          <Button permissionAction="delete" type="primary" danger loading={saving} disabled={cancelReason.trim().length < 5} onClick={cancel}>
            Confirm cancellation
          </Button>
        </Space>}>
        <label className="flex flex-col gap-2">Cancellation reason
          <Input.TextArea value={cancelReason} onChange={event => setCancelReason(event.target.value)}
            maxLength={2000} rows={3} disabled={saving} placeholder="Enter at least five characters" />
        </label>
      </Modal>
    </StudentRequestPage>
  );
}
