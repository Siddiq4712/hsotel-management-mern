import MomentMonthSelector from '../common/MomentMonthSelector';
import { MessEmpty, MessPageHeader } from './MessPageDesign';
import Alert from '../common/WorkspaceAlert';
import { PermissionButton as Button, PermissionPopconfirm as Popconfirm } from '../common/PermissionControls';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Form, Select, Input, InputNumber, Table, Typography, Space, Tag } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Newspaper, RefreshCw, Save, Trash2, AlertTriangle } from 'lucide-react';
import { messAPI } from '../../services/api';
import moment from 'moment';

const { Option } = Select;
const { Text } = Typography;

const PaperBillGenerator = () => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [rawFees, setRawFees] = useState([]); // Store individual records
  const [selectedDate, setSelectedDate] = useState(moment());


  const fetchInitialData = useCallback(async () => {
    setLoading(true);
    try {
      const [sessionsRes, feesRes] = await Promise.all([
        messAPI.getSessions(),
        messAPI.getStudentFees({ 
          fee_type: 'newspaper',
          month: selectedDate.month() + 1,
          year: selectedDate.year()
        })
      ]);
      setSessions(sessionsRes.data.data || []);
      setRawFees(feesRes.data.data || []);
    } catch (error) {
      message.error('Failed to sync billing data');
    } finally {
      setTimeout(() => setLoading(false), 500);
    }
  }, [selectedDate]);

  useEffect(() => { fetchInitialData(); }, [fetchInitialData]);

  // --- POWER BI STYLE GROUPING LOGIC ---
  // Groups individual student fees into "Batches" based on description and time proximity
  const feeBatches = useMemo(() => {
    const batches = {};
    
    rawFees.forEach(fee => {
      // Create a unique key using description, amount, and the minute it was created
      const timeKey = moment(fee.createdAt).format('YYYY-MM-DD HH:mm');
      const batchKey = `${fee.description}-${fee.amount}-${timeKey}`;
      
      if (!batches[batchKey]) {
        batches[batchKey] = {
          key: batchKey,
          description: fee.description,
          amount: parseFloat(fee.amount),
          createdAt: fee.createdAt,
          issuedBy: fee.IssuedBy?.userName,
          ids: [], // Store all individual record IDs for deletion
          studentCount: 0,
          totalValue: 0,
        };
      }
      
      batches[batchKey].ids.push(fee.id);
      batches[batchKey].studentCount += 1;
      batches[batchKey].totalValue += parseFloat(fee.amount);
    });

    return Object.values(batches).sort((a, b) => moment(b.createdAt).diff(moment(a.createdAt)));
  }, [rawFees]);

  const onFinish = async (values) => {
    setSubmitting(true);
    try {
      const payload = {
        ...values,
        fee_type: 'newspaper',
        month: selectedDate.month() + 1,
        year: selectedDate.year(),
      };
      await messAPI.createBulkStudentFee(payload);
      message.success(`Successfully applied bills to session`);
      form.resetFields(['description', 'amount']);
      fetchInitialData();
    } catch (error) {
      message.error(`Billing error: ${error.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // --- DELETE/UNDO BATCH LOGIC ---
  // Inside PaperBillGenerator.js

const handleDeleteBatch = async (batch) => {
  setLoading(true);
  try {
    // Using the new Bulk Delete API
    await messAPI.bulkDeleteStudentFees(batch.ids);
    
    message.success(`Step Reverted: "${batch.description}"`);
    message.info(`${batch.studentCount} student records were removed.`);
    fetchInitialData();
  } catch (error) {
    console.error(error);
    message.error('Failed to revert this batch. Please check network logs.');
  } finally {
    setLoading(false);
  }
};
  const columns = [
    {
      title: 'Applied Step / Batch',
      key: 'batch',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.description}</Text>
          <Text type="secondary">{moment(r.createdAt).format('DD MMM, HH:mm')}</Text>
        </Space>
      )
    },
    {
      title: 'Impact',
      key: 'impact',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text>{r.studentCount} Students</Text>
          <span className="mess-billing-amount">₹{r.totalValue.toFixed(2)} total</span>
        </Space>
      )
    },
    {
      title: 'Rate',
      dataIndex: 'amount',
      render: (amt) => <Tag color="processing" variant="filled">₹{amt} / student</Tag>
    },
    {
      title: 'Action',
      key: 'action',
      align: 'right',
      render: (_, r) => (
        <Popconfirm permissionAction="delete"
            title="Undo this action?"
            description={`This will delete all ${r.studentCount} individual fee records created in this batch. This cannot be undone.`}
            onConfirm={() => handleDeleteBatch(r)}
            okText="Yes, Revert"
            cancelText="Cancel"
            okButtonProps={{ danger: true, icon: <RefreshCw size={14} /> }}
            icon={<AlertTriangle className="text-red-500" size={20} />}
          >
          <Button danger type="text" icon={<Trash2 size={16} />}>Revert</Button>
        </Popconfirm>
      )
    }
  ];

  return (
    <section className="mess-design">
      <MessPageHeader title="Paper Bill Center" description="Review and correct paper bill charges by month." hideScope
        actions={<>
          <MomentMonthSelector aria-label="Billing month" value={selectedDate} onChange={setSelectedDate} />
        </>}
      />

      <div className="mess-billing-grid">
        <section className="mess-panel mess-form-panel">
          <div className="mess-panel-heading"><h2>New Applied Step</h2></div>
          <Form form={form} layout="vertical" onFinish={onFinish} className="mess-billing-form">
            <Form.Item name="session_id" label="Target Batch" rules={[{ required: true }]}>
              <Select placeholder="Choose batch">
                {sessions.map(session => <Option key={session.id} value={session.id}>{session.name}</Option>)}
              </Select>
            </Form.Item>
            <Form.Item name="description" label="Step Label" rules={[{ required: true }]}>
              <Input placeholder="e.g. December newspaper charge" />
            </Form.Item>
            <Form.Item name="amount" label="Amount per Student" rules={[{ required: true }]}>
              <InputNumber min={0.01} precision={2} prefix="₹" />
            </Form.Item>
            <Alert persistent type="info" showIcon title="Use Revert in the log to undo an entire billing batch." />
            <Button permissionAction="create" type="primary" htmlType="submit" block loading={submitting} icon={<Save size={16} />}>
              Apply Billing Step
            </Button>
          </Form>
        </section>

        <section className="mess-panel inventory-table mess-billing-log">
          <div className="mess-panel-heading">
            <h2>Applied Steps Log</h2>
            <Button icon={<RefreshCw size={16} />} onClick={fetchInitialData} loading={loading}>Refresh</Button>
          </div>
          <Table
            columns={columns}
            dataSource={feeBatches}
            loading={loading}
            pagination={{ pageSize: 8 }}
            scroll={{ x: 520 }}
            locale={{ emptyText: <MessEmpty icon={Newspaper} title="No billing batches found for this month." /> }}
          />
        </section>
      </div>
    </section>
  );
};

export default PaperBillGenerator;
