import { PermissionButton as AntButton, PermissionPopconfirm as AntPopconfirm } from '../common/PermissionControls';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { message } from '../common/workspaceFeedback';
import { ConfigProvider as AntConfig, Table as AntTable, Modal as AntModal, Form as AntForm, Input as AntInput, Switch as AntSwitch, Tag as AntTag, Space as AntSpace } from 'antd';
import { Store, Plus, Phone, ChevronRight, Info } from 'lucide-react';
import { MessPageHeader } from './MessPageDesign';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import { messAPI } from '../../services/api';
import * as XLSX from 'xlsx';
import { downloadStoreBulkImportTemplate, validateStoreExcelImportHeaders, mapExcelRowToStore } from '../../utils/bulkImportUtils';

const StoreManagement = () => {
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [modalVisible, setModalVisible] = useState(false);
  const [editingStore, setEditingStore] = useState(null);
  const [form] = AntForm.useForm();
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [importingStores, setImportingStores] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    fetchStores();
  }, [showInactive]);

  const fetchStores = async () => {
    setLoading(true);
    try {
      const params = !showInactive ? { is_active: 'true' } : {};
      const response = await messAPI.getStores(params);
      setStores(response.data.data || []);
    } catch (error) {
      message.error('Failed to sync procurement network');
    } finally {
      setLoading(false);
    }
  };

  const filteredStores = useMemo(() => {
    return stores.filter(s => 
      (s.name || '').toLowerCase().includes(searchText.toLowerCase()) ||
      (s.address || '').toLowerCase().includes(searchText.toLowerCase())
    );
  }, [stores, searchText]);

  const handleEdit = (store) => {
    setEditingStore(store);
    form.setFieldsValue({
      name: store.name,
      address: store.address,
      contact_number: store.contact_number,
      is_active: store.is_active
    });
    setModalVisible(true);
  };

  const triggerStoreImport = () => fileInputRef.current?.click();

  const handleStoreImportFile = async (file) => {
    setImportingStores(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) {
        message.error('The Excel file does not contain any sheets.');
        return;
      }

      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
      if (!rows.length) {
        message.error('The Excel file does not contain any rows.');
        return;
      }

      const headers = Object.keys(rows[0]);
      const validation = validateStoreExcelImportHeaders(headers);
      if (!validation.isValid) {
        message.error(`Missing required columns: ${validation.missingColumns.join(', ')}`);
        return;
      }

      const parsedRows = rows.map((row, index) => ({
        rowNumber: index + 2,
        payload: mapExcelRowToStore(row, headers)
      }));

      const invalidRows = parsedRows.filter((row) => !row.payload);
      if (invalidRows.length) {
        message.error(`Invalid or incomplete rows: ${invalidRows.map((row) => row.rowNumber).join(', ')}`);
        return;
      }

      const payload = parsedRows.map((row) => row.payload);
      const response = await messAPI.createBulkStores({ stores: payload });
      const result = response.data.data || {};

      if (result.created > 0) {
        message.success(`${result.created} provider(s) imported successfully.`);
      }

      if (result.errors && result.errors.length > 0) {
        AntModal.info({
          title: 'Import completed with warnings',
          content: (
            <div style={{ maxHeight: 280, overflowY: 'auto' }}>
              {result.errors.map((error) => (
                <div key={error.row} style={{ marginBottom: 8 }}>
                  Row {error.row}: {error.message}
                </div>
              ))}
            </div>
          ),
          width: 560
        });
      }

      if (!result.created && (!result.errors || result.errors.length === 0)) {
        message.info('No providers were imported from the file.');
      }

      fetchStores();
    } catch (error) {
      console.error('Store import failed', error);
      message.error('Failed to import Excel file. Check the file format and try again.');
    } finally {
      setImportingStores(false);
    }
  };

  const handleStoreImportChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await handleStoreImportFile(file);
  };

  const handleSubmit = async (values) => {
    setConfirmLoading(true);
    try {
      if (editingStore) {
        await messAPI.updateStore(editingStore.id, values);
        message.success('Provider profile updated');
      } else {
        await messAPI.createStore(values);
        message.success('New provider added to network');
      }
      setModalVisible(false);
      fetchStores();
    } catch {
      message.error('Operation failed');
    } finally {
      setConfirmLoading(false);
    }
  };

  const columns = [
    {
      title: 'Provider name',
      key: 'name',
      width: '45%',
      render: (_, store) => (
        <div className="mess-table-detail">
          <strong>{store.name}</strong>
          <span>{store.address || 'Location unspecified'}</span>
        </div>
      ),
    },
    { title: 'Contact information', dataIndex: 'contact_number', render: value => value || '—' },
    {
      title: 'Status', dataIndex: 'is_active',
      render: active => <AntTag variant="filled" className={`mess-stock-status ${active ? 'is-neutral' : ''}`}>{active ? 'Active' : 'Inactive'}</AntTag>,
    },
    {
      title: 'Management', key: 'actions', align: 'right',
      render: (_, record) => (
        <AntSpace wrap>
          <AntButton permissionAction="edit" onClick={() => handleEdit(record)}>Edit</AntButton>
          <AntPopconfirm permissionAction="delete" title="Remove store?"
            description="Linked inventory data may be affected."
            onConfirm={() => messAPI.deleteStore(record.id).then(fetchStores)}>
            <AntButton danger>Delete</AntButton>
          </AntPopconfirm>
        </AntSpace>
      ),
    },
  ];

  return (
    <AntConfig theme={{ token: { colorPrimary: '#2563eb' } }}>
      <section className="mess-design mess-page-stack">
        <MessPageHeader title="Store Management"
          description="Maintain stores for purchases. Choose items directly from the item master."
          actions={<>
            <input ref={fileInputRef} type="file" accept=".xlsx,.xls" hidden onChange={handleStoreImportChange} />
            <AntButton permissionAction="create" onClick={triggerStoreImport} loading={importingStores}>Import Excel</AntButton>
            <AntButton onClick={() => downloadStoreBulkImportTemplate()}>Download Template</AntButton>
            <AntButton permissionAction="create" type="primary" icon={<Plus size={15} />}
              onClick={() => { setEditingStore(null); form.resetFields(); setModalVisible(true); }}>Add Store</AntButton>
          </>} />

        <div className="workspace-data-panel inventory-table">
          <WorkspaceToolbar className="workspace-data-toolbar">
            <AntInput className="mess-filter-search" aria-label="Search stores" placeholder="Search by store name or location..."
              value={searchText} onChange={e => setSearchText(e.target.value)} allowClear />
            <div className="workspace-toolbar-actions">
              <label className="inventory-stock-filter mess-toggle-label">
                <AntSwitch aria-label="Show inactive" size="small" checked={showInactive} disabled={loading} onChange={setShowInactive} />
                Show inactive
              </label>
              <AntButton onClick={fetchStores} loading={loading}>Refresh</AntButton>
            </div>
          </WorkspaceToolbar>

          <AntTable columns={columns} dataSource={filteredStores} rowKey="id" loading={loading}
            pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 660 }} />
        </div>
      </section>

      <AntModal
        title={
          <div className="flex items-center gap-3 p-2">
            <div className="p-2 bg-indigo-50 rounded-control text-indigo-600"><Store size={20}/></div>
            <span className="text-lg font-bold">{editingStore ? 'Update Store' : 'Add Store'}</span>
          </div>
        }
        open={modalVisible}
        onCancel={() => setModalVisible(false)}
        footer={null}
        centered
        width={500}
      >
        <AntForm form={form} layout="vertical" onFinish={handleSubmit} className="mt-6" initialValues={{ is_active: true }}>
          <AntForm.Item name="name" label="Legal Store Name" rules={[{ required: true }]}>
            <AntInput prefix={<ChevronRight size={14} className="text-slate-300"/>} placeholder="Enter full name..." />
          </AntForm.Item>
          <AntForm.Item name="address" label="Primary Location / Address">
            <AntInput.TextArea rows={3} placeholder="Full address details..." />
          </AntForm.Item>
          <AntForm.Item name="contact_number" label="Direct Contact Number">
            <AntInput prefix={<Phone size={14} className="text-slate-300 mr-2"/>} placeholder="+91 ..." />
          </AntForm.Item>

          <div className="rounded-control bg-blue-50 p-4 mb-5">
            <div className="flex items-center justify-between w-full">
              <div className="flex gap-3 items-center">
                <Info size={16} className="text-indigo-500" />
                <span className="text-xs font-bold text-indigo-700 uppercase tracking-wide">Enabled for Procurement</span>
              </div>
              <AntForm.Item name="is_active" valuePropName="checked" noStyle><AntSwitch /></AntForm.Item>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <AntButton onClick={() => setModalVisible(false)} className="h-12 px-6 rounded-control font-bold">Discard</AntButton>
            <AntButton type="primary" htmlType="submit" loading={confirmLoading}>
              {editingStore ? 'Save Changes' : 'Add Store'}
            </AntButton>
          </div>
        </AntForm>
      </AntModal>
    </AntConfig>
  );
};

export default StoreManagement;
