import React, { useState, useEffect, useCallback, useMemo } from 'react';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import { Typography, Row, Col, Button, Space, Select, ConfigProvider, Tag, Modal, Input, Form, Table } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Wrench, Plus, CheckCircle2, AlertCircle, XCircle, User, RefreshCw, Search, ShieldAlert, Info, Clock, Activity } from 'lucide-react';
import { adminAPI } from '../../services/api';
import moment from 'moment';

const { Title, Text, Paragraph } = Typography;
const { TextArea } = Input;
const { Option } = Select;

const ManageMaintenance = () => {
  const [form] = Form.useForm();
  const [maintenance, setMaintenance] = useState([]);
  const [hostels, setHostels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [maintRes, hostelRes] = await Promise.all([
        adminAPI.getMaintenance(),
        adminAPI.getHostels()
      ]);
      setMaintenance(maintRes.data.data || []);
      setHostels(hostelRes.data.data || []);
    } catch (error) {
      message.error('Facility ledger synchronization failed.');
    } finally {
      setTimeout(() => setLoading(false), 800);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleCreateMaintenance = async (values) => {
    setCreateLoading(true);
    try {
      await adminAPI.createMaintenance({
        ...values,
        hostel_id: parseInt(values.hostel_id),
        room_id: values.room_id ? parseInt(values.room_id) : null,
      });
      
      message.success('Maintenance protocol initiated successfully.');
      setShowCreateModal(false);
      form.resetFields();
      fetchData();
    } catch (error) {
      message.error(error.response?.data?.message || 'Protocol violation: Creation failed');
    } finally {
      setCreateLoading(false);
    }
  };

  const priorityConfig = {
    urgent: { color: 'error', label: 'Urgent', bg: 'bg-rose-50', text: 'text-rose-600' },
    high: { color: 'warning', label: 'High', bg: 'bg-orange-50', text: 'text-orange-600' },
    medium: { color: 'processing', label: 'Medium', bg: 'bg-blue-50', text: 'text-blue-600' },
    low: { color: 'default', label: 'Low', bg: 'bg-slate-50', text: 'text-slate-600' }
  };

  const statusConfig = {
    reported: { color: 'warning', label: 'Reported', icon: <AlertCircle size={12} /> },
    in_progress: { color: 'processing', label: 'In Repair', icon: <Clock size={12} /> },
    completed: { color: 'success', label: 'Resolved', icon: <CheckCircle2 size={12} /> },
    cancelled: { color: 'default', label: 'Voided', icon: <XCircle size={12} /> }
  };

  const filteredData = useMemo(() => {
    return maintenance.filter(item => 
      item.issue_type.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.Hostel?.name.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }, [maintenance, searchTerm]);

  const columns = [
    {
      title: 'Issue Identification',
      key: 'issue',
      render: (_, r) => (
        <Space gap={3}>
          <div className={`p-2 rounded-control ${priorityConfig[r.priority].bg} ${priorityConfig[r.priority].text}`}>
            <Wrench size={18} />
          </div>
          <Space direction="vertical" size={0}>
            <Text strong className="text-slate-700" style={{ fontWeight: 500 }}>{r.issue_type}</Text>
            <Text className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Ref: #MNT-{r.id}</Text>
          </Space>
        </Space>
      )
    },
    {
      title: 'Hostel Unit',
      dataIndex: ['Hostel', 'name'],
      render: (name) => <Text className="text-xs text-slate-600">{name || 'General'}</Text>
    },
    {
      title: 'Workflow Status',
      dataIndex: 'status',
      render: (s) => (
        <Tag icon={statusConfig[s]?.icon} color={statusConfig[s]?.color} className="rounded-full border-none px-3 font-bold uppercase text-[9px]">
          {statusConfig[s]?.label || s}
        </Tag>
      )
    },
    {
      title: 'Protocol Info',
      key: 'reporter',
      render: (_, r) => (
        <div className="flex flex-col">
          <Space size={4} className="text-xs text-slate-600"><User size={12} strokeWidth={1.5}/> {r.ReportedBy?.userName || 'System'}</Space>
          <Text className="text-[9px] text-slate-400 font-bold uppercase">{moment(r.createdAt).fromNow()}</Text>
        </div>
      )
    },
    {
      title: 'Action',
      key: 'action',
      align: 'right',
      render: () => <Button type="text" icon={<RefreshCw size={14}/>} className="text-slate-300 hover:text-blue-500" />
    }
  ];

  return (
    <ConfigProvider>
      <div className="module-page p-8 bg-slate-50 min-h-screen">
        
        {/* Institutional Header */}
        <div className="module-page-header flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-8">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-blue-600 rounded-control shadow-lg shadow-blue-100">
              <Activity className="text-white" size={24} />
            </div>
            <div>
              <Title level={2} style={{ margin: 0, fontWeight: 400 }}>Facility Maintenance</Title>
              <Text type="secondary" style={{ fontWeight: 300 }}>Institutional oversight of hostel repair protocols and infrastructure health</Text>
            </div>
          </div>
          <Button 
            type="primary" 
            icon={<Plus size={18}/>} 
            onClick={() => setShowCreateModal(true)}
            className="h-10 rounded-control px-6 font-medium shadow-sm border-none bg-blue-600"
          >
            Report Incident
          </Button>
        </div>

        <section className="workspace-data-panel" aria-label="Maintenance records">
          <div className="workspace-toolbar workspace-data-toolbar justify-between">
            <Input className="workspace-search" aria-label="Search maintenance records" placeholder="Search by issue or unit"
              prefix={<Search size={16} aria-hidden="true" />} value={searchTerm} onChange={event => setSearchTerm(event.target.value)} allowClear />
            <Button icon={<RefreshCw size={16} />} onClick={fetchData} loading={loading}>Refresh</Button>
          </div>
          {!loading && <WorkspaceTableSummary entries={[
            ['Total incidents', maintenance.length],
            ['Active repairs', maintenance.filter(row => row.status === 'in_progress').length],
            ['Resolved', maintenance.filter(row => row.status === 'completed').length],
            ['Urgent', maintenance.filter(row => row.priority === 'urgent').length],
          ]} />}
          <Table rowKey="id" columns={columns} dataSource={filteredData} loading={loading} scroll={{ x: 760 }}
            pagination={{ pageSize: 8, showSizeChanger: false }} locale={{ emptyText: 'No maintenance records found.' }} />
        </section>

        {/* Incident Reporting Modal */}
        <Modal
          title={<div className="flex items-center gap-2 text-blue-600" style={{ fontWeight: 400 }}><ShieldAlert size={18}/> Incident Reporting Protocol</div>}
          open={showCreateModal}
          onCancel={() => setShowCreateModal(false)}
          footer={null}
          className="rounded-surface"
          width={500}
        >
          <Form form={form} layout="vertical" onFinish={handleCreateMaintenance} className="mt-6" initialValues={{ priority: 'medium' }}>
            <Form.Item name="hostel_id" label={<Text style={{ fontWeight: 500 }} className="text-xs text-slate-500 uppercase tracking-wider">Target Hostel Unit</Text>} rules={[{ required: true }]}>
              <Select placeholder="Select Institutional Unit" className="h-11 w-full">
                {hostels.map(h => <Option key={h.id} value={h.id}>{h.name}</Option>)}
              </Select>
            </Form.Item>

            <Row gutter={16}>
              <Col span={12}>
                <Form.Item name="issue_type" label={<Text style={{ fontWeight: 500 }} className="text-xs text-slate-500 uppercase tracking-wider">Classification</Text>} rules={[{ required: true }]}>
                  <Input placeholder="e.g. Plumbing" className="h-11 rounded-control" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="priority" label={<Text style={{ fontWeight: 500 }} className="text-xs text-slate-500 uppercase tracking-wider">Urgency Level</Text>} rules={[{ required: true }]}>
                  <Select className="h-11">
                    <Option value="low">Low Impact</Option>
                    <Option value="medium">Standard</Option>
                    <Option value="high">High Priority</Option>
                    <Option value="urgent">Critical Failure</Option>
                  </Select>
                </Form.Item>
              </Col>
            </Row>

            <Form.Item name="description" label={<Text style={{ fontWeight: 500 }} className="text-xs text-slate-500 uppercase tracking-wider">Diagnostic Details</Text>} rules={[{ required: true }]}>
              <TextArea rows={4} placeholder="Detail the physical failure or maintenance requirement..." className="rounded-control p-3 border-slate-200" />
            </Form.Item>

            <div className="bg-blue-50/50 p-4 rounded-surface border border-blue-100 flex gap-3 mb-6">
              <Info size={16} className="text-blue-500 shrink-0 mt-0.5" strokeWidth={1.5} />
              <Text className="text-[11px] text-blue-700 font-light leading-relaxed">Recording this incident notifies the relevant facility vendors and initiates the repair audit trail.</Text>
            </div>

            <Space className="w-full justify-end">
              <Button onClick={() => setShowCreateModal(false)} className="rounded-control h-11 px-6">Abort</Button>
              <Button type="primary" htmlType="submit" loading={createLoading} className="h-11 rounded-control px-8 font-medium shadow-sm bg-blue-600 border-none">Commit Record</Button>
            </Space>
          </Form>
        </Modal>
      </div>
    </ConfigProvider>
  );
};

export default ManageMaintenance;
