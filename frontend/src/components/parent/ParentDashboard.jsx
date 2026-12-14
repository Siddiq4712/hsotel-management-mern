import WorkspacePageHeader from '../common/WorkspacePageHeader';
import React, { useState, useEffect, useRef } from 'react';
import {
  Skeleton, Card, Avatar, Typography, Select, List, Table,
  Tag, Progress, Badge, Tabs, Button, Input, Form,
  Space, Popconfirm
} from 'antd';
import { message } from '../common/workspaceFeedback';
import Alert from '../common/WorkspaceAlert';
import {
  User, Building, CalendarCheck, DoorOpen, ChevronRight, IndianRupee,
  Bell, FileText, LogOut, ShieldCheck, Settings, MapPin
} from 'lucide-react';
import { parentAPI, authAPI } from '../../services/api';
import { WorkflowStepsTags } from '../common/WorkflowStageBadge';
import { categoryInfo, reductionStatus } from '../../utils/reductionOptions';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../context/PermissionContext';
import moment from 'moment';
import './ParentDashboard.css';

const { Title, Text } = Typography;
const { Option } = Select;
const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2
});

function requestNeedsConsent(row) {
  const parentStep = row.ApprovalSteps?.find(step => step.stage === 'parent');
  return parentStep?.status === 'pending' && (row.awaiting_stages || []).includes('parent');
}

function outpassNeedsConsent(row) {
  const parentStep = row.ApprovalSteps?.find(step => step.stage === 'parent');
  return !row.ParentDecision && ['pending', 'approved'].includes(row.status) &&
    (parentStep ? requestNeedsConsent(row) : row.Hostel?.parent_approval_required);
}

function OutpassVisitDetails({ outpass }) {
  return (
    <dl className="parent-visit-details">
      <div><dt>Purpose of visit</dt><dd>{outpass.purpose?.trim() || 'Not recorded'}</dd></div>
      <div><dt>Destination</dt><dd>{outpass.destination?.trim() || 'Not recorded'}</dd></div>
    </dl>
  );
}

const ParentDashboard = () => {
  const { logout } = useAuth();
  const { can } = usePermissions();
  const [students, setStudents] = useState([]);
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [record, setRecord] = useState(null);
  const [studentError, setStudentError] = useState('');
  const [studentsLoading, setStudentsLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [recordsTab, setRecordsTab] = useState('outpass');
  const recordsRef = useRef(null);
  const currentRecord = record?.id === selectedStudentId ? record : null;
  const dashboardData = currentRecord?.data;
  const student = dashboardData?.student;
  const room = dashboardData?.room;
  const activeOutpass = dashboardData?.outpasses.find(outpass => outpass.status === 'outside');
  const attendance = dashboardData?.attendanceSummary;
  const attendancePercent = attendance?.total ? Math.round(attendance.present / attendance.total * 100) : 0;
  const pendingFees = dashboardData?.fees.filter(fee => fee.status !== 'paid')
    .reduce((sum, fee) => sum + Number(fee.amount), 0);
  const pendingMess = dashboardData?.messBills.filter(bill => bill.status !== 'paid')
    .reduce((sum, bill) => sum + Number(bill.total_amount), 0);
  const consentGroups = dashboardData ? [
    ['outpass', 'Outpasses', dashboardData.outpasses.filter(outpassNeedsConsent).length],
    ['leave', 'Leave requests', dashboardData.leaves.filter(requestNeedsConsent).length],
    ['reduction', 'Mess reductions', (dashboardData.dayReductions || []).filter(requestNeedsConsent).length],
  ].filter(([, , count]) => count > 0) : [];

  const showRecords = tab => {
    setRecordsTab(tab);
    recordsRef.current?.focus();
  };

  // Notifications
  const [notifications, setNotifications] = useState([]);
  const unreadCount = notifications.filter(item => item.status === 'unread').length;

  // Self Profile & Password State
  const [profileForm] = Form.useForm();
  const [passwordForm] = Form.useForm();
  const [profileLoading, setProfileLoading] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [consentSaving, setConsentSaving] = useState(null);

  const decideOutpass = async (id, decision) => {
    setConsentSaving(`outpass-${id}`);
    try {
      await parentAPI.decideOutpass(id, decision);
      message.success('Parent decision recorded.');
      setRevision(value => value + 1);
    } catch (error) {
      message.error(error.message || 'Could not save your decision.');
    } finally {
      setConsentSaving(null);
    }
  };

  const decideLeave = async (id, decision) => {
    setConsentSaving(`leave-${id}`);
    try {
      await parentAPI.decideLeave(id, decision);
      message.success('Leave consent recorded.');
      setRevision(value => value + 1);
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Could not save your decision.');
    } finally {
      setConsentSaving(null);
    }
  };

  const decideReduction = async (id, decision) => {
    setConsentSaving(`reduction-${id}`);
    try {
      await parentAPI.decideReduction(id, decision);
      message.success('Mess reduction consent recorded.');
      setRevision(value => value + 1);
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Could not save your decision.');
    } finally {
      setConsentSaving(null);
    }
  };

  const openParentDocument = async (kind, id) => {
    try {
      const res = kind === 'leave' ? await parentAPI.leaveDocument(id) : await parentAPI.reductionDocument(id);
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      message.error(error.message || 'Unable to open document.');
    }
  };

  const fetchStudents = async () => {
    setStudentsLoading(true);
    setStudentError('');
    try {
      const res = await parentAPI.getStudents();
      setStudents(res.data.data || []);
      if (res.data.data?.length > 0) {
        setSelectedStudentId(res.data.data[0].userId);
      }
    } catch (err) {
      setStudentError(err.message || 'Could not load linked residents.');
    } finally { setStudentsLoading(false); }
  };

  const fetchNotifications = async () => {
    try {
      const res = await parentAPI.getNotifications();
      setNotifications(res.data.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchStudents();
    fetchNotifications();
  }, []);

  useEffect(() => {
    if (!selectedStudentId) return;
    let active = true;
    setRecord(null);
    parentAPI.getStudentDashboard(selectedStudentId).then(response => {
      if (active) setRecord({ id: selectedStudentId, data: response.data.data });
    }).catch(error => {
      if (active) setRecord({ id: selectedStudentId, error: error.message || 'Could not load resident records.' });
    });
    return () => { active = false; };
  }, [selectedStudentId, revision]);

  const handleUpdateProfile = async (values) => {
    setProfileLoading(true);
    try {
      await parentAPI.updateProfile(values);
      message.success('Profile details updated successfully.');
      const localUser = JSON.parse(localStorage.getItem('user') || '{}');
      localStorage.setItem('user', JSON.stringify({ ...localUser, userName: values.username }));
    } catch (err) {
      message.error(err.response?.data?.message || 'Update failed');
    } finally {
      setProfileLoading(false);
    }
  };

  const handleChangePassword = async (values) => {
    setPasswordLoading(true);
    try {
      await authAPI.changePassword({
        oldPassword: values.oldPassword,
        newPassword: values.newPassword,
        confirmPassword: values.confirmPassword
      });
      message.success('Password changed successfully.');
      passwordForm.resetFields();
    } catch (err) {
      message.error(err.response?.data?.message || err.message || 'Password update failed');
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleMarkAsRead = async (id) => {
    try {
      await parentAPI.markNotificationRead(id);
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, status: 'read' } : n));
    } catch (err) {
      console.error(err);
    }
  };

  const getStatusTag = (status) => {
    const statusMap = {
      pending: { color: 'gold', text: 'PENDING' },
      approved: { color: 'blue', text: 'APPROVED' },
      rejected: { color: 'magenta', text: 'REJECTED' },
      cancelled: { color: 'default', text: 'CANCELLED' },
      outside: { color: 'purple', text: 'OUTSIDE' },
      completed: { color: 'green', text: 'COMPLETED' },
      expired: { color: 'red', text: 'EXPIRED' },
      late_return: { color: 'red', text: 'LATE RETURN' }
    };
    const details = statusMap[status] || { color: 'default', text: String(status).toUpperCase() };
    return <Tag color={details.color} className="rounded-full px-3 py-0.5 border-none font-bold text-[10px] tracking-wider">{details.text}</Tag>;
  };

  const billColumns = [
    { title: 'Billing Period', key: 'period', render: (_, r) => <Text className="font-semibold">{r.month} {r.year}</Text> },
    { title: 'Total Amount', dataIndex: 'total_amount', key: 'amount', render: (val) => <Text className="text-slate-700 font-bold">₹{val}</Text> },
    { title: 'Payment Status', dataIndex: 'status', key: 'status', render: (s) => <Tag color={s === 'paid' ? 'green' : 'red'} className="border-none font-semibold px-2 py-0.5 rounded-full">{s.toUpperCase()}</Tag> }
  ];

  const feeColumns = [
    { title: 'Fee Title', dataIndex: 'title', key: 'title', render: (val) => <Text className="font-semibold text-slate-700">{val}</Text> },
    { title: 'Amount', dataIndex: 'amount', key: 'amount', render: (val) => <Text className="text-slate-700 font-bold">₹{val}</Text> },
    { title: 'Due Date', dataIndex: 'due_date', key: 'due_date', render: (d) => <Text className="text-slate-500">{moment(d).format('LL')}</Text> },
    { title: 'Status', dataIndex: 'status', key: 'status', render: (s) => <Tag color={s === 'paid' ? 'green' : 'red'} className="border-none font-semibold px-2 py-0.5 rounded-full">{s.toUpperCase()}</Tag> }
  ];

  return (
      <div className="module-page parent-dashboard">

        <WorkspacePageHeader title="Parent Dashboard" description="View records for your linked residents." icon={User}>
              <Select
                aria-label="Linked resident"
                loading={studentsLoading}
                value={selectedStudentId ?? undefined}
                onChange={id => { setSelectedStudentId(id); setRecordsTab('outpass'); }}
                className="parent-student-select"
                placeholder="Select student"
                disabled={!students.length}
              >
                {students.map(s => (
                  <Option key={s.userId} value={s.userId}>{s.userName} ({s.roll_number})</Option>
                ))}
              </Select>
              <Button icon={<LogOut size={16} />} onClick={logout} className="parent-sign-out">
                Sign out
              </Button>
        </WorkspacePageHeader>

        <div className="parent-overview">
            {studentError && <Alert type="error" showIcon title={studentError} action={<Button onClick={fetchStudents}>Retry</Button>} />}
            {!studentsLoading && !studentError && !students.length && <Alert type="info" title="No residents are linked to this account." />}
            {(studentsLoading || (selectedStudentId && !currentRecord)) && <Card aria-label="Loading resident records"><Skeleton active /></Card>}
            {currentRecord?.error && <Alert type="error" showIcon title={currentRecord.error} action={<Button onClick={() => setRevision(value => value + 1)}>Retry</Button>} />}
            {dashboardData && <>
              <section className="parent-resident" aria-label="Selected resident">
                <div className="parent-resident-identity">
                  <Avatar
                    src={student?.profile_picture}
                    size={64}
                    icon={<User />}
                    className="parent-avatar"
                  />
                  <div>
                    <h2>{student?.userName}</h2>
                    <div className="parent-resident-meta">
                      {student?.roll_number && <span>Roll no. {student.roll_number}</span>}
                      {student?.userMail && <span>{student.userMail}</span>}
                    </div>
                  </div>
                </div>
                <div className="parent-resident-location">
                  <span><Building size={16} aria-hidden="true" />{student?.Hostel?.name || 'Hostel unassigned'}</span>
                  <span><DoorOpen size={16} aria-hidden="true" />{room ? `Room ${room.room_number}${room.floor != null ? ` · Floor ${room.floor}` : ''}` : 'Room unassigned'}</span>
                </div>
              </section>

              {activeOutpass && <section className="parent-active-outpass" aria-labelledby="parent-active-outpass">
                <div className="parent-active-outpass-heading">
                  <h3 id="parent-active-outpass"><MapPin size={18} aria-hidden="true" />Active outpass</h3>
                  {activeOutpass.to_date && <span>Expected return {moment(activeOutpass.to_date).format('lll')}</span>}
                </div>
                <OutpassVisitDetails outpass={activeOutpass} />
              </section>}

              {consentGroups.length > 0 && <section className="parent-consent" aria-label="Pending consent">
                <ShieldCheck size={21} aria-hidden="true" />
                <h3>{can('parent-portal', 'edit') ? 'Waiting for your consent' : 'Awaiting parent consent'}</h3>
                <div className="parent-consent-links">
                  {consentGroups.map(([key, label, count]) =>
                    <Button key={key} onClick={() => showRecords(key)}>{label} ({count})<ChevronRight size={15} aria-hidden="true" /></Button>
                  )}
                </div>
              </section>}

              <div className="parent-metrics">
                <section className="parent-metric" aria-label="Attendance summary">
                  <h3><CalendarCheck size={18} aria-hidden="true" />Attendance</h3>
                  <div className="parent-attendance">
                    {attendance?.total > 0 && <Progress type="circle" percent={attendancePercent} size={60} strokeColor="#285ae8" aria-label={`${attendancePercent}% present`} />}
                    {attendance?.total > 0 ? <div className="parent-attendance-counts">
                      <strong>{attendance.total} recorded days</strong>
                      <span>{attendance.present} present · {attendance.absent} absent{attendance.od > 0 && ` · ${attendance.od} on duty`}</span>
                    </div> : <span>No attendance recorded yet.</span>}
                  </div>
                </section>
                {[
                  ['fees', 'Pending hostel fees', pendingFees],
                  ['mess', 'Pending mess bills', pendingMess],
                ].map(([key, label, amount]) => <section key={key} className="parent-metric" aria-label={label}>
                  <h3><IndianRupee size={18} aria-hidden="true" />{label}</h3>
                  <strong className="parent-amount">{rupees.format(amount)}</strong>
                  <button type="button" className="parent-records-link" onClick={() => showRecords(key)}>
                    {key === 'fees' ? 'View hostel fees' : 'View mess bills'}<ChevronRight size={15} aria-hidden="true" />
                  </button>
                </section>)}
              </div>
            </>}
        </div>

        <div className={`parent-columns${dashboardData ? '' : ' parent-columns-without-records'}`}>
            {dashboardData && (
              <section className="workspace-data-panel parent-records" aria-labelledby="parent-records-heading" tabIndex={-1} ref={recordsRef}>
                <div className="parent-records-heading">
                  <Title level={3} id="parent-records-heading">Resident records</Title>
                </div>
                <Tabs className="workspace-data-tabs" activeKey={recordsTab} onChange={setRecordsTab} items={[
                  {
                    key: 'outpass',
                    label: 'Outpass Log',
                    children: (
                      <Table
                        scroll={{ x: 720 }}
                        dataSource={dashboardData.outpasses}
                        columns={[
                          { title: 'Visit details', key: 'visit', width: 208, render: (_, row) => <OutpassVisitDetails outpass={row} /> },
                          { title: 'Expected return', dataIndex: 'to_date', key: 'to', render: (d) => moment(d).format('lll') },
                          { title: 'Status', dataIndex: 'status', key: 'status', render: (s, row) => <Space direction="vertical" size={4}>{getStatusTag(s)}<WorkflowStepsTags steps={row.ApprovalSteps} /></Space> },
                          { title: 'Parent consent', key: 'consent', render: (_, row) => {
                            const parentStep = row.ApprovalSteps?.find(s => s.stage === 'parent');
                            if (parentStep && parentStep.status !== 'pending') {
                              return parentStep.status === 'approved' ? 'Approved' : parentStep.status === 'skipped_override' ? 'Overridden' : 'Declined';
                            }
                            if (row.ParentDecision) return row.ParentDecision.decision === 'approved' ? 'Approved' : 'Declined';
                            if (!outpassNeedsConsent(row)) {
                              return parentStep ? 'Waiting earlier stage' : '—';
                            }
                            if (!can('parent-portal', 'edit')) return 'Awaiting consent';
                            const visitDetails = <OutpassVisitDetails outpass={row} />;
                            return <Space>
                              <Popconfirm title="Give consent for this outpass?" description={visitDetails} onConfirm={() => decideOutpass(row.id, 'approved')}>
                                <Button size="small" disabled={consentSaving !== null}>Give consent</Button>
                              </Popconfirm>
                              <Popconfirm title="Decline this outpass?" description={visitDetails} onConfirm={() => decideOutpass(row.id, 'declined')}>
                                <Button size="small" danger disabled={consentSaving !== null}>Decline</Button>
                              </Popconfirm>
                            </Space>;
                          } }
                        ]}
                        rowKey="id"
                        pagination={{ pageSize: 5 }}
                      />
                    )
                  },
                  {
                    key: 'leave',
                    label: 'Leave Requests',
                    children: (
                      <Table
                        scroll={{ x: 640 }}
                        dataSource={dashboardData.leaves}
                        columns={[
                          { title: 'Leave Reason', key: 'scope', render: (_, r) => <Space direction="vertical" size={0}><Text strong className="text-slate-700 capitalize">{r.leave_type}</Text><Text type="secondary" className="text-xs">{r.reason}</Text>{r.document && <Button type="link" size="small" className="px-0" onClick={() => openParentDocument('leave', r.id)}>View {r.document.name}</Button>}</Space> },
                          { title: 'Period', key: 'period', render: (_, r) => `${moment(r.from_date).format('ll')} - ${moment(r.to_date).format('ll')}` },
                          { title: 'Status', dataIndex: 'status', key: 'status', render: (s, r) => <Space direction="vertical" size={4}><Tag color={s === 'approved' ? 'green' : s.startsWith('pending') ? 'gold' : 'red'} className="border-none font-semibold px-2 py-0.5 rounded-full">{s.replaceAll('_', ' ').toUpperCase()}</Tag><WorkflowStepsTags steps={r.ApprovalSteps} /></Space> },
                          { title: 'Parent consent', key: 'consent', render: (_, row) => {
                            const parentStep = row.ApprovalSteps?.find(s => s.stage === 'parent');
                            if (!parentStep) return '—';
                            if (parentStep.status !== 'pending') return parentStep.status === 'approved' ? 'Approved' : parentStep.status === 'skipped_override' ? 'Overridden' : 'Declined';
                            if (!requestNeedsConsent(row)) return 'Waiting earlier stage';
                            if (!can('parent-portal', 'edit')) return 'Awaiting consent';
                            return <Space>
                              <Popconfirm title="Give consent for this leave?" onConfirm={() => decideLeave(row.id, 'approved')}>
                                <Button size="small" disabled={consentSaving !== null}>Give consent</Button>
                              </Popconfirm>
                              <Popconfirm title="Decline this leave?" onConfirm={() => decideLeave(row.id, 'declined')}>
                                <Button size="small" danger disabled={consentSaving !== null}>Decline</Button>
                              </Popconfirm>
                            </Space>;
                          } }
                        ]}
                        rowKey="id"
                        pagination={{ pageSize: 5 }}
                      />
                    )
                  },
                  {
                    key: 'reduction',
                    label: 'Mess Reductions',
                    children: (
                      <Table
                        scroll={{ x: 640 }}
                        dataSource={dashboardData.dayReductions || []}
                        columns={[
                          { title: 'Category & Reason', key: 'cat', render: (_, r) => <Space direction="vertical" size={0}><Text strong className="text-slate-700">{categoryInfo(r.category)?.label || r.category}</Text><Text type="secondary" className="text-xs">{r.reason}</Text>{r.document && <Button type="link" size="small" className="px-0" onClick={() => openParentDocument('reduction', r.id)}>View {r.document.name}</Button>}</Space> },
                          { title: 'Period', key: 'period', render: (_, r) => `${r.from_date} → ${r.to_date}` },
                          { title: 'Status', dataIndex: 'status', key: 'status', render: (_, r) => <Space direction="vertical" size={4}><Tag color={r.status?.startsWith('approved') ? 'green' : r.status === 'pending_admin' ? 'gold' : 'red'}>{reductionStatus(r)}</Tag><WorkflowStepsTags steps={r.ApprovalSteps} /></Space> },
                          { title: 'Parent consent', key: 'consent', render: (_, row) => {
                            const parentStep = row.ApprovalSteps?.find(s => s.stage === 'parent');
                            if (!parentStep) return '—';
                            if (parentStep.status !== 'pending') return parentStep.status === 'approved' ? 'Approved' : parentStep.status === 'skipped_override' ? 'Overridden' : 'Declined';
                            if (!requestNeedsConsent(row)) return 'Waiting earlier stage';
                            if (!can('parent-portal', 'edit')) return 'Awaiting consent';
                            return <Space>
                              <Popconfirm title="Give consent for this reduction?" onConfirm={() => decideReduction(row.id, 'approved')}>
                                <Button size="small" disabled={consentSaving !== null}>Give consent</Button>
                              </Popconfirm>
                              <Popconfirm title="Decline this reduction?" onConfirm={() => decideReduction(row.id, 'declined')}>
                                <Button size="small" danger disabled={consentSaving !== null}>Decline</Button>
                              </Popconfirm>
                            </Space>;
                          } }
                        ]}
                        rowKey="id"
                        pagination={{ pageSize: 5 }}
                      />
                    )
                  },
                  {
                    key: 'fees',
                    label: 'Hostel Fees',
                    children: <Table scroll={{ x: 560 }} dataSource={dashboardData.fees} columns={feeColumns} rowKey="id" pagination={{ pageSize: 5 }} />
                  },
                  {
                    key: 'mess',
                    label: 'Mess Bills',
                    children: <Table scroll={{ x: 540 }} dataSource={dashboardData.messBills} columns={billColumns} rowKey="id" pagination={{ pageSize: 5 }} />
                  }
                ]} />
              </section>
            )}

          <aside className="parent-sidebar" aria-label="Updates and account">

            {/* In-app Notifications Panel */}
            <Card className="parent-panel">
              <Title level={3} className="parent-panel-title">
                <Bell size={18} aria-hidden="true" />
                Alerts
                {unreadCount > 0 && <span className="parent-unread-count" aria-live="polite">{unreadCount} unread</span>}
              </Title>
              <List
                dataSource={notifications}
                renderItem={item => (
                  <List.Item
                    className={item.status === 'unread' ? 'parent-alert parent-alert-unread' : 'parent-alert'}
                    actions={item.status === 'unread' ? [
                        <Button key="read" type="link" size="small" onClick={() => handleMarkAsRead(item.id)} className="px-0">
                          Mark read
                        </Button>
                    ] : undefined}
                  >
                    <List.Item.Meta
                      title={
                        <Space size={6}>
                          {item.status === 'unread' && <Badge status="processing" />}
                          <Text strong className={item.status === 'unread' ? 'text-blue-700' : 'text-slate-500'}>{item.title}</Text>
                        </Space>
                      }
                      description={<Text type="secondary" className="text-xs block mt-0.5">{item.message}</Text>}
                    />
                  </List.Item>
                )}
                locale={{ emptyText: 'No alerts received.' }}
              />
            </Card>

            <Card className="parent-panel">
              <Title level={3} className="parent-panel-title">
                <FileText size={18} aria-hidden="true" />
                Hostel notices
              </Title>
              <List
                dataSource={dashboardData?.notices || []}
                renderItem={item => (
                  <List.Item className="parent-notice">
                    <Text strong className="text-slate-800 text-sm">{item.title}</Text>
                    <Text type="secondary">{item.content}</Text>
                    <Text type="secondary" className="parent-date">{moment(item.createdAt).format('ll')}</Text>
                  </List.Item>
                )}
                locale={{ emptyText: dashboardData ? 'No notices posted.' : 'Resident records are required to show hostel notices.' }}
              />
            </Card>

            {/* Profile & Settings Self-Service */}
            <Card className="parent-panel">
              <Title level={3} className="parent-panel-title"><Settings size={18} aria-hidden="true" />Account settings</Title>
              <Tabs defaultActiveKey="profile" size="small" items={[
                {
                  key: 'profile',
                  label: 'Edit Profile',
                  children: (
                    <Form form={profileForm} layout="vertical" onFinish={handleUpdateProfile} initialValues={{ username: JSON.parse(localStorage.getItem('user') || '{}').username, email: JSON.parse(localStorage.getItem('user') || '{}').email }}>
                      <Form.Item name="username" label="Username" rules={[{ required: true }]}>
                        <Input className="h-10 rounded-control" />
                      </Form.Item>
                      <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}>
                        <Input className="h-10 rounded-control" />
                      </Form.Item>
                      <Button type="primary" htmlType="submit" loading={profileLoading} className="w-full h-10 rounded-control font-semibold">
                        Update Details
                      </Button>
                    </Form>
                  )
                },
                {
                  key: 'password',
                  label: 'Security',
                  children: (
                    <Form form={passwordForm} layout="vertical" onFinish={handleChangePassword}>
                      <Form.Item name="oldPassword" label="Current Password" rules={[{ required: true }]}>
                        <Input.Password className="h-10 rounded-control" />
                      </Form.Item>
                      <Form.Item name="newPassword" label="New Password" rules={[{ required: true, min: 8 }]}>
                        <Input.Password className="h-10 rounded-control" />
                      </Form.Item>
                      <Form.Item name="confirmPassword" label="Confirm New Password" dependencies={['newPassword']} rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, value) => !value || value === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('Passwords do not match.')) })]}>
                        <Input.Password autoComplete="new-password" className="h-10 rounded-control" />
                      </Form.Item>
                      <Button type="primary" htmlType="submit" loading={passwordLoading} className="w-full h-10 rounded-control font-semibold">
                        Change Password
                      </Button>
                    </Form>
                  )
                }
              ]} />
            </Card>

          </aside>
        </div>
      </div>
  );
};

export default ParentDashboard;
