import React, { useEffect, useState } from 'react';
import { Button, Card, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Calendar, Plus, RefreshCw, Search } from 'lucide-react';
import Alert from '../common/WorkspaceAlert';
import WorkspacePageHeader from '../common/WorkspacePageHeader';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import { adminAPI } from '../../services/api';
import BatchAllocationReview from './BatchAllocationReview';
import { COLLEGES } from '../../../../shared/colleges.js';
import SelectionOptions from '../common/SelectionOptions';
const { Text } = Typography;
export default function ManageSessions() {
  const [form] = Form.useForm();
  const [batches, setBatches] = useState([]), [hostels, setHostels] = useState([]);
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null), [open, setOpen] = useState(false), [review, setReview] = useState(false);
  const [search, setSearch] = useState(''), [hostelFilter, setHostelFilter] = useState(undefined);
  const start = Form.useWatch('start_year', form), end = Form.useWatch('end_year', form);
  const assignedHostel = Form.useWatch('hostel_id', form);
  const load = async () => {
    setLoading(true);
    try {
      const [a, b] = await Promise.all([adminAPI.getSessions(), adminAPI.getHostels()]);
      setBatches(a.data.data || []); setHostels(b.data.data || []);
    } catch (error) { message.error(error.response?.data?.message || 'Unable to load batches'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const edit = batch => {
    setEditing(batch); form.resetFields();
    if (batch) form.setFieldsValue({ start_year: Number(batch.start_date.slice(0, 4)), end_year: Number(batch.end_date.slice(0, 4)), hostel_id: batch.hostel_id, gender: batch.gender, college: batch.college ?? 'nec' });
    setOpen(true);
  };
  const save = async values => {
    setSaving(true);
    try {
      if (editing) await adminAPI.updateSession(editing.id, { ...values, is_active: true });
      else await adminAPI.createSession(values);
      message.success('Batch saved. Review allocation to update existing students.');
      setOpen(false); await load(); setReview(true);
    } catch (error) { message.error(error.response?.data?.message || 'Unable to save batch'); }
    finally { setSaving(false); }
  };
  const submit = values => {
    if (editing && (Number(values.hostel_id) !== Number(editing.hostel_id) || Number(values.start_year) !== Number(editing.erp_batch_year) || values.gender !== editing.gender || values.college !== (editing.college ?? 'nec'))) {
      Modal.confirm({ title: 'Change batch allocation rules?', content: `${editing.student_count || 0} students currently belong to this batch. After saving, review the proposed student changes before applying them.`, onOk: () => save(values) });
    } else return save(values);
  };
  const archive = batch => Modal.confirm({ title: `Archive ${batch.name}?`, content: 'Batches with active students cannot be archived. Historical records are retained.', onOk: async () => {
    try { await adminAPI.deleteSession(batch.id); await load(); }
    catch (error) { message.error(error.response?.data?.message || 'Unable to archive batch'); }
  } });
  const query = search.trim().toLowerCase();
  const filtered = batches.filter(batch => (!hostelFilter || batch.hostel_id === hostelFilter) && [batch.name, batch.college ?? 'nec', batch.erp_batch_year, batch.gender, batch.hostel_name].some(value => String(value || '').toLowerCase().includes(query)));
  return <section className="module-page" aria-labelledby="manage-batches-title">
    <WorkspacePageHeader id="manage-batches-title" title="Manage Batches" icon={Calendar}
      description="Set up batches by college, admission year, and gender, then assign them to hostels." />
    <Alert persistent type="info" showIcon title="One batch belongs to one hostel. A hostel can contain multiple batches." description="Configure each college, admission year and gender. Create LAPC batches for the LAPC hostel and import its students through Excel. In Manage Inventories, assign the boys’ and LAPC hostels to one inventory with Shared inventory billing for a common daily rate. Historical bills keep their original hostel and amounts." className="mb-4" />
    <Card>
      <WorkspaceToolbar className="mb-4">
        <Input aria-label="Search batches" className="workspace-search" prefix={<Search size={16} aria-hidden="true" />}
          allowClear placeholder="Search batches" value={search} onChange={event => setSearch(event.target.value)} />
        <Select aria-label="Filter batches by hostel" allowClear placeholder="All hostels" value={hostelFilter}
          onChange={setHostelFilter} className="workspace-toolbar-filter" options={hostels.map(hostel => ({ value: hostel.id, label: hostel.name }))} />
        <div className="workspace-toolbar-actions">
          <Button onClick={() => setReview(true)}>Review Batch Allocation</Button>
          <Button onClick={load} loading={loading} icon={<RefreshCw size={16} />}>Refresh</Button>
          <Button type="primary" onClick={() => edit(null)} icon={<Plus size={16} />}>Add Batch</Button>
        </div>
      </WorkspaceToolbar>
      <Table loading={loading} rowKey="id" dataSource={filtered} scroll={{ x: 900 }} columns={[
        { title: 'Batch', dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name) },
        { title: 'College', dataIndex: 'college', render: value => (value ?? 'nec').toUpperCase() },
        { title: 'ERP Batch Year', dataIndex: 'erp_batch_year', render: value => value || <Tag color="orange">Needs setup</Tag> },
        { title: 'Gender', dataIndex: 'gender', render: value => value ? value[0].toUpperCase() + value.slice(1) : <Tag color="orange">Needs setup</Tag> },
        { title: 'Assigned Hostel', dataIndex: 'hostel_name', render: value => value || 'Unassigned' },
        { title: 'Inventory / Current Rate', key: 'inventory', render: (_, batch) => batch.inventory_name ? <>{batch.inventory_name}<br /><Tag color={batch.billing_mode === 'shared' ? 'blue' : 'default'}>{batch.billing_mode === 'shared' ? 'Shared daily rate' : 'Hostel daily rate'}</Tag></> : 'No inventory assigned' },
        { title: 'Students', dataIndex: 'student_count' },
        { title: 'Status', dataIndex: 'is_active', render: value => <Tag color={value ? 'green' : 'default'}>{value ? 'Active' : 'Archived'}</Tag> },
        { title: 'Actions', key: 'actions', align: 'center', width: 174, render: (_, batch) => <Space><Button onClick={() => edit(batch)}>Edit</Button><Button danger disabled={!batch.is_active} onClick={() => archive(batch)}>Archive</Button></Space> }
      ]} locale={{ emptyText: query || hostelFilter ? 'No batches match your filters' : 'No batches yet' }} />
    </Card>
    <Modal title={editing ? 'Edit Batch' : 'Add Batch'} open={open} onCancel={() => !saving && setOpen(false)} onOk={() => form.submit()} confirmLoading={saving} okText="Save Batch">
      <Form form={form} layout="vertical" initialValues={{ college: 'nec' }} onFinish={submit} disabled={saving}>
        <Form.Item name="college" label="College" rules={[{ required: true }]} extra="NEC and LAPC can use the same admission year and gender with different hostels.">
          <SelectionOptions aria-label="College" options={COLLEGES} />
        </Form.Item>
        <Space align="start"><Form.Item name="start_year" label="Start Year" rules={[{ required: true }]}><InputNumber min={2000} max={2099} onChange={year => { if (!editing && year) form.setFieldsValue({ end_year: year + 4 }); }} /></Form.Item><Form.Item name="end_year" label="End Year" dependencies={['start_year']} rules={[{ required: true }, { validator: (_, value) => value > form.getFieldValue('start_year') ? Promise.resolve() : Promise.reject(new Error('End year must be later')) }]}><InputNumber min={2001} max={2100} /></Form.Item></Space>
        <Form.Item label="Batch Name"><Input readOnly value={start && end ? `${start}-${end}` : ''} /></Form.Item>
        <Form.Item label="ERP Batch Year" htmlFor="erp-batch-year"><Input id="erp-batch-year" readOnly value={start || ''} /></Form.Item>
        <Form.Item name="gender" label="Gender" rules={[{ required: true, message: 'Select batch gender' }]}><Select placeholder="Choose gender" options={[{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }]} /></Form.Item>
        <Form.Item name="hostel_id" label="Assigned Hostel" rules={[{ required: true }]}><Select placeholder="Choose hostel" options={hostels.map(hostel => ({ value: hostel.id, label: hostel.name }))} /></Form.Item>
        <Text type="secondary">ERP batch {start || '2024'} → {start && end ? `${start}-${end}` : '2024-2028'} → {hostels.find(hostel => hostel.id === assignedHostel)?.name || 'Choose hostel'}</Text>
      </Form>
    </Modal>
    <BatchAllocationReview open={review} onClose={() => setReview(false)} onApplied={load} />
  </section>;
}
