import React, { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Space, Spin, Table, Tabs, Typography } from 'antd';
import { managementReports } from '../../../../shared/managementReports.js';
import api from '../../services/api';
import { usePermissions } from '../../context/PermissionContext';
import { saveBlob } from '../../utils/reportExport';
import ReportPreview from './ReportPreview';

const errorText = error => error.response?.data?.message || 'Unable to load the report. Try again.';

export default function ManagementReports() {
  const [active, setActive] = useState('students');
  const [scope, setScope] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api.get('/oversight/reports', { signal: controller.signal }).then(response => setScope(response.data.data))
      .catch(error => { if (!controller.signal.aborted) setError(errorText(error)); });
    return () => controller.abort();
  }, []);
  return <section>
    <Typography.Title level={2}>Reports</Typography.Title>
    {error && <Alert showIcon type="error" message={error} />}
    {!scope && !error && <Spin />}
    {scope && <Card>
      <Tabs activeKey={active} onChange={setActive} items={managementReports.map(report => ({ key: report.id, label: report.title }))} />
      <Report key={active} config={managementReports.find(item => item.id === active)} scope={scope} />
    </Card>}
  </section>;
}

function Report({ config, scope }) {
  const [form] = Form.useForm();
  const attendanceView = Form.useWatch('view', form);
  const { can } = usePermissions();
  const [report, setReport] = useState(null);
  const [query, setQuery] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const load = async values => {
    setError('');
    setLoading(true);
    setReport(null);
    try {
      const params = config.id === 'attendance' && values.view === 'monthly'
        ? { hostel: values.hostel, college: values.college, view: 'monthly', ...monthRange(values.month, scope.today) } : values;
      const response = await api.get('/oversight/reports/' + config.id, { params });
      setQuery(params);
      setReport(response.data.data);
      setRevision(value => value + 1);
    } catch (error) { setError(errorText(error)); }
    finally { setLoading(false); }
  };
  const download = async (format, view) => {
    setError('');
    setDownloading(true);
    try {
      const response = await api.post('/oversight/reports/' + config.id + '/download',
        { ...view, format, version: report.version }, { params: query, responseType: 'blob' });
      saveBlob(response.data, config.title.replaceAll(' ', '-') + '.' + format);
    } catch (error) {
      let message = errorText(error);
      if (error.response?.data instanceof Blob) {
        try { message = JSON.parse(await error.response.data.text()).message || message; } catch { /* keep fallback */ }
      }
      setError(message);
    } finally { setDownloading(false); }
  };
  const initial = { hostel: config.monthly ? scope.hostels[0]?.id : undefined,
    month: scope.today.slice(0, 7), from: scope.today, to: scope.today, view: 'daily' };
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Form form={form} layout="inline" initialValues={initial} onFinish={load}
      onValuesChange={() => { setReport(null); setError(''); }} disabled={loading || downloading}
      style={{ gap: 12 }}>
      <Form.Item label="Hostel" name="hostel" >
        <Select aria-label="Hostel" placeholder="All permitted hostels" allowClear style={{ minWidth: 180 }}
          options={scope.hostels.map(hostel => ({ value: hostel.id, label: hostel.name }))} />
      </Form.Item>
      {!config.monthly && <Form.Item label="College" name="college">
        <Select aria-label="College" allowClear placeholder="All permitted colleges" style={{ minWidth: 160 }}
          options={scope.colleges.map(college => ({ value: college, label: college.toUpperCase() }))} />
      </Form.Item>}
      {config.id === 'attendance' && <Form.Item label="View" name="view">
        <Select aria-label="Attendance view" options={[{ value: 'daily', label: 'Daily' }, { value: 'monthly', label: 'Monthly' }]} />
      </Form.Item>}
      {(config.monthly || attendanceView === 'monthly') && <Form.Item label="Month" name="month" rules={[{ required: true }]}>
        <Input aria-label="Month" type="month" max={scope.today.slice(0, 7)} />
      </Form.Item>}
      {config.id === 'attendance' && attendanceView !== 'monthly' && ['from', 'to'].map(field =>
        <Form.Item key={field} label={field === 'from' ? 'From' : 'Through'} name={field} rules={[{ required: true }]}>
          <Input aria-label={field === 'from' ? 'From date' : 'Through date'} type="date" max={scope.today} />
        </Form.Item>)}
      <Button type="primary" htmlType="submit" loading={loading}>Preview report</Button>
    </Form>
    {error && <Alert showIcon type="error" message={error} />}
    {report?.summary.length > 0 && <Table aria-label="Report calculations and totals" size="small" pagination={false}
      dataSource={report.summary.map(([metric, value]) => ({ metric, value }))} rowKey="metric"
      columns={[{ title: 'Metric', dataIndex: 'metric' }, { title: 'Value', dataIndex: 'value', render: value => value ?? 'Unavailable' }]} />}
    {report?.note && <Typography.Paragraph type="secondary">{report.note}</Typography.Paragraph>}
    {report && <ReportPreview key={revision} title={config.title} rows={report.rows} downloadReport={download}
      canDownload={can('management-reports', 'export')} downloading={downloading} compact />}
  </Space>;
}

function monthRange(month, today) {
  const [year, number] = month.split('-').map(Number);
  const end = month + '-' + new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: month + '-01', to: end < today ? end : today };
}
