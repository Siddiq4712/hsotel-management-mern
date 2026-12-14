import MomentMonthSelector from '../common/MomentMonthSelector';
import { MessEmpty, MessPageHeader } from './MessPageDesign';
import { PermissionButton as Button } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import React, { useState, useEffect, useCallback } from 'react';
import { Form, Select, Input, InputNumber, Table, Typography, Space, Tag, Tooltip } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Wallet, RefreshCw, Save } from 'lucide-react';
import { messAPI } from '../../services/api';
import moment from 'moment';

const { Option } = Select;
const { TextArea } = Input;
const { Text } = Typography;

const IncomeEntryManager = () => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [recentEntries, setRecentEntries] = useState([]);
  const [selectedDate, setSelectedDate] = useState(moment());

  // --- NAVIGATION HANDLERS ---
  const handleToday = () => setSelectedDate(moment());

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = {
        month: selectedDate.month() + 1,
        year: selectedDate.year()
      };
      const response = await messAPI.getIncomeEntries(params);
      setRecentEntries(response.data.data || []);
    } catch (error) {
      message.error('Failed to sync financial entries');
    } finally {
      setTimeout(() => setLoading(false), 800);
    }
  }, [selectedDate]);

  useEffect(() => { fetchEntries(); }, [fetchEntries]);

  const onFinish = async (values) => {
    setSubmitting(true);
    try {
      const payload = {
        ...values,
        date: values.date.format('YYYY-MM-DD'),
      };
      await messAPI.createIncomeEntry(payload);
      message.success(`Entry for '${values.type}' successfully recorded`);
      form.resetFields(['amount', 'description']);
      fetchEntries();
    } catch (error) {
      message.error(`Entry error: ${error.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: 'Entry Details',
      key: 'details',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{moment(r.received_date).format('DD MMM YYYY')}</Text>
          <Text type="secondary">REC-{r.id}</Text>
        </Space>
      )
    },
    {
      title: 'Classification',
      dataIndex: ['IncomeType', 'name'],
      render: (type) => (
        <Tag color="processing" variant="filled">{type}</Tag>
      )
    },
    {
      title: 'Description',
      dataIndex: 'description',
      ellipsis: true,
      render: (t) => <Text type={t ? undefined : 'secondary'}>{t || 'No details provided'}</Text>
    },
    {
      title: 'Amount',
      dataIndex: 'amount',
      align: 'right',
      render: (amt) => (
        <span className="mess-billing-amount">
          ₹{parseFloat(amt).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
        </span>
      ),
    },
    {
      title: 'Auditor',
      key: 'auditor',
      align: 'right',
      render: (_, r) => (
        <Tooltip title="Recorded by">
          <Tag variant="filled">
            {r.IncomeReceivedBy?.userName || 'Admin'}
          </Tag>
        </Tooltip>
      )
    }
  ];

  return (
    <section className="mess-design">
      <MessPageHeader title="Income & Deductions" description="Manage cash tokens and Sister Concern credit billing." hideScope
        actions={<>
          <MomentMonthSelector aria-label="Billing month" value={selectedDate} onChange={setSelectedDate} />
          <Button onClick={handleToday}>Current Month</Button>
        </>}
      />

      <div className="mess-billing-grid">
        <section className="mess-panel mess-form-panel">
          <div className="mess-panel-heading"><h2>New Transaction</h2></div>
          <Form form={form} layout="vertical" onFinish={onFinish} initialValues={{ date: moment() }} className="mess-billing-form">
            <Form.Item name="type" label="Income or Deduction Type" rules={[{ required: true }]}>
              <Select placeholder="Select type">
                <Option value="Sister Concern Bill">Sister Concern (Credit Token)</Option>
                <Option value="Cash Token">Cash Token (Less)</Option>
              </Select>
            </Form.Item>
            <Form.Item name="date" label="Transaction Date" rules={[{ required: true }]}>
              <DatePicker />
            </Form.Item>
            <Form.Item name="amount" label="Total Amount (₹)" rules={[{ required: true }]}>
              <InputNumber min={0.01} precision={2} prefix="₹" placeholder="0.00" />
            </Form.Item>
            <Form.Item name="description" label="Audit Remarks">
              <TextArea rows={3} placeholder="e.g. Guest lunch meeting charges" />
            </Form.Item>
            <Button permissionAction="create" type="primary" htmlType="submit" block loading={submitting} icon={<Save size={16} />}>
              Save Entry
            </Button>
          </Form>
        </section>

        <section className="mess-panel inventory-table mess-billing-log">
          <div className="mess-panel-heading">
            <h2>Entry Logs</h2>
            <Button icon={<RefreshCw size={16} />} onClick={fetchEntries} loading={loading}>Refresh</Button>
          </div>
          <Table
            columns={columns}
            dataSource={loading ? [] : recentEntries}
            rowKey="id"
            loading={loading}
            pagination={{ pageSize: 8 }}
            scroll={{ x: 650 }}
            locale={{ emptyText: <MessEmpty icon={Wallet} title={`No transactions recorded for ${selectedDate.format('MMMM YYYY')}.`} /> }}
          />
        </section>
      </div>
    </section>
  );
};

export default IncomeEntryManager;
