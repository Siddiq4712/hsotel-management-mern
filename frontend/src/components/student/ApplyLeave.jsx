import { PermissionButton as Button } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import React, { useEffect, useState } from 'react';
import { Form, Input, Select, Typography, Row, Col, Space, Divider, ConfigProvider } from 'antd';
import { message } from '../common/workspaceFeedback';
import Alert from '../common/WorkspaceAlert';
import StudentRequestPage from './StudentRequestPage';
import { RequestPanel } from '../common/RequestQueue';
import { Send, RefreshCw, Info, ShieldCheck } from 'lucide-react';
import { studentAPI } from '../../services/api';
import { fetchMyHostelWorkflowSettings } from '../../services/workflowSettingsClient';
import moment from 'moment';

const { Text } = Typography;
const { Option } = Select;
const { TextArea } = Input;

const ApplyLeave = () => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [previewData, setPreviewData] = useState({ days: 0 });
  const [file, setFile] = useState(null);
  const [leaveRules, setLeaveRules] = useState(null);

  useEffect(() => {
    fetchMyHostelWorkflowSettings().then(data => {
      setLeaveRules(data?.configuration?.leave || null);
    });
  }, []);

  // Watch for date changes to calculate duration preview
  const handleValuesChange = (_, allValues) => {
    if (allValues.dates && allValues.dates[0] && allValues.dates[1]) {
      const diff = allValues.dates[1].diff(allValues.dates[0], 'days') + 1;
      setPreviewData({ days: diff });
    } else {
      setPreviewData({ days: 0 });
    }
  };

  const onFinish = async (values) => {
    setLoading(true);
    try {
      const payload = new FormData();
      payload.append('leave_type', values.leave_type);
      payload.append('from_date', values.dates[0].format('YYYY-MM-DD'));
      payload.append('to_date', values.dates[1].format('YYYY-MM-DD'));
      payload.append('reason', values.reason.trim());
      if (file) payload.append('document', file);

      await studentAPI.applyLeave(payload);
      message.success('Leave application submitted for approval');
      form.resetFields();
      setFile(null);
      setPreviewData({ days: 0 });
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Failed to submit leave application');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ConfigProvider>
      <StudentRequestPage title="Leave Application" description="Submit a leave request for approval.">
        <Row gutter={[18, 18]}>
          {/* Left Column: Form Details */}
          <Col lg={14} xs={24}>
            <RequestPanel title="New leave application" padded>
              <Form 
                form={form} 
                layout="vertical" 
                onFinish={onFinish}
                onValuesChange={handleValuesChange}
                initialValues={{ leave_type: 'casual' }}
              >
                <Row gutter={16}>
                  <Col xs={24} sm={12}>
                    <Form.Item name="leave_type" label={<Text strong>Leave Category</Text>} rules={[{ required: true }]}>
                      <Select className="h-11" placeholder="Select type">
                        <Option value="casual">Casual Leave</Option>
                        <Option value="sick">Medical/Sick Leave</Option>
                        <Option value="emergency">Emergency Leave</Option>
                        <Option value="vacation">Semester Vacation</Option>
                        <Option value="other">Institutional/OD</Option>
                      </Select>
                    </Form.Item>
                  </Col>
                  <Col xs={24} sm={12}>
                    <Form.Item name="dates" label={<Text strong>Duration</Text>} rules={[{ required: true }]}>
                      <DatePicker.RangePicker 
                        className="w-full h-11 rounded-control"
                        disabledDate={(current) => current && current < moment().startOf('day')}
                      />
                    </Form.Item>
                  </Col>
                </Row>

                <Form.Item name="reason" label={<Text strong>Detailed Reason</Text>} rules={[{ required: true, whitespace: true }]}>
                  <TextArea rows={5} placeholder="Provide a clear explanation for your leave request..." className="rounded-control" />
                </Form.Item>

                <div className="mb-4">
                  <label className="block text-sm font-medium mb-1">Supporting document (PDF, PNG, JPEG — max 5 MB)</label>
                  <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={e => setFile(e.target.files?.[0] || null)} />
                </div>

                <Divider className="my-6 border-slate-100" />

                <Space wrap>
                  <Button permissionAction="create" 
                    type="primary" 
                    htmlType="submit" 
                    size="large" 
                    loading={loading} 
                    icon={<Send size={18} />}
                  >
                    Submit Application
                  </Button>
                  <Button 
                    size="large" 
                    icon={<RefreshCw size={18} />} 
                    onClick={() => { form.resetFields(); setPreviewData({ days: 0 }); }}
                  >
                    Reset
                  </Button>
                </Space>
              </Form>
            </RequestPanel>
          </Col>

          {/* Right Column: Preview & Policy */}
          <Col lg={10} xs={24}>
            <div className="grid gap-[18px]">
              <RequestPanel title="Application summary" padded>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center gap-3">
                      <Text type="secondary">Total duration</Text>
                      <Text strong>{previewData.days} days</Text>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-3 bg-blue-50 p-3 rounded-control">
                    <Info size={17} className="shrink-0 text-blue-600" aria-hidden="true" />
                    <Text type="secondary">
                      Leave approval does not automatically reduce mess charges. Submit a documented reduction request if eligible.
                    </Text>
                  </div>
              </RequestPanel>

              {/* Approval Notice */}
              <Alert
                message={<Text strong className="text-slate-800">Policy Notice</Text>}
                description={
                  <ul className="text-[12px] text-slate-500 list-disc pl-4 mt-1 space-y-1">
                    {leaveRules && (leaveRules.require_parent_approval || leaveRules.require_tutor_approval) && (
                      <li>Required approvals: {[leaveRules.require_parent_approval && 'Parent', leaveRules.require_tutor_approval && 'Tutor', 'Warden'].filter(Boolean).join(' → ')}.</li>
                    )}
                    {leaveRules?.auto_create_outpass_on_approve && (
                      <li>Approving this leave automatically issues an approved Gate Pass QR.</li>
                    )}
                    <li>Medical leaves require supporting documentation upon return.</li>
                    <li>Approval status can be tracked in your leave history.</li>
                  </ul>
                }
                type="info"
                showIcon
                icon={<ShieldCheck className="text-blue-500" size={20} />}
                className="rounded-surface border-blue-100 bg-white shadow-sm"
              />
            </div>
          </Col>
        </Row>
      </StudentRequestPage>
    </ConfigProvider>
  );
};

export default ApplyLeave;
