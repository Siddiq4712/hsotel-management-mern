import { PermissionButton as Button } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import StudentRequestPage from './StudentRequestPage';
import StudentApplicationDetails, { requestTimestamp } from './StudentApplicationDetails';
import { RequestPanel, requestPagination } from '../common/RequestQueue';
import React, { useState, useEffect, useCallback } from 'react';
import { Table, Tag, Input, Form, Space, Typography, ConfigProvider, Empty, Modal, QRCode } from 'antd';
import { message } from '../common/workspaceFeedback';
import { 
  Send, Clock, CheckCircle, XCircle, AlertTriangle, 
  RefreshCw
} from 'lucide-react';
import { outpassAPI } from '../../services/api';
import { fetchMyHostelWorkflowSettings } from '../../services/workflowSettingsClient';
import { WorkflowStepsTags, pendingPreApprovalSummary } from '../common/WorkflowStageBadge';
import moment from 'moment';

const { Text, Paragraph } = Typography;
const combineDateAndTime = (date, time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return date.clone().startOf('day').hours(hours).minutes(minutes);
};

const StudentOutpass = () => {
  const [activeTab, setActiveTab] = useState(null);
  const [currentOutpass, setCurrentOutpass] = useState(null);
  const [history, setHistory] = useState([]);
  const [selectedPass, setSelectedPass] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [outpassRules, setOutpassRules] = useState(null);
  const [form] = Form.useForm();
  const dates = Form.useWatch('dates', form);
  const exitTime = Form.useWatch('exitTime', form);
  const returnTime = Form.useWatch('returnTime', form);

  const fetchOutpasses = useCallback(async () => {
    setLoading(true);
    try {
      const [currRes, histRes] = await Promise.all([
        outpassAPI.getCurrentOutpass(),
        outpassAPI.getMyOutpasses()
      ]);
      setCurrentOutpass(currRes.data.data);
      setHistory(histRes.data.data || []);
    } catch (error) {
      message.error('Failed to sync outpass logs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOutpasses();
    fetchMyHostelWorkflowSettings().then(data => {
      setOutpassRules(data?.configuration?.outpass || null);
    });
  }, [fetchOutpasses]);

  const handleSubmit = async (values) => {
    const { purpose, destination, dates, exitTime, returnTime } = values;
    const from_date = combineDateAndTime(dates[0], exitTime);
    const to_date = combineDateAndTime(dates[1], returnTime);

    if (from_date >= to_date) {
      message.error('Return time must be after exit time');
      return;
    }

    setSubmitLoading(true);
    try {
      await outpassAPI.createOutpass({
        purpose: purpose.trim(),
        destination: destination.trim(),
        from_date: from_date.toISOString(),
        to_date: to_date.toISOString()
      });
      message.success('Outpass request submitted successfully!');
      form.resetFields();
      setActiveTab('status');
      fetchOutpasses();
    } catch (error) {
      message.error(error.response?.data?.message || 'Failed to submit request');
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!currentOutpass) return;
    setCancelLoading(true);
    try {
      await outpassAPI.cancelOutpass(currentOutpass.id);
      message.success('Outpass request cancelled');
      fetchOutpasses();
    } catch (error) {
      message.error('Failed to cancel outpass');
    } finally {
      setCancelLoading(false);
    }
  };

  const getStatusTag = (status) => {
    const statusMap = {
      pending: { color: 'gold', text: 'PENDING WARDEN', icon: <Clock size={12} /> },
      approved: { color: 'blue', text: 'APPROVED', icon: <CheckCircle size={12} /> },
      rejected: { color: 'magenta', text: 'REJECTED', icon: <XCircle size={12} /> },
      cancelled: { color: 'default', text: 'CANCELLED', icon: <XCircle size={12} /> },
      outside: { color: 'purple', text: 'OUTSIDE HOSTEL', icon: <Send size={12} /> },
      completed: { color: 'green', text: 'COMPLETED', icon: <CheckCircle size={12} /> },
      expired: { color: 'red', text: 'EXPIRED', icon: <AlertTriangle size={12} /> },
      late_return: { color: 'red', text: 'LATE RETURN', icon: <AlertTriangle size={12} /> }
    };
    const details = statusMap[status] || { color: 'default', text: String(status).toUpperCase() };
    return (
      <Tag color={details.color} className="flex items-center gap-1 w-fit px-2.5 py-0.5 rounded-full font-bold text-[10px] border-none">
        {details.icon}
        {details.text}
      </Tag>
    );
  };

  const columns = [
    { title: 'Purpose', dataIndex: 'purpose', key: 'purpose', render: (val) => <Text strong>{val}</Text> },
    { title: 'Destination', dataIndex: 'destination', key: 'destination' },
    { title: 'Planned exit', dataIndex: 'from_date', render: value => requestTimestamp(value) || '—' },
    { title: 'Return by', dataIndex: 'to_date', render: value => requestTimestamp(value) || '—' },
    { title: 'Actual exit', dataIndex: 'exit_time', render: value => requestTimestamp(value) || '—' },
    { title: 'Actual return', dataIndex: 'return_time', render: value => requestTimestamp(value) || '—' },
    { title: 'Status', dataIndex: 'status', render: getStatusTag },
    { title: 'Details', key: 'details', render: (_, pass) => <Button onClick={() => setSelectedPass(pass)}>View details</Button> },
  ];

  return (
    <ConfigProvider>
        <StudentRequestPage title="Gate Pass"
          description="Request a gate pass or open your approved pass QR code."
          actions={<Button icon={<RefreshCw size={16} />} onClick={fetchOutpasses} loading={loading}>Refresh</Button>}
          activeTab={activeTab ?? (currentOutpass ? 'status' : 'request')}
          onTabChange={setActiveTab}
          tabs={[
            { key: 'request', label: 'New request', children: (
                <RequestPanel title="New gate pass request" padded>
                  {currentOutpass ? (
                    <div className="p-4 bg-amber-50 rounded-control border border-amber-100 flex gap-3 text-amber-800">
                      <AlertTriangle size={20} className="shrink-0 mt-0.5" />
                      <div>
                        <Text strong className="block">You already have an active request</Text>
                        <Text>Wait until the current pass is completed or cancel a pending request.</Text>
                        <div className="mt-3">
                          <Button onClick={() => setActiveTab('status')}>View current pass</Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <Form className="student-request-form" form={form} layout="vertical" onFinish={handleSubmit} requiredMark={false}>
                      <div className="grid gap-x-4 sm:grid-cols-2">
                        <Form.Item name="purpose" label="Purpose of visit" rules={[{ required: true, whitespace: true, message: 'Please specify the purpose of the visit' }]}>
                          <Input placeholder="e.g. Weekend home visit" />
                        </Form.Item>
                        <Form.Item name="destination" label="Destination" rules={[{ required: true, whitespace: true, message: 'Please specify destination' }]}>
                          <Input placeholder="e.g. Madurai" />
                        </Form.Item>
                      </div>
                      <Form.Item name="dates" label="Visit dates" rules={[{ required: true, message: 'Select visit dates' }]}>
                        <DatePicker.RangePicker className="w-full" disabledDate={date => date.isBefore(moment(), 'day')} />
                      </Form.Item>
                      <div className="grid gap-x-4 sm:grid-cols-2">
                        <Form.Item name="exitTime" label="Exit time" rules={[{ required: true }]}><Input type="time" /></Form.Item>
                        <Form.Item name="returnTime" label="Return time" rules={[{ required: true }]}><Input type="time" /></Form.Item>
                      </div>
                      {dates?.[0] && dates?.[1] && exitTime && returnTime && (
                        <dl className="student-metrics mb-4">
                          <div className="student-panel student-metric">
                            <dt>Planned exit</dt><dd>{requestTimestamp(combineDateAndTime(dates[0], exitTime))}</dd>
                          </div>
                          <div className="student-panel student-metric">
                            <dt>Expected return</dt><dd>{requestTimestamp(combineDateAndTime(dates[1], returnTime))}</dd>
                          </div>
                        </dl>
                      )}
                      <Space wrap>
                        <Button permissionAction="create" type="primary" htmlType="submit" loading={submitLoading} disabled={loading}>Submit request</Button>
                        <Button disabled={submitLoading} onClick={() => form.resetFields()}>Reset</Button>
                      </Space>
                      {outpassRules && (
                        <div className="mt-4 text-xs text-slate-600 space-y-1">
                          {(outpassRules.require_parent_approval || outpassRules.require_tutor_approval) && (
                            <div>Approvals needed: {[outpassRules.require_parent_approval && 'Parent', outpassRules.require_tutor_approval && 'Tutor', 'Warden'].filter(Boolean).join(' · ')}</div>
                          )}
                          {outpassRules.curfew_enabled && (
                            <div>Curfew hours: Exit {outpassRules.allowed_exit_from}–{outpassRules.allowed_exit_to}, same-day return by {outpassRules.curfew_return_by}</div>
                          )}
                        </div>
                      )}
                    </Form>
                  )}
                </RequestPanel>
            ) },
            {
              key: 'history',
              label: 'Request history',
              children: (
                <RequestPanel title="Gate pass history" count={history.length}>
                  <Table columns={columns} dataSource={history} rowKey="id" loading={loading}
                    scroll={{ x: 970 }} pagination={requestPagination} />
                </RequestPanel>
              ),
            },
            {
              key: 'status',
              label: 'Current pass',
              children: (
                <RequestPanel title="Current gate pass" padded>
                  {currentOutpass ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
                      
                      {/* Left: Outpass Info */}
                      <div className="space-y-6">
                        <div className="p-6 bg-slate-50 rounded-surface border border-slate-100 space-y-4">
                          <div className="flex justify-between items-center pb-3 border-b border-slate-200/60">
                            <Text className="text-slate-500 font-semibold uppercase text-xs tracking-wider">Outpass Details</Text>
                            {getStatusTag(currentOutpass.status)}
                          </div>
                          
                          <StudentApplicationDetails kind="gatepass" row={{ ...currentOutpass, Approver: history.find(pass => pass.id === currentOutpass.id)?.Approver }} />
                        </div>

                        {currentOutpass.status === 'pending' && (
                          <Button permissionAction="delete" danger type="primary" onClick={handleCancel} loading={cancelLoading} className="h-12 w-full rounded-control font-bold flex items-center justify-center gap-2">
                            <XCircle size={16} /> Cancel Outpass Request
                          </Button>
                        )}
                      </div>

                      {/* Right: QR Code Visualizer */}
                      <div className="flex flex-col items-center justify-center p-3 sm:p-8 bg-slate-50 border border-slate-100 rounded-surface">
                        {(currentOutpass.status === 'approved' || currentOutpass.status === 'outside') && currentOutpass.qr_token ? (
                          <div className="text-center space-y-4">
                            <div className="p-4 bg-white rounded-surface shadow-sm border border-slate-200 w-fit mx-auto">
                              <QRCode value={currentOutpass.qr_token} size={180} />
                            </div>
                            <Text strong className="text-blue-600 block">Outpass Token Ready</Text>
                            <Paragraph className="text-slate-400 text-xs max-w-sm">
                              Present this QR code to the gate security officer on exit and return. 
                              The officer will scan this code to record logs automatically.
                            </Paragraph>
                          </div>
                        ) : (
                          <div className="text-center p-6 space-y-3">
                            <Clock size={48} className="text-amber-500 mx-auto" />
                            <Text strong className="text-slate-700 block">
                              {currentOutpass.qr_available_at ? 'QR Pass Scheduled' : 'Awaiting Authorization'}
                            </Text>
                            <Text className="text-slate-400 text-xs max-w-sm block">
                              {currentOutpass.qr_available_at
                                ? `Approved! Your QR code will appear after ${requestTimestamp(currentOutpass.qr_available_at)}.`
                                : pendingPreApprovalSummary(currentOutpass).length > 0
                                  ? `Awaiting ${pendingPreApprovalSummary(currentOutpass).join(' and ').toLowerCase()} approval before warden finalization.`
                                  : currentOutpass.Hostel?.parent_approval_required && !currentOutpass.ParentDecision
                                    ? 'Your linked parent must give consent before the warden can approve this request.'
                                    : 'Your QR pass will be available after warden approval.'}
                            </Text>
                            <WorkflowStepsTags steps={currentOutpass.ApprovalSteps} />
                          </div>
                        )}
                      </div>

                    </div>
                  ) : (
                    <Empty description={
                      <div className="text-center space-y-2">
                        <Text type="secondary">No active outpass permits found.</Text>
                        <Button permissionAction="create" type="primary" onClick={() => setActiveTab('request')} className="bg-blue-600 hover:bg-blue-700 h-10 rounded-control block mx-auto mt-4">
                          Create Outpass Request
                        </Button>
                      </div>
                    } />
                  )}
                </RequestPanel>
              )
            }
          ]}>
          <Modal title={selectedPass ? `Gate pass · GP-${selectedPass.id}` : 'Gate pass'}
            open={!!selectedPass} onCancel={() => setSelectedPass(null)} footer={null} width={680}>
            {selectedPass && <>
              <StudentApplicationDetails kind="gatepass" row={selectedPass} />
              {['approved', 'outside'].includes(selectedPass.status) && selectedPass.qr_token &&
                <QRCode value={selectedPass.qr_token} size={180} />}
            </>}
          </Modal>
        </StudentRequestPage>

    </ConfigProvider>
  );
};

export default StudentOutpass;
