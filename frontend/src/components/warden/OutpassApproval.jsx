import { useScopeDraft } from '../common/WorkspaceScope';
import RequestActions, { requestActionsColumnWidth } from '../common/RequestActions';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Drawer, Skeleton, Modal } from 'antd';
import PersonHeader from '../ui/PersonHeader';
import Timeline from '../ui/Timeline';
import FactList from '../ui/FactList';
import './GateReview.css';
import RequestQueue, { requestPagination, RequestSearch } from '../common/RequestQueue';
import { useWardenHostelName } from './WardenWorkspace';
import { usePermissions } from '../../context/PermissionContext';
import { PermissionButton as Button } from '../common/PermissionControls';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Checkbox, Table, Tag, Space, Input, Select, Typography, ConfigProvider, Avatar } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { message } from '../common/workspaceFeedback';
import {
  CheckCircle, XCircle, Clock, ExternalLink,
  AlertTriangle, RefreshCw
} from 'lucide-react';
import { outpassAPI } from '../../services/api';
import { fetchMyHostelWorkflowSettings } from '../../services/workflowSettingsClient';
import { WorkflowStepsTags, pendingPreApprovalSummary } from '../common/WorkflowStageBadge';
import moment from 'moment';

const { Text } = Typography;

const gateStatuses = [
  { value: 'pending', label: 'Pending requests' },
  { value: 'approved', label: 'Approved passes' },
  { value: 'outside', label: 'Currently outside' },
  { value: 'late_return', label: 'Late returns' },
  { value: 'all', label: 'All requests' },
];

const awaitingConsent = outpass => {
  const prePending = pendingPreApprovalSummary(outpass);
  if (prePending.length > 0) return true;
  if (outpass?.ApprovalSteps?.length) return false;
  return Boolean(outpass?.Hostel?.parent_approval_required && outpass.ParentDecision?.decision !== 'approved');
};

function ResidentDetails({ pass }) {
  const student = pass.Student || {};
  let { room_number: room, department, batch_year: batch } = student;
  if (import.meta.env.DEV && Number(pass.hostel_id) === 1 && student.userName?.endsWith('(Demo)') &&
      /^DEMO-H1-0(0[1-9]|10)$/.test(student.roll_number)) {
    const index = Number(student.roll_number.slice(-2)) - 1;
    room ||= 'D-' + (101 + Math.floor(index / 2));
    department ||= ['CSE', 'ECE', 'EEE', 'MECH'][index % 4];
    batch ||= 2026 - index % 4;
  }
  const today = moment().utcOffset(330);
  const academicYear = today.year() - (today.month() < 5 ? 1 : 0);
  const year = batch && batch <= academicYear ? academicYear - Number(batch) + 1 : null;
  return <div className="gate-resident-details">
    <span>Room {room || '—'}</span>
    <span>Dept {department || '—'}</span>
    <span>Year {year || '—'}</span>
  </div>;
}

const studentColumn = {
  title: 'Student details',
  key: 'student',
  width: 300,
  render: (_, record) => (
    <Space size="middle" align="start">
      <Avatar src={record.Student?.profile_picture} alt="" size={40} />
      <Space direction="vertical" size={2}>
        <Text strong>{record.Student?.userName}</Text>
        <Text type="secondary">Roll: {record.Student?.roll_number || '—'}</Text>
        <ResidentDetails pass={record} />
      </Space>
    </Space>
  ),
};

const OutpassApproval = () => {
  const hostelName = useWardenHostelName();
  const { can } = usePermissions();
  const canDecide = can('outpass-approvals', 'approve');
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queuePath = location.pathname.startsWith('/legacy-gate-pass-requests') ? '/legacy-gate-pass-requests' : '/outpass-approval';
  const pageId = location.pathname.match(/^\/(?:outpass-approval|legacy-gate-pass-requests)\/(\d+)\/?$/)?.[1];
  const reviewId = pageId || params.get('review');
  const search = params.get('q') || '';
  const activeTab = gateStatuses.find(item => item.value === params.get('status'))?.value || 'pending';
  const page = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  const updateFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  const [allowOverride, setAllowOverride] = useState(false);
  const request = useRef(0);
  const [loadError, setLoadError] = useState('');
  const fetchOutpasses = useCallback(async () => {
    const sequence = ++request.current;
    setLoading(true);

    setLoadError('');
    try {
      const res = await outpassAPI.getWardenOutpasses({
        status: activeTab,
        search: search.trim() || undefined
      });
      if (sequence === request.current) setLogs(res.data.data || []);
    } catch (error) {
      if (sequence === request.current) setLoadError(error.message || 'Could not load outpasses.');
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  }, [activeTab, search]);

  useEffect(() => {
    if (!pageId) fetchOutpasses();
    fetchMyHostelWorkflowSettings().then(data => {
      setAllowOverride(Boolean(data?.configuration?.outpass?.allow_warden_override));
    });
    return () => { request.current++; };
  }, [fetchOutpasses, pageId]);

  const reviewUrl = (id, full = false) => {
    const query = new URLSearchParams(params);
    query.delete('review');
    if (id && !full) query.set('review', id);
    return { pathname: full ? queuePath + '/' + id : queuePath, search: query.toString() };
  };
  const openReview = (record, action) => {
    navigate(reviewUrl(record.id, window.matchMedia('(max-width: 479px)').matches), { state: { action } });
  };
  const index = logs.findIndex(row => String(row.id) === reviewId);
  const nextPass = pageId || index < 0 ? null : logs.slice(index + 1).find(row => row.status === 'pending');
  const closeReview = () => navigate(reviewUrl(), { replace: true });
  const advance = () => {
    if (nextPass) navigate(reviewUrl(nextPass.id), { replace: true });
    else closeReview();
  };

  const getStatusTag = (status) => {
    const statusMap = {
      pending: { color: 'gold', text: 'PENDING', icon: <Clock size={12} /> },
      approved: { color: 'blue', text: 'APPROVED', icon: <CheckCircle size={12} /> },
      rejected: { color: 'magenta', text: 'REJECTED', icon: <XCircle size={12} /> },
      cancelled: { color: 'default', text: 'CANCELLED', icon: <XCircle size={12} /> },
      outside: { color: 'purple', text: 'OUTSIDE', icon: <ExternalLink size={12} /> },
      completed: { color: 'green', text: 'COMPLETED', icon: <CheckCircle size={12} /> },
      expired: { color: 'red', text: 'EXPIRED', icon: <AlertTriangle size={12} /> },
      late_return: { color: 'red', text: 'LATE RETURN', icon: <AlertTriangle size={12} /> }
    };

    const details = statusMap[status] || { color: 'default', text: status.toUpperCase() };
    return (
      <Tag color={details.color} className="flex items-center gap-1.5 w-fit px-2 py-0.5 rounded-full font-bold text-[10px] uppercase border-none">
        {details.icon}
        {details.text}
      </Tag>
    );
  };

  const pendingColumns = [
    studentColumn,
    {
      title: 'Purpose of visit',
      key: 'purpose',
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          <Text className="text-slate-700 font-medium">{record.purpose?.trim() || 'Not recorded'}</Text>
          <Text type="secondary" className="text-xs">To: {record.destination}</Text>
        </Space>
      )
    },
    {
      title: 'Exit Date/Time',
      dataIndex: 'from_date',
      key: 'from_date',
      render: (date) => moment(date).format('lll')
    },
    {
      title: 'Return Expectation',
      dataIndex: 'to_date',
      key: 'to_date',
      render: (date) => moment(date).format('lll')
    },
    {
      title: 'Status',
      dataIndex: 'status',
      render: (status, record) => (
        <Space direction="vertical" size={4}>
          {status === 'pending'
            ? <Tag color="warning" className="request-pending-tag">{awaitingConsent(record) ? `Awaiting ${(pendingPreApprovalSummary(record).join(' & ') || 'parent').toLowerCase()} approval` : 'Pending review'}</Tag>
            : getStatusTag(status)}
          <WorkflowStepsTags steps={record.ApprovalSteps} />
        </Space>
      )
    },
    {
      title: 'Actions',
      key: 'action',
      width: requestActionsColumnWidth,
      align: 'right',
      render: (_, record) => {
        const pending = canDecide && record.status === 'pending';
        return <RequestActions reviewLabel={`Review outpass for ${record.Student?.userName || 'resident'}`}
          onReview={() => openReview(record)} disabled={loading}
          onAccept={pending && !awaitingConsent(record) ? () => openReview(record, 'approve') : undefined}
          onReject={pending ? () => openReview(record, 'reject') : undefined} />;
      }
    }
  ];

  const historyColumns = [
    studentColumn,
    {
      title: 'Purpose of visit',
      key: 'scope',
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          <Text className="text-slate-700 font-medium">{record.purpose?.trim() || 'Not recorded'}</Text>
          <Text type="secondary" className="text-xs">To: {record.destination}</Text>
        </Space>
      )
    },
    {
      title: 'Planned Duration',
      key: 'duration',
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          <Text className="text-xs text-slate-600">From: {moment(record.from_date).format('lll')}</Text>
          <Text className="text-xs text-slate-600">Until: {moment(record.to_date).format('lll')}</Text>
        </Space>
      )
    },
    {
      title: 'Gate Registry',
      key: 'gate',
      render: (_, record) => (
        <Space direction="vertical" size={0}>
          {record.exit_time && <Text className="text-[11px] text-indigo-600">Exit: {moment(record.exit_time).format('lll')}</Text>}
          {record.return_time && <Text className="text-[11px] text-emerald-600">Return: {moment(record.return_time).format('lll')}</Text>}
          {!record.exit_time && <Text type="secondary" className="text-xs italic">Not left yet</Text>}
        </Space>
      )
    },
    {
      title: 'Remarks',
      dataIndex: 'remarks',
      key: 'remarks',
      render: (txt) => txt ? <Text className="text-slate-600 italic text-xs">{txt}</Text> : <Text type="secondary" className="text-xs">-</Text>
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      render: (status, record) => (
        <Space direction="vertical" size={4}>
          {getStatusTag(status)}
          <WorkflowStepsTags steps={record.ApprovalSteps} />
        </Space>
      )
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      width: 105,
      render: (_, record) => <RequestActions
        reviewLabel={`Review outpass for ${record.Student?.userName || 'resident'}`}
        onReview={() => openReview(record)} />
    }
  ];

  return (
    <ConfigProvider>
      <div className="module-page">
        {!pageId && <RequestQueue title="Gate Pass Requests" scope={hostelName} description="Review, approve, and track resident gate passes."
          listTitle={gateStatuses.find(status => status.value === activeTab)?.label}
          count={!loading && !loadError ? logs.length : undefined}
          pending={!loading && !loadError ? logs.filter(row => row.status === 'pending').length : 0}
          filters={<>
            <RequestSearch label="Search gate pass requests" value={search} onChange={value => updateFilter('q', value)} />
            <Select aria-label="Gate pass status" value={activeTab} onChange={value => updateFilter('status', value)} options={gateStatuses} />
            <Button icon={<RefreshCw size={16} />} onClick={fetchOutpasses} loading={loading}>Refresh</Button>
          </>}>
          {loadError && <div className="request-queue-message"><Alert type="error" showIcon title={loadError} /></div>}
          <Table columns={activeTab === 'pending' ? pendingColumns : historyColumns}
            dataSource={loadError ? [] : logs} rowKey="id" loading={loading} scroll={{ x: 870 }}
            rowClassName={row => String(row.id) === reviewId ? 'gate-selected' : ''}
            onRow={row => ({ onClick: event => {
              if (!loading && !event.target.closest('button, a, input')) openReview(row);
            } })}
            locale={{ emptyText: loadError ? 'Gate passes unavailable' : search ? 'No gate passes match this search.' : 'No gate passes in this category.' }}
            pagination={{ ...requestPagination, current: index >= 0 ? Math.floor(index / requestPagination.pageSize) + 1 : page,
              onChange: value => updateFilter('page', value) }} />
        </RequestQueue>}
        {reviewId && <GateReview key={reviewId} id={reviewId} full={Boolean(pageId)}
          fullUrl={reviewUrl(reviewId, true)} initialAction={location.state?.action}
          canDecide={canDecide} allowOverride={allowOverride} statusTag={getStatusTag}
          onClose={closeReview} onNext={nextPass ? advance : null}
          onMove={offset => {
            const target = index >= 0 && logs[index + offset];
            if (target) navigate(reviewUrl(target.id), { replace: true });
          }}
          onRefresh={() => { if (!pageId) fetchOutpasses(); }} />}
      </div>
    </ConfigProvider>
  );
};

function GateReview({ id, full, fullUrl, initialAction, canDecide, allowOverride, statusTag, onClose, onNext, onMove, onRefresh }) {
  const [selectedOutpass, setPass] = useState(null);
  const [attempt, retry] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const conflictNext = useRef(null);
  const [remarks, setRemarks] = useState('');
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [declining, setDeclining] = useState(initialAction === 'reject');
  const [actionLoading, setActionLoading] = useState(false);
  const alive = useRef(false);
  useScopeDraft(Boolean(remarks.trim() || overrideReason.trim()), actionLoading);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    setLoadError('');
    setPass(null);
    if (!/^[1-9]\d*$/.test(id)) setLoadError('This gate pass is unavailable.');
    else outpassAPI.getWardenOutpass(id, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setPass(data.data);
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error.status === 404 ? 'This gate pass is unavailable.' : error.message);
    });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [id, attempt]);

  const pass = selectedOutpass;
  const canClearLateReturn = canDecide && pass?.status === 'late_return' && !pass.late_return_cleared_at;
  const pending = canDecide && pass?.status === 'pending';
  const risk = pass?.overdue || pass?.lateReturns;
  const blocked = awaitingConsent(pass) && (!override || overrideReason.trim().length < 10);
  const handleAction = async (action, next = false) => {
    if (actionLoading || conflict || !pass) return;
    setActionLoading(true);
    setSaveError('');
    try {
      if (action === 'clear') await outpassAPI.clearLateReturn(id, remarks.trim());
      else if (action === 'reject') await outpassAPI.rejectOutpass(id, remarks.trim(), pass.updatedAt);
      else await outpassAPI.approveOutpass(id, {
        remarks, version: pass.updatedAt, ...(override && { override: true, override_reason: overrideReason.trim() }),
      });
      if (!alive.current) return;
      message.success(action === 'clear' ? 'Late return cleared' : action === 'reject' ? 'Gate pass declined' : 'Gate pass approved');
      if (next && onNext) onNext();
      else onClose();
      onRefresh();
    } catch (error) {
      if (!alive.current) return;
      if (error.status === 409) {
        conflictNext.current = onNext;
        setConflict(true);
        retry(value => value + 1);
        onRefresh();
      }
      setSaveError(error.message);
    } finally {
      if (alive.current) setActionLoading(false);
    }
  };

  const approve = next => {
    if (risk || override) {
      Modal.confirm({ title: 'Approve this gate pass for ' + pass.Student?.userName + '?',
        content: 'Review the warnings and permission status before confirming.', okText: 'Approve',
        onOk: () => alive.current && handleAction('approve', next) });
    } else handleAction('approve', next);
  };
  const actions = conflict && pass ? <Alert type="warning" showIcon
    title={pass.approved_date ? 'Already ' + (pass.status === 'rejected' ? 'declined' : pass.status) +
      ' by ' + (pass.Approver?.userName || 'another reviewer') + ' at ' + moment(pass.approved_date).format('lll') : saveError}
    action={pass.status === 'pending' ? <Button onClick={() => { setConflict(false); setSaveError(''); setOverride(false); }}>Review changes</Button>
      : conflictNext.current && <Button onClick={conflictNext.current}>Show next</Button>} /> :
    <div className="gate-actions">
      {canClearLateReturn && <Button type="primary" loading={actionLoading} disabled={remarks.trim().length < 5}
        onClick={() => handleAction('clear')}>Clear late return</Button>}
      {pending && (declining ? <>
        <Button disabled={actionLoading} onClick={() => { setDeclining(false); setRemarks(''); }}>Cancel</Button>
        <Button danger loading={actionLoading} disabled={!remarks.trim()} onClick={() => handleAction('reject')}>Confirm decline</Button>
      </> : <>
        <Button danger disabled={actionLoading} onClick={() => { setDeclining(true); document.getElementById('outpass-remarks')?.focus(); }}>Decline</Button>
        <Button type={onNext ? 'default' : 'primary'} disabled={blocked || actionLoading} onClick={() => approve(false)}>Approve</Button>
        {onNext && <Button type="primary" disabled={blocked || actionLoading} onClick={() => approve(true)}>Approve &amp; next</Button>}
      </>)}
    </div>;

  const body = loadError ? <Alert type="error" title={loadError} action={<Button onClick={() => retry(value => value + 1)}>Retry</Button>} />
    : !pass ? <Skeleton active /> : <div className="gate-review">
      <PersonHeader person={{ name: pass.Student?.userName, roll: pass.Student?.roll_number, hostel: pass.Hostel?.name }}
        badge={statusTag(pass.status)} />
      <ResidentDetails pass={pass} />
      <Timeline label="Gate pass times" steps={[
        { label: pass.exit_time ? 'Out' : 'Leaves', at: pass.exit_time || pass.from_date, state: pass.exit_time ? 'done' : 'idle' },
        { label: 'Due back', at: pass.to_date, state: pass.status === 'late_return' || (pass.status === 'outside' && moment(pass.to_date).isBefore()) ? 'late' : 'idle' },
        { label: 'In', at: pass.return_time, state: pass.return_time ? 'done' : 'open', fallback: pass.exit_time ? 'Not back yet' : '—' },
      ]} />
      <FactList items={[{ label: 'Purpose of visit', value: pass.purpose?.trim() || 'Not recorded' },
        { label: 'Destination', value: pass.destination }]} />
      <WorkflowStepsTags steps={pass.ApprovalSteps} />
      {pass.ParentDecision && <span>Parent {pass.ParentDecision.decision}</span>}
      {pass.approved_date && <span>{pass.Approver?.userName || 'Warden'} · {moment(pass.approved_date).format('lll')}</span>}
      {Boolean(risk) && <Alert type="warning" showIcon title={pass.overdue + ' other overdue passes · ' + pass.lateReturns + ' late returns in 30 days'} />}
          {canDecide && selectedOutpass?.status === 'pending' && awaitingConsent(selectedOutpass) && (
            <Alert type="warning" showIcon title={`Awaiting ${(pendingPreApprovalSummary(selectedOutpass).join(' and ') || 'parent')} approval`} />
          )}
          {pending && !declining && awaitingConsent(pass) && allowOverride && (
            <div className="space-y-2">
              <Checkbox checked={override} onChange={e => setOverride(e.target.checked)}>
                Override pending pre-approvals (emergency)
              </Checkbox>
              {override && (
                <Input.TextArea
                  rows={2}
                  disabled={actionLoading}
                  value={overrideReason}
                  onChange={e => setOverrideReason(e.target.value)}
                  placeholder="Enter emergency override reason (min 10 characters)..."
                />
              )}
            </div>
          )}
          {selectedOutpass && selectedOutpass.status !== 'pending' && <div><strong className="request-review-label">Warden remarks</strong>
            <p className="request-review-note">{selectedOutpass.remarks || 'No remarks recorded.'}</p>
          </div>}
          {selectedOutpass?.late_return_cleared_at && <Alert type="success" showIcon
            title={`Late return cleared on ${moment(selectedOutpass.late_return_cleared_at).format('lll')}`}
            description={selectedOutpass.late_return_clearance_reason} />}
          {canClearLateReturn && <div>
            <label htmlFor="clearance-reason">Clearance reason (required)</label>
            <Input.TextArea id="clearance-reason" rows={3} maxLength={1000} disabled={actionLoading}
              value={remarks} onChange={event => setRemarks(event.target.value)} />
          </div>}
          {canDecide && selectedOutpass?.status === 'pending' && <div>
            <label htmlFor="outpass-remarks">{declining ? 'Reason for declining (required)' : 'Warden remarks (optional)'}</label>
            {declining && <Space wrap>{['Incomplete details', 'Parent not reachable', 'Exam schedule'].map(reason =>
              <Button key={reason} disabled={actionLoading} onClick={() => setRemarks(reason)}>{reason}</Button>)}</Space>}
            <Input.TextArea id="outpass-remarks" autoFocus={declining} rows={3} placeholder="Enter your remarks..."
              disabled={actionLoading} value={remarks} onChange={event => setRemarks(event.target.value)} />
          </div>}
          {!conflict && saveError && <Alert type="error" showIcon title={saveError} />}
    </div>;

  if (full) return <div className="gate-page">
    <Button disabled={actionLoading} onClick={onClose}>Back to queue</Button>
    <h1 className="t-page-title">Gate pass details</h1>
    <div className="gate-columns">
      <section>{body}{actions}</section>
      {pass && <aside><h2 className="t-section">Recent gate passes</h2>
        {!pass.recent?.length && <p>No other passes recorded.</p>}
        {pass.recent?.map(item => <Link key={item.id} to={{ ...fullUrl, pathname: queuePath + '/' + item.id }}>
          {moment(item.from_date).format('D MMM YYYY')} · {item.destination} · {item.status.replaceAll('_', ' ')}
        </Link>)}
      </aside>}
    </div>
  </div>;
  const shortcut = event => {
    if (event.repeat || event.altKey || event.metaKey || event.ctrlKey || actionLoading || conflict ||
        event.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (!remarks && !overrideReason && (key === 'j' || key === 'k')) onMove(key === 'j' ? 1 : -1);
    if (!pending) return;
    if (key === 'a' && !blocked && !declining) approve(false);
    if (key === 'd') {
      setDeclining(true);
      document.getElementById('outpass-remarks')?.focus();
    }
  };
  return <Drawer open title="Gate pass review" size="min(100%, 640px)" onClose={actionLoading ? undefined : onClose}
    drawerRender={panel => <div className="gate-shortcuts" onKeyDown={shortcut}>{panel}</div>}
    extra={!actionLoading && <Link to={fullUrl}>Open full page</Link>}
    footer={<>{actions}<div className="t-meta">J / K next or previous {pending && '· A approve · D decline'} · Esc close</div></>}>
    {body}
  </Drawer>;
}

export default OutpassApproval;
