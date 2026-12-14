import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Form, Input, Select, Table, Tag, Typography } from 'antd';
import { Pencil, Plus, RefreshCw, Ruler, Search, Trash2 } from 'lucide-react';
import { messAPI } from '../../services/api';
import WorkspaceAlert from '../common/WorkspaceAlert';
import WorkspacePageHeader from '../common/WorkspacePageHeader';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import { PermissionButton, PermissionModal } from '../common/PermissionControls';

const types = [
  { value: 'weight', label: 'Weight' },
  { value: 'volume', label: 'Volume' },
  { value: 'length', label: 'Length' },
  { value: 'count', label: 'Count' },
  { value: 'other', label: 'Other' },
];

export default function UOMManagement() {
  const { message } = useWorkspaceFeedback();
  const [units, setUnits] = useState([]);
  const [type, setType] = useState();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const loadRevision = useRef(0);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [unitToDelete, setUnitToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    const revision = ++loadRevision.current;
    setLoading(true);
    setError('');
    try {
      const response = await messAPI.getUOMs(type ? { type } : {});
      if (revision === loadRevision.current) setUnits(response.data.data || []);
    } catch (failure) {
      if (revision === loadRevision.current) setError(failure.message || 'Unable to load units.');
    } finally {
      if (revision === loadRevision.current) setLoading(false);
    }
  }, [type]);

  useEffect(() => { load(); }, [load]);

  const open = (unit = {}) => {
    form.resetFields();
    form.setFieldsValue(unit);
    setEditing(unit);
  };

  const save = async (values) => {
    setSaving(true);
    try {
      if (editing.id) await messAPI.updateUOM(editing.id, values);
      else await messAPI.createUOM(values);
      message.success(editing.id ? 'Unit updated.' : 'Unit added.');
      setEditing(null);
      await load();
    } catch (failure) {
      message.error(failure.message || 'Unable to save the unit.');
    } finally {
      setSaving(false);
    }
  };

  const deleteUnit = async () => {
    if (!unitToDelete || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await messAPI.deleteUOM(unitToDelete.id);
      message.success('Unit deleted.');
      setUnitToDelete(null);
      await load();
    } catch (failure) {
      setDeleteError(failure.response?.data?.message || failure.message || 'Unable to delete the unit.');
    } finally {
      setDeleting(false);
    }
  };

  const query = search.trim().toLowerCase();
  const visibleUnits = units.filter(unit =>
    [unit.name, unit.abbreviation].some(value => String(value ?? '').toLowerCase().includes(query)));
  const columns = [
    { title: 'Unit name', dataIndex: 'name', className: 'configuration-table-name', render: value => <Typography.Text strong>{value}</Typography.Text> },
    { title: 'Abbreviation', dataIndex: 'abbreviation', width: 132, render: value => <Tag variant="filled">{value}</Tag> },
    { title: 'Measurement type', dataIndex: 'type', width: 160, render: value => types.find(option => option.value === value)?.label || value },
    { title: 'Actions', key: 'actions', align: 'right', width: 182, render: (_, unit) => <div className="configuration-table-actions">
      <PermissionButton permissionAction="edit" size="small" type="text" icon={<Pencil size={15} />} aria-label={`Edit ${unit.name}`} disabled={loading || Boolean(error)} onClick={() => open(unit)}>Edit</PermissionButton>
      <PermissionButton permissionAction="delete" size="small" type="text" danger icon={<Trash2 size={15} />} aria-label={`Delete ${unit.name}`}
        disabled={loading || Boolean(error)} onClick={() => { setDeleteError(''); setUnitToDelete(unit); }}>Delete</PermissionButton>
    </div> },
  ];

  return <section className="module-page" aria-labelledby="units-title">
    <WorkspacePageHeader id="units-title" title="Units of Measure" icon={Ruler} description="Manage the units used for inventory and ingredients.">
      <PermissionButton permissionAction="create" type="primary" icon={<Plus size={16} />} onClick={() => open()}>Add New Unit</PermissionButton>
    </WorkspacePageHeader>
    <section className="workspace-data-panel configuration-table" aria-label="Units register">
      <WorkspaceToolbar className="workspace-data-toolbar">
        <Input aria-label="Search units" className="workspace-search" prefix={<Search size={16} aria-hidden="true" />}
          placeholder="Search by name or abbreviation" allowClear value={search} onChange={event => setSearch(event.target.value)} />
        <Select aria-label="Measurement type filter" className="workspace-toolbar-filter" placeholder="All types"
          options={types} allowClear value={type} onChange={setType} />
        <Button icon={<RefreshCw size={16} />} loading={loading} onClick={load}>Refresh</Button>
        {!loading && !error && <Typography.Text type="secondary" aria-live="polite" className="configuration-table-count">
          {query ? `${visibleUnits.length} of ` : ''}{units.length} {units.length === 1 ? 'unit' : 'units'}
        </Typography.Text>}
      </WorkspaceToolbar>
      {error && <div className="workspace-data-content"><WorkspaceAlert type="error" showIcon title={error} /></div>}
      <Table size="small" tableLayout="fixed" rowKey="id" columns={columns} dataSource={visibleUnits} loading={loading} scroll={{ x: 620 }}
        locale={{ emptyText: error ? 'Units could not be loaded' : (query || type ? 'No units match your filters' : 'No units yet') }}
        pagination={{ pageSize: 10, hideOnSinglePage: true }} />
    </section>
    <PermissionModal permissionAction={editing?.id ? 'edit' : 'create'} title={editing?.id ? 'Edit Unit' : 'Add Unit'} open={Boolean(editing)}
      onCancel={() => setEditing(null)} onOk={() => form.submit()} okText={editing?.id ? 'Save changes' : 'Add unit'} confirmLoading={saving}
      forceRender closable={!saving} keyboard={!saving} mask={{ closable: !saving }} cancelButtonProps={{ disabled: saving }}>
      <Form form={form} name="measure-unit" layout="vertical" onFinish={save} disabled={saving}>
        <Form.Item name="name" label="Unit name" rules={[{ required: true, whitespace: true }]}>
          <Input placeholder="e.g. Kilogram" />
        </Form.Item>
        <Form.Item name="abbreviation" label="Abbreviation" rules={[{ required: true, whitespace: true }]}>
          <Input placeholder="e.g. kg" />
        </Form.Item>
        <Form.Item name="type" label="Measurement type" rules={[{ required: true }]}>
          <Select placeholder="Choose a type" options={types} />
        </Form.Item>
      </Form>
    </PermissionModal>
    <PermissionModal permissionAction="delete" title={unitToDelete && `Delete ${unitToDelete.name}?`} open={Boolean(unitToDelete)}
      onCancel={() => { if (!deleting) setUnitToDelete(null); }} onOk={deleteUnit} okText="Delete" okButtonProps={{ danger: true }}
      confirmLoading={deleting} closable={!deleting} keyboard={!deleting} mask={{ closable: !deleting }} cancelButtonProps={{ disabled: deleting }}>
      <p>This removes the unit from Units of Measure.</p>
      {deleteError && <WorkspaceAlert type="error" showIcon title={deleteError} />}
    </PermissionModal>
  </section>;
}
