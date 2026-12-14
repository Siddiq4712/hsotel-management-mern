import { PermissionButton as Button, PermissionModal as Modal } from '../common/PermissionControls';
import { exportWorkbook } from '../../utils/reportExport';
import { DatePicker } from '../common/MomentPickers';
import React, { useState, useEffect, useMemo } from 'react';
import { Card, Table, Space, Form, Select, InputNumber, Tabs, Typography, Tag, Input, ConfigProvider, Skeleton } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { message } from '../common/workspaceFeedback';
import { AlertTriangle, Edit3, PackageX, ShoppingBag } from 'lucide-react';
import { messAPI } from '../../services/api';
import moment from 'moment';
import InventoryPageHeader, { inventoryTheme } from './InventoryPageHeader';
import { MessEmpty } from './MessPageDesign';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import { useInventoryWorkspace } from './InventoryWorkspace';
import * as XLSX from 'xlsx';

const { Option } = Select;
const { Text } = Typography;
const { RangePicker } = DatePicker;

const EmptyState = ({ icon: Icon, title, subtitle, actionText, onAction }) => (
  <div className="workspace-data-content">
    <MessEmpty icon={Icon} title={title} description={subtitle}>
      {onAction && <Button onClick={onAction}>{actionText}</Button>}
    </MessEmpty>
  </div>
);

// --- 2. Meaningful Skeleton for Inventory ---
const InventorySkeleton = () => (
  <Card className="border-none shadow-sm rounded-surface p-6 bg-white overflow-hidden">
    <div className="space-y-6">
      <div className="flex justify-between">
        <Skeleton.Input active style={{ width: 250 }} />
        <Skeleton.Button active style={{ width: 120 }} />
      </div>
      {[...Array(5)].map((_, i) => (
        <div key={i} className="flex gap-4 items-center border-b border-slate-50 pb-6">
          <Skeleton.Avatar active shape="square" size="large" />
          <div className="flex-1">
            <Skeleton active title={{ width: '40%' }} paragraph={{ rows: 1, width: '20%' }} />
          </div>
          <Skeleton.Button active style={{ width: 100 }} />
        </div>
      ))}
    </div>
  </Card>
);

const InventoryManagement = () => {
  const selectedInventory = useInventoryWorkspace();
  const [inventory, setInventory] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('1');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [transactions, setTransactions] = useState([]);
  const [transactionLoading, setTransactionLoading] = useState(false);
  const [dateRange, setDateRange] = useState([moment().startOf('month'), moment()]);
  const [selectedStoreId, setSelectedStoreId] = useState(undefined);
  
  const [correctionModalVisible, setCorrectionModalVisible] = useState(false);
  const [correctionRecord, setCorrectionRecord] = useState(null);
  const [correctionForm] = Form.useForm();
  const [confirmLoading, setConfirmLoading] = useState(false);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      const [inv, str] = await Promise.all([
        messAPI.getItemStock(),
        messAPI.getStores()
      ]);
      setInventory(inv.data.data || []);
      setStores(str.data.data || []);
    } finally {
      setTimeout(() => setLoading(false), 1200);
    }
  };

  const fetchTransactions = async () => {
    setTransactionLoading(true);
    try {
      const params = {
        from_date: dateRange[0].format('YYYY-MM-DD'),
        to_date: dateRange[1].format('YYYY-MM-DD')
      };
      const response = await messAPI.getInventoryTransactions(params);
      setTransactions(response.data.data || []);
    } finally {
      setTimeout(() => setTransactionLoading(false), 600);
    }
  };

  useEffect(() => {
    if (activeTab === '2') fetchTransactions();
  }, [activeTab, dateRange]);

  const filteredInventory = useMemo(() => {
    return inventory.filter(item => {
      const matchesStore = !selectedStoreId || item.last_bought_store_id === parseInt(selectedStoreId);
      const matchesStock = !lowStockOnly || parseFloat(item.current_stock) <= parseFloat(item.minimum_stock);
      const matchesSearch = !searchText || (item.Item?.name || '').toLowerCase().includes(searchText.toLowerCase());
      return matchesStore && matchesStock && matchesSearch;
    });
  }, [inventory, selectedStoreId, lowStockOnly, searchText]);

  // --- START PRESERVED XLSX LOGIC ---
  const handleExportLastPurchase = async (storeId = null) => {
    const storeName = storeId ? stores.find(s => s.id === storeId)?.name : 'All Stores';
    message.loading({ content: `Generating report for ${storeName}...`, key: `export_${storeId}` });

    let itemsToExport = inventory.filter(item => item.last_bought_store_name);
    if (storeId) itemsToExport = itemsToExport.filter(item => item.last_bought_store_id === storeId);

    if (itemsToExport.length === 0) {
      message.warning({ content: 'No purchase data found for this selection', key: `export_${storeId}` });
      return;
    }

    const groupedByStore = itemsToExport.reduce((acc, item) => {
      const storeKey = item.last_bought_store_name || 'Unknown';
      if (!acc[storeKey]) acc[storeKey] = [];
      acc[storeKey].push(item);
      return acc;
    }, {});

    const sortedGroups = Object.keys(groupedByStore).sort().reduce((result, key) => {
      result[key] = groupedByStore[key].sort((a, b) => (a.Item?.name || '').localeCompare(b.Item?.name || ''));
      return result;
    }, {});

    const currentMonth = moment().format('MMMM YYYY');
    let excelDataArray = [
      [`NATIONAL ENGINEERING COLLEGE : ${selectedInventory?.name || 'Inventory'} - ${currentMonth}`],
      [`Date : ${moment().format('DD.MM.YYYY')}`],
      [], 
      ['Item Name', 'Supplier Name', 'Approval Qty', 'RPU', 'Cost Rs.'],
    ];

    const merges = [];
    let netTotal = 0;
    let netTotalQty = 0;
    let currentRow = 4;

    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } });
    merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: 4 } });

    for (const [sName, items] of Object.entries(sortedGroups)) {
      let storeTotal = 0;
      let storeTotalQty = 0;
      const startRow = currentRow;

      const storeItemRows = items.map((item) => {
        const qty = parseFloat(item.last_bought_qty || 0);
        const rpu = parseFloat(item.last_bought_unit_price || 0);
        const cost = parseFloat(item.last_bought_overall_cost || 0);
        storeTotal += cost; storeTotalQty += qty;
        return [item.Item?.name || 'N/A', '', qty, rpu.toFixed(2), cost.toFixed(2)];
      });

      excelDataArray.push(...storeItemRows);
      const endRow = startRow + items.length - 1;
      merges.push({ s: { r: startRow, c: 1 }, e: { r: endRow, c: 1 } });

      const middleRow = startRow + Math.floor((endRow - startRow) / 2);
      excelDataArray[middleRow][1] = { v: sName, s: { alignment: { vertical: 'center', horizontal: 'center' }, font: { bold: true } } };

      const weightedRPU = storeTotalQty > 0 ? (storeTotal / storeTotalQty).toFixed(2) : '0.00';
      excelDataArray.push([{ v: 'TOTAL', s: { font: { bold: true } } }, '', storeTotalQty, weightedRPU, { v: storeTotal.toFixed(2), s: { font: { bold: true } } }]);
      netTotal += storeTotal; netTotalQty += storeTotalQty;
      currentRow = currentRow + items.length + 1;
    }

    const netRPU = netTotalQty > 0 ? (netTotal / netTotalQty).toFixed(2) : '0.00';
    excelDataArray.push([{ v: 'NET TOTAL', s: { font: { bold: true } } }, '', netTotalQty, netRPU, { v: netTotal.toFixed(2), s: { font: { bold: true } } }]);
    excelDataArray.push([], [], [], [{ v: 'ASSOCIATE WARDEN', s: { font: { bold: true }, alignment: { horizontal: 'center' } } }, '', { v: 'WARDEN', s: { font: { bold: true }, alignment: { horizontal: 'center' } } }, '', { v: 'DIRECTOR', s: { font: { bold: true }, alignment: { horizontal: 'center' } } }]);

    const worksheet = XLSX.utils.aoa_to_sheet(excelDataArray);
    worksheet['!merges'] = merges;
    worksheet['!cols'] = [{ wch: 40 }, { wch: 25 }, { wch: 15 }, { wch: 15 }, { wch: 20 }];
    
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Last Purchase Report');
    const exported = await exportWorkbook(workbook, `Procurement_Report_${moment().format('YYYY-MM-DD')}.xlsx`);
    if (!exported) { message.destroy(`export_${storeId}`); return; }
    message.success({ content: 'Report generated successfully!', key: `export_${storeId}` });
  };
  // --- END PRESERVED XLSX LOGIC ---

  const handleCorrectionSubmit = async (values) => {
    setConfirmLoading(true);
    try {
      await messAPI.correctLastPurchase({
        item_id: correctionRecord.Item.id,
        new_quantity: values.quantity,
        new_unit_price: values.unit_price
      });
      message.success('Correction applied successfully');
      setCorrectionModalVisible(false);
      fetchInitialData();
    } finally { setConfirmLoading(false); }
  };

  const inventoryColumns = [
    { 
      title: 'Item description',
      width: '49%',
      key: 'name', 
      render: (_, r) => (
        <div className="mess-table-detail">
          <Text strong className="text-slate-700">{r.Item?.name}</Text>
          <span>{r.Item?.tbl_ItemCategory?.name}</span>
        </div>
      )
    },
    { 
      title: 'Current stock',
      width: '16%',
      render: (_, r) => {
        const isLow = parseFloat(r.current_stock) <= parseFloat(r.minimum_stock);
        return (
          <div className="mess-table-detail">
            <Text strong={isLow}>
              {parseFloat(r.current_stock).toFixed(2)} {r.Item?.UOM?.abbreviation}
            </Text>
            {isLow && <span>Low stock</span>}
          </div>
        );
      }
    },
    { 
      title: 'Latest procurement',
      key: 'procurement',
      render: (_, r) => r.last_bought_store_name ? (
        <div className="mess-table-detail">
          <Text strong>{r.last_bought_store_name}</Text>
          <span>
            {parseFloat(r.last_bought_qty).toFixed(2)} units @ ₹{parseFloat(r.last_bought_unit_price).toFixed(2)}
          </span>
        </div>
      ) : <Text type="secondary" className="italic">No purchase history</Text>
    }
  ];

  const exportTransactions = async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(transactions.map(row => ({
      Date: row.transaction_date, Item: row.Item?.name, Type: row.transaction_type, Quantity: row.quantity,
      Unit: row.unit, Rate: row.unit_price, Supplier: row.Store?.name, Reference: row.notes,
    }))), 'Transactions');
    await exportWorkbook(workbook, 'Inventory_Transactions.xlsx');
  };

  const transactionColumns = [
    { title: 'Date', dataIndex: 'transaction_date', render: date => <strong>{moment(date).format('DD MMM YYYY')}</strong> },
    {
      title: 'Movement', dataIndex: 'transaction_type',
      render: type => <Tag variant="filled" className={`mess-stock-status ${type === 'purchase' ? 'is-healthy' : 'is-neutral'}`}>
        {type === 'purchase' ? 'Stock received' : (type || '').replaceAll('_', ' ')}
      </Tag>,
    },
    { title: 'Material', dataIndex: ['Item', 'name'] },
    { title: 'Quantity', render: (_, r) => `${parseFloat(r.quantity).toFixed(2)} ${r.unit}` },
    { title: 'Unit price', render: (_, r) => `₹${parseFloat(r.unit_price || 0).toFixed(2)}` },
    { title: 'Reference / notes', dataIndex: 'notes', render: notes => notes ? <span title={notes}>{notes.split('\n')[0]}</span> : '—' },
    {
      title: 'Action',
      align: 'right',
      render: (_, r) => r.transaction_type === 'purchase' && (
        <Button permissionAction="edit" icon={<Edit3 size={14}/>} onClick={() => { setCorrectionRecord(r); correctionForm.setFieldsValue(r); setCorrectionModalVisible(true); }} className="rounded-control h-8 flex items-center">Correct</Button>
      )
    }
  ];

  return (
    <ConfigProvider theme={inventoryTheme}>
      <div className="module-page">
        
        {/* Header Section */}
        <InventoryPageHeader title="Purchase History" description="Review purchases, correct entries, and export supplier reports.">
             <Button onClick={fetchInitialData}>Refresh</Button>
             <Button permissionAction="export" type="primary" onClick={() => handleExportLastPurchase()}>Generate Report</Button>
        </InventoryPageHeader>

        {/* Tab Navigation */}
        <Tabs 
          activeKey={activeTab} 
          onChange={setActiveTab}
          className="mess-tabs mess-purchase-tabs"
          items={[
            {
              key: '1',
              label: 'Latest Purchases & Reports',
              children: (
                <div className="workspace-data-panel inventory-table">
                  <WorkspaceTableSummary entries={[
                    ['Live inventory', `${inventory.length} items`],
                    ['Low stock', inventory.filter(item => parseFloat(item.current_stock) <= parseFloat(item.minimum_stock)).length],
                  ]} />
                  <div className="inventory-toolbar mess-purchase-filters">
                      <Input className="inventory-search" aria-label="Search item name" placeholder="Search item name..." value={searchText} onChange={e => setSearchText(e.target.value)} allowClear />
                      <Select aria-label="Filter by store" placeholder="Filter by Store" className="mess-store-filter" value={selectedStoreId} onChange={setSelectedStoreId} allowClear>
                        {stores.map(s => <Option key={s.id} value={s.id}>{s.name}</Option>)}
                      </Select>
                      <Button 
                        onClick={() => setLowStockOnly(!lowStockOnly)} 
                        aria-pressed={lowStockOnly}
                      >
                        {lowStockOnly ? 'Low Stock Active' : 'Filter Low Stock'}
                      </Button>
                  </div>

                  {loading ? <InventorySkeleton /> : filteredInventory.length === 0 ? (
                    <EmptyState icon={PackageX} title="No Inventory Data" subtitle="Your stock filters didn't return any results. Try adjusting the store or name search." actionText="Clear All Filters" onAction={() => { setSearchText(''); setSelectedStoreId(''); setLowStockOnly(false); }} />
                  ) : (
                    <Table dataSource={filteredInventory} columns={inventoryColumns} pagination={{ defaultPageSize: 10, showSizeChanger: true }} scroll={{ x: 760 }} rowKey="id" />
                  )}
                </div>
              )
            },
            {
              key: '2',
              label: 'Transactions',
              children: (
                <div className="workspace-data-panel inventory-table">
                  <div className="inventory-toolbar">
                      <Space wrap>
                        <RangePicker value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" allowClear={false} />
                        <Button onClick={fetchTransactions}>Update History</Button>
                      </Space>
                      <Button permissionAction="export" onClick={exportTransactions}>Export transactions</Button>
                  </div>

                  {transactionLoading ? <InventorySkeleton /> : transactions.length === 0 ? (
                    <EmptyState icon={ShoppingBag} title="No Transactions" subtitle="No inventory transactions recorded for this date range." />
                  ) : (
                    <Table dataSource={transactions} columns={transactionColumns} pagination={{ defaultPageSize: 10, showSizeChanger: true }} scroll={{ x: 760 }} rowKey="id" />
                  )}
                </div>
              )
            }
          ]}
        />

        {/* Modal: FIFO Purchase Correction */}
        <Modal permissionAction="edit" 
          title={<div className="flex items-center gap-2 text-blue-600"><Edit3 size={18}/> Purchase Correction</div>}
          open={correctionModalVisible}
          onCancel={() => setCorrectionModalVisible(false)}
          onOk={() => correctionForm.submit()}
          confirmLoading={confirmLoading}
          className="rounded-surface"
          okText="Apply Correction"
        >
          {correctionRecord && (
            <Form form={correctionForm} layout="vertical" onFinish={handleCorrectionSubmit} className="mt-4">
               <div className="bg-blue-50/50 p-4 rounded-surface border border-blue-100 mb-6 flex justify-between">
                  <div>
                    <Text className="text-blue-400 text-[10px] uppercase font-bold block mb-1">Item Info</Text>
                    <Text strong className="text-lg text-blue-900">{correctionRecord.Item?.name}</Text>
                  </div>
                  <div className="text-right">
                    <Text className="text-blue-400 text-[10px] uppercase font-bold block mb-1">Source</Text>
                    <Tag bordered={false} color="blue" className="rounded-full font-bold">{correctionRecord.Store?.name}</Tag>
                  </div>
               </div>

               <div className="grid grid-cols-2 gap-4">
                 <Form.Item name="quantity" label="Corrected Quantity" rules={[{required: true}]}><InputNumber className="w-full h-10 flex items-center" precision={2} /></Form.Item>
                 <Form.Item name="unit_price" label="Corrected Price (₹)" rules={[{required: true}]}><InputNumber className="w-full h-10 flex items-center" precision={2} /></Form.Item>
               </div>

               <Alert 
                  message="FIFO Recalculation Notice" 
                  description="Saving this will recalculate the unit rates for all subsequent batches of this item. Ensure the physical stock matches before proceeding." 
                  type="warning" 
                  showIcon 
                  icon={<AlertTriangle size={20} />}
                  className="rounded-surface border-amber-100 bg-amber-50"
               />
            </Form>
          )}
        </Modal>
      </div>
    </ConfigProvider>
  );
};

export default InventoryManagement;
