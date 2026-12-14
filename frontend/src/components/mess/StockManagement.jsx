import MomentMonthSelector from '../common/MomentMonthSelector';
import { PermissionButton as Button, PermissionModal as Modal } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Table, Select, Space, Typography, Tag, Switch, Form, InputNumber, ConfigProvider, Input, Row, Col } from 'antd';
import { message } from '../common/workspaceFeedback';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import { Edit3, Plus } from 'lucide-react';
import { messAPI } from '../../services/api';
import * as XLSX from 'xlsx';
import { downloadStockBulkImportTemplate, validateStockExcelImportHeaders, mapExcelRowToStock } from '../../utils/bulkImportUtils';
import moment from 'moment';
import InventoryPageHeader, { inventoryTheme } from './InventoryPageHeader';

const { Text } = Typography;
const { Option } = Select;

const formatCurrency = (value) =>
  `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const StockManagement = () => {
  const [stocks, setStocks] = useState([]);
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [uoms, setUOMs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState(undefined);
  const [showLowStock, setShowLowStock] = useState(false);
  const [isAddStockModalVisible, setIsAddStockModalVisible] = useState(false);
  const [isUnitRateModalVisible, setIsUnitRateModalVisible] = useState(false);
  const [isEditModalVisible, setIsEditModalVisible] = useState(false);
  const [editingStock, setEditingStock] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [importingStock, setImportingStock] = useState(false);

  const [addStockForm] = Form.useForm();
  const [unitRateForm] = Form.useForm();
  const [editStockForm] = Form.useForm();
  const stockImportRef = useRef(null);

  const watchedStock = Form.useWatch('current_stock', editStockForm);
  const watchedRate = Form.useWatch('unit_rate', editStockForm);

  const fetchStocks = useCallback(async () => {
    setLoading(true);
    try {
      const response = await messAPI.getItemStock();
      const formatted = (response.data.data || []).map((s) => {
        const currentStock = parseFloat(s.current_stock || 0);
        const minimumStock = parseFloat(s.minimum_stock || 0);
        const price = parseFloat(s.effective_unit_price || 0);
        return {
          ...s,
          key: `${s.item_id}-${s.inventory_id ?? s.hostel_id ?? s.id}`,
          item_name: s.Item?.name || '',
          category: s.Item?.tbl_ItemCategory?.name || 'General',
          category_id: s.Item?.category_id ?? null,
          unit: s.Item?.UOM?.abbreviation || 'unit',
          unit_id: s.Item?.unit_id ?? null,
          current_stock: currentStock,
          minimum_stock: minimumStock,
          price,
          stock_value: currentStock * price,
        };
      });
      setStocks(formatted);
    } catch (e) {
      message.error('Failed to sync inventory');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchMetadata = useCallback(async () => {
    try {
      const [itemsRes, categoriesRes, uomsRes] = await Promise.all([
        messAPI.getItems(),
        messAPI.getItemCategories(),
        messAPI.getUOMs(),
      ]);
      setItems(itemsRes.data.data || []);
      setCategories(categoriesRes.data.data || []);
      setUOMs(uomsRes.data.data || []);
    } catch (e) {
      console.error('Failed to load item metadata', e);
    }
  }, []);

  const triggerStockImport = () => stockImportRef.current?.click();

  const handleStockImportFile = async (file) => {
    setImportingStock(true);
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
      const validation = validateStockExcelImportHeaders(headers);
      if (!validation.isValid) {
        message.error(`Missing required columns: ${validation.missingColumns.join(', ')}`);
        return;
      }

      const itemNameToId = new Map(items.map((item) => [String(item.name || '').trim().toLowerCase(), item.id]));
      const parsed = rows.map((row, index) => {
        const payload = mapExcelRowToStock(row, headers);
        if (!payload) {
          return { rowNumber: index + 2, error: 'Missing required stock fields' };
        }

        const itemId = itemNameToId.get(payload.item_name.trim().toLowerCase());
        if (!itemId) {
          return { rowNumber: index + 2, error: `Item not found: ${payload.item_name}` };
        }

        return {
          rowNumber: index + 2,
          payload: {
            item_id: itemId,
            quantity: payload.quantity,
            unit_price: payload.unit_price,
            purchase_date: payload.purchase_date,
            expiry_date: payload.expiry_date,
          },
        };
      });

      const errors = parsed.filter((row) => row.error);
      const validRows = parsed.filter((row) => !row.error).map((row) => row.payload);

      if (!validRows.length) {
        message.error('No valid stock rows were found in the Excel file.');
        return;
      }

      const response = await messAPI.createBulkStock({ stocks: validRows });
      const result = response.data.data || {};

      if (result.created > 0) {
        message.success(`${result.created} stock record(s) imported successfully.`);
      }

      const combinedErrors = [
        ...errors.map((row) => ({ row: row.rowNumber, message: row.error })),
        ...(result.errors || []),
      ];

      if (combinedErrors.length) {
        Modal.info({
          title: 'Import completed with warnings',
          content: (
            <div style={{ maxHeight: 280, overflowY: 'auto' }}>
              {combinedErrors.map((error) => (
                <div key={error.row} style={{ marginBottom: 8 }}>
                  Row {error.row}: {error.message}
                </div>
              ))}
            </div>
          ),
          width: 560,
        });
      }

      fetchStocks();
    } catch (error) {
      console.error('Stock import failed', error);
      message.error('Failed to import stock Excel file. Please verify the file format.');
    } finally {
      setImportingStock(false);
    }
  };

  const handleStockImportChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await handleStockImportFile(file);
  };

  useEffect(() => {
    fetchStocks();
    fetchMetadata();
  }, [fetchStocks, fetchMetadata]);

  const openEditModal = (record) => {
    setEditingStock(record);
    editStockForm.setFieldsValue({
      name: record.item_name,
      category_id: record.category_id ?? record.Item?.category_id,
      unit_id: record.unit_id ?? record.Item?.unit_id,
      current_stock: Number(parseFloat(record.current_stock || 0).toFixed(2)),
      minimum_stock: Number(parseFloat(record.minimum_stock || 0).toFixed(2)),
      unit_rate: Number(parseFloat(record.price || 0).toFixed(2)),
    });
    setIsEditModalVisible(true);
  };

  const handleEditSave = async (values) => {
    if (!editingStock) return;
    setSavingEdit(true);
    try {
      const initialRate = Number(parseFloat(editingStock.price || 0).toFixed(2));
      const nextRate = Number(parseFloat(values.unit_rate || 0).toFixed(2));
      const rateEdited = Math.abs(nextRate - initialRate) > 1e-4;

      await messAPI.updateStockItemDetails(editingStock.item_id, {
        name: values.name.trim(),
        category_id: values.category_id,
        unit_id: values.unit_id,
        current_stock: values.current_stock,
        minimum_stock: values.minimum_stock,
        unit_rate: values.unit_rate,
        rate_edited: rateEdited,
      });

      message.success('Item details updated');
      setIsEditModalVisible(false);
      setEditingStock(null);
      await Promise.all([fetchStocks(), fetchMetadata()]);
    } catch (error) {
      message.error(error?.response?.data?.message || 'Failed to update item details');
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredData = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return stocks.filter((item) => {
      const matchesSearch = !query
        || item.item_name?.toLowerCase().includes(query)
        || item.category?.toLowerCase().includes(query);
      const matchesCategory = !selectedCategory || item.category_id === selectedCategory;
      const matchesLowStock = showLowStock ? parseFloat(item.current_stock) <= parseFloat(item.minimum_stock) : true;
      return matchesSearch && matchesCategory && matchesLowStock;
    });
  }, [stocks, searchQuery, selectedCategory, showLowStock]);

  const stockSummary = useMemo(() => {
    const lowStockCount = stocks.filter((item) => parseFloat(item.current_stock) <= parseFloat(item.minimum_stock)).length;
    const totalValue = stocks.reduce((sum, item) => sum + Number(item.stock_value || 0), 0);
    return {
      totalItems: stocks.length,
      lowStockCount,
      totalValue,
    };
  }, [stocks]);

  const categoryOptions = useMemo(() => {
    const seen = new Map();
    for (const category of categories) {
      seen.set(category.id, { value: category.id, label: category.name });
    }
    for (const row of stocks) {
      if (row.category_id && !seen.has(row.category_id)) {
        seen.set(row.category_id, { value: row.category_id, label: row.category });
      }
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [categories, stocks]);

  const uomOptions = useMemo(
    () => uoms.map((uom) => ({ value: uom.id, label: `${uom.name} (${uom.abbreviation})` })),
    [uoms]
  );

  const columns = [
    {
      title: 'Material name',
      key: 'item_name',
      width: '23%',
      sorter: (a, b) => (a.item_name || '').localeCompare(b.item_name || ''),
      render: (_, r) => <Text strong className="text-slate-700">{r.item_name}</Text>,
    },
    {
      title: 'Category',
      dataIndex: 'category',
      key: 'category',
      width: '14%',
      sorter: (a, b) => (a.category || '').localeCompare(b.category || ''),
      render: (category) => (
        <Tag variant="filled" className="mess-stock-status is-neutral">
          {category || 'General'}
        </Tag>
      ),
    },
    {
      title: 'Unit',
      dataIndex: 'unit',
      key: 'unit',
      width: '8%',
      align: 'center',
      sorter: (a, b) => (a.unit || '').localeCompare(b.unit || ''),
    },
    {
      title: 'Current stock',
      key: 'current_stock',
      width: '14%',
      align: 'right',
      sorter: (a, b) => Number(a.current_stock || 0) - Number(b.current_stock || 0),
      render: (_, r) => {
        const stock = parseFloat(r.current_stock || 0);
        const minStock = parseFloat(r.minimum_stock || 0);
        return (
          <div className="mess-table-detail" style={{ alignItems: 'flex-end' }}>
            <Text strong style={{ fontVariantNumeric: 'tabular-nums' }}>{stock.toFixed(2)}</Text>
            <span>Min: {minStock.toFixed(2)}</span>
          </div>
        );
      },
    },
    {
      title: 'Weighted unit rate',
      dataIndex: 'price',
      key: 'price',
      width: '13%',
      align: 'right',
      sorter: (a, b) => Number(a.price || 0) - Number(b.price || 0),
      render: (p) => (
        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
          ₹{parseFloat(p || 0).toFixed(2)}
        </span>
      ),
    },
    {
      title: 'Stock value',
      dataIndex: 'stock_value',
      key: 'stock_value',
      width: '12%',
      align: 'right',
      sorter: (a, b) => Number(a.stock_value || 0) - Number(b.stock_value || 0),
      render: (val) => (
        <Text strong style={{ fontVariantNumeric: 'tabular-nums' }}>
          {formatCurrency(val)}
        </Text>
      ),
    },
    {
      title: 'Stock status',
      key: 'status',
      width: '9%',
      align: 'center',
      sorter: (a, b) =>
        Number(parseFloat(a.current_stock) <= parseFloat(a.minimum_stock)) -
        Number(parseFloat(b.current_stock) <= parseFloat(b.minimum_stock)),
      render: (_, r) => {
        const isLow = parseFloat(r.current_stock) <= parseFloat(r.minimum_stock);
        return (
          <Tag variant="filled" className={`mess-stock-status ${isLow ? 'is-low' : 'is-healthy'}`}>
            {isLow ? 'Low Stock' : 'Healthy'}
          </Tag>
        );
      },
    },
    {
      title: 'Actions',
      key: 'actions',
      width: '7%',
      align: 'right',
      render: (_, record) => (
        <Button
          permissionAction="edit"
          size="small"
          icon={<Edit3 size={14} />}
          aria-label={`Edit ${record.item_name}`}
          onClick={() => openEditModal(record)}
        >
          Edit
        </Button>
      ),
    },
  ];

  const previewStockValue = Number(watchedStock || 0) * Number(watchedRate || 0);

  return (
    <ConfigProvider theme={inventoryTheme}>
      <div className="module-page">
        <InventoryPageHeader
          title="Current Stock"
          description="View balances, edit item stock or unit rates, and import inventory quantities."
        >
          <input ref={stockImportRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleStockImportChange} />
          <Button onClick={fetchStocks}>Refresh</Button>
          <Button onClick={() => setIsUnitRateModalVisible(true)}>Reports</Button>
          <Button permissionAction="create" onClick={triggerStockImport} loading={importingStock}>
            {importingStock ? 'Importing...' : 'Import Excel'}
          </Button>
          <Button onClick={() => downloadStockBulkImportTemplate()}>Download Template</Button>
          <Button
            permissionAction="create"
            type="primary"
            icon={<Plus size={15} />}
            onClick={() => {
              addStockForm.resetFields();
              setIsAddStockModalVisible(true);
            }}
          >
            Add New Stock
          </Button>
        </InventoryPageHeader>

        <div className="workspace-data-panel inventory-table">
          <WorkspaceTableSummary
            entries={[
              ['Total items', stockSummary.totalItems],
              ['Low stock', stockSummary.lowStockCount],
              ['Total stock value', formatCurrency(stockSummary.totalValue)],
            ]}
          />

          <WorkspaceToolbar className="inventory-toolbar inventory-stock-toolbar">
            <Input
              aria-label="Search current stock"
              className="inventory-search"
              placeholder="Search by item or category"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              allowClear
            />
            <Select
              aria-label="Filter by category"
              className="inventory-stock-category"
              placeholder="All categories"
              value={selectedCategory}
              onChange={setSelectedCategory}
              options={categoryOptions}
              allowClear
              showSearch
              optionFilterProp="label"
            />
            <Space className="inventory-stock-filter">
              <Switch aria-label="Low stock only" checked={showLowStock} onChange={setShowLowStock} size="small" />
              <Text>Low stock only</Text>
            </Space>
            <Text type="secondary" className="configuration-table-count">
              Showing {filteredData.length} of {stocks.length} items
            </Text>
          </WorkspaceToolbar>

          <Table
            rowKey="key"
            dataSource={filteredData}
            columns={columns}
            loading={loading}
            pagination={{
              defaultPageSize: 10,
              showSizeChanger: true,
              showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} items`,
            }}
            scroll={{ x: 960 }}
            locale={{ emptyText: 'No stock items match your current filters.' }}
          />
        </div>

        {/* Modal: Edit Item Details */}
        <Modal
          permissionAction="edit"
          title={
            <div className="flex items-center gap-2">
              <Edit3 size={17} />
              <span>Edit Item Details</span>
            </div>
          }
          open={isEditModalVisible}
          onOk={() => editStockForm.submit()}
          onCancel={() => {
            setIsEditModalVisible(false);
            setEditingStock(null);
          }}
          confirmLoading={savingEdit}
          width={520}
          centered
          okText="Save Changes"
        >
          <Form form={editStockForm} layout="vertical" className="mt-4" onFinish={handleEditSave}>
            <Form.Item
              name="name"
              label="Item Name"
              rules={[
                { required: true, message: 'Item name is required' },
                { whitespace: true, message: 'Item name cannot be blank' },
              ]}
            >
              <Input placeholder="Enter item name" />
            </Form.Item>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="category_id" label="Category" rules={[{ required: true, message: 'Category is required' }]}>
                  <Select placeholder="Select category" showSearch optionFilterProp="label" options={categoryOptions} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="unit_id" label="Unit" rules={[{ required: true, message: 'Unit is required' }]}>
                  <Select placeholder="Select unit" showSearch optionFilterProp="label" options={uomOptions} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="current_stock" label="Current Stock" rules={[{ required: true, message: 'Required' }]}>
                  <InputNumber className="w-full" min={0} precision={2} placeholder="0.00" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="minimum_stock" label="Minimum Stock" rules={[{ required: true, message: 'Required' }]}>
                  <InputNumber className="w-full" min={0} precision={2} placeholder="0.00" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="unit_rate" label="Unit Rate (₹)" rules={[{ required: true, message: 'Required' }]}>
                  <InputNumber className="w-full" min={0} precision={2} placeholder="0.00" />
                </Form.Item>
              </Col>
            </Row>
            <div className="p-3 bg-slate-50 rounded-surface border border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span>Estimated stock value</span>
              <Text strong>{formatCurrency(previewStockValue)}</Text>
            </div>
            {Number(watchedStock || 0) === 0 && (
              <Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
                Weighted unit rate updates active stock when current stock is greater than 0.
              </Text>
            )}
          </Form>
        </Modal>

        {/* Modal: Add Stock */}
        <Modal
          permissionAction="create"
          title={<div className="flex items-center gap-2"><Plus size={18} /> Record Stock Purchase</div>}
          open={isAddStockModalVisible}
          onOk={() => addStockForm.submit()}
          onCancel={() => setIsAddStockModalVisible(false)}
          width={450}
          centered
          okText="Confirm Entry"
        >
          <Form
            form={addStockForm}
            layout="vertical"
            className="mt-4"
            onFinish={async (v) => {
              try {
                await messAPI.updateItemStock({ ...v, purchase_date: v.purchase_date.format('YYYY-MM-DD') });
                message.success('Stock added to warehouse');
                setIsAddStockModalVisible(false);
                addStockForm.resetFields();
                fetchStocks();
              } catch (error) {
                message.error(error?.response?.data?.message || 'Failed to add stock');
              }
            }}
          >
            <Form.Item name="item_id" label="Raw Material" rules={[{ required: true }]}>
              <Select placeholder="Choose item" showSearch optionFilterProp="children" className="w-full">
                {items.map((i) => (
                  <Option key={i.id} value={i.id}>
                    {i.name} ({i.UOM?.abbreviation})
                  </Option>
                ))}
              </Select>
            </Form.Item>
            <div className="grid grid-cols-2 gap-4">
              <Form.Item name="quantity" label="Quantity Received" rules={[{ required: true }]}>
                <InputNumber className="w-full" min={0.01} precision={2} placeholder="0.00" />
              </Form.Item>
              <Form.Item name="unit_price" label="Cost Per Unit (₹)" rules={[{ required: true }]}>
                <InputNumber className="w-full" min={0} precision={2} placeholder="0.00" />
              </Form.Item>
            </div>
            <Form.Item name="purchase_date" label="Purchase Date" initialValue={moment()}>
              <DatePicker className="w-full" />
            </Form.Item>
          </Form>
        </Modal>

        {/* Modal: Monthly Report */}
        <Modal
          permissionAction="export"
          title="Export Stock Report"
          open={isUnitRateModalVisible}
          onCancel={() => setIsUnitRateModalVisible(false)}
          onOk={() => unitRateForm.submit()}
          okText="Download Excel"
        >
          <Form
            form={unitRateForm}
            layout="vertical"
            onFinish={async (v) => {
              try {
                const res = await messAPI.exportUnitRateCalculation({ month: v.date.month() + 1, year: v.date.year() });
                const url = window.URL.createObjectURL(new Blob([res.data]));
                const link = document.createElement('a');
                link.href = url;
                link.setAttribute('download', 'Stock_Report.xlsx');
                link.click();
                window.URL.revokeObjectURL(url);
                setIsUnitRateModalVisible(false);
              } catch (error) {
                if (error.code !== 'ERR_CANCELED') message.error('Unable to export the stock report.');
              }
            }}
            className="mt-4"
          >
            <Form.Item name="date" label="Reporting Month" initialValue={moment()} rules={[{ required: true }]}>
              <MomentMonthSelector className="w-full h-11" />
            </Form.Item>
            <div className="p-4 bg-indigo-50 rounded-surface text-indigo-700 text-xs">
              This will generate an Excel report including purchase batches, current inventory levels, and FIFO valuation.
            </div>
          </Form>
        </Modal>
      </div>
    </ConfigProvider>
  );
};

export default StockManagement;
