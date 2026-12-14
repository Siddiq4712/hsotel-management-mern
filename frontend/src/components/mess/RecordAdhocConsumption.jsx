import { PermissionButton as Button } from '../common/PermissionControls';
import { MessPageHeader } from './MessPageDesign';
import { DatePicker } from '../common/MomentPickers';
import React, { useState, useEffect, useMemo } from 'react';
import { Form, Input, Table, InputNumber, Typography, Select, Tabs } from 'antd';
import { message } from '../common/workspaceFeedback';
import { ClipboardList, Info, Package, Undo2 } from 'lucide-react';
import { messAPI } from '../../services/api';
import { useScopeDraft, useScopeForm } from '../common/WorkspaceScope';
import moment from 'moment';

const { Option } = Select;
const { Text } = Typography;

/* ─── Skeleton ─── */
const AdhocSkeleton = () => (
  <div aria-busy="true" aria-label="Loading materials">
    <div className="adhoc-skeleton-pulse adhoc-skeleton-tabs" />
    <div className="adhoc-grid">
      <div className="adhoc-skeleton-pulse" />
      <div className="adhoc-skeleton-pulse" />
    </div>
  </div>
);

/* ─── Consumption Tab ─── */
const ConsumptionTab = ({ items, categories, onSuccess, refetch }) => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [consumptionQuantities, setConsumptionQuantities] = useState({});
  useScopeForm(form, true, submitting);
  useScopeDraft(Object.values(consumptionQuantities).some(value => Number(value) > 0), submitting);

  const filteredItems = useMemo(() => items.filter(item => {
    const matchesCat = selectedCategory === 'all' || item.category_id === parseInt(selectedCategory);
    const matchesSearch = !searchText ||
      item.name.toLowerCase().includes(searchText.toLowerCase()) ||
      (item.tbl_ItemCategory?.name || '').toLowerCase().includes(searchText.toLowerCase());
    return matchesCat && matchesSearch;
  }), [items, selectedCategory, searchText]);

  const handleQuantityChange = (itemId, value) => {
    setConsumptionQuantities(prev => ({ ...prev, [itemId]: value > 0 ? value : undefined }));
  };

  const onFinish = async (values) => {
    const itemsToConsume = Object.entries(consumptionQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({
        item_id: parseInt(id),
        quantity_consumed: qty,
        unit_id: items.find(i => i.id === parseInt(id))?.unit_id,
      }));

    if (itemsToConsume.length === 0) return message.warning('Enter quantity for at least one item.');

    setSubmitting(true);
    try {
      await messAPI.recordAdhocConsumption({
        ...values,
        consumption_date: values.consumption_date.format('YYYY-MM-DD'),
        items: itemsToConsume,
      });
      message.success('Consumption recorded. Inventory updated.');
      form.resetFields();
      setConsumptionQuantities({});
      refetch();
      onSuccess?.();
    } catch (err) {
      message.error(err.response?.data?.message || 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: 'Material details', key: 'item',
      render: (_, r) => (
        <div className="mess-table-detail">
          <Text strong className="text-slate-700">{r.name}</Text>
          <span>
            {r.tbl_ItemCategory?.name || 'General'}
          </span>
        </div>
      )
    },
    {
      title: 'Current stock', align: 'right',
      render: (_, r) => {
        return (
          <div className="mess-table-detail mess-table-stock">
            <Text strong>
              {parseFloat(r.stock_quantity).toFixed(2)}
            </Text>
            <span className="uppercase">{r.UOM?.abbreviation}</span>
          </div>
        );
      }
    },
    {
      title: 'Qty to Withdraw', width: 138,
      render: (_, r) => (
        <InputNumber
          aria-label={`Quantity to withdraw for ${r.name}`}
          min={0} max={r.stock_quantity} placeholder="0.00"
          className="adhoc-qty-input"
          value={consumptionQuantities[r.id]}
          onChange={(val) => handleQuantityChange(r.id, val)}
          disabled={r.stock_quantity <= 0}
        />
      )
    },
  ];

  const selectedCount = Object.values(consumptionQuantities).filter(Boolean).length;

  return (
    <Form form={form} layout="vertical" onFinish={onFinish} initialValues={{ consumption_date: moment() }}>
      <div className="adhoc-grid">
        <div className="mess-panel adhoc-panel adhoc-details">
          <div className="mess-panel-heading">
            <h2><ClipboardList size={17} aria-hidden="true" /> Transaction details</h2>
          </div>
          <Form.Item name="name" label="Event / purpose" rules={[{ required: true }]}>
            <Input placeholder="e.g., Staff Gathering" className="adhoc-input" />
          </Form.Item>
          <Form.Item name="consumption_date" label="Withdrawal date" rules={[{ required: true }]}>
            <DatePicker className="w-full adhoc-datepicker" format="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item name="description" label="Internal notes">
            <Input.TextArea rows={3} placeholder="Approval IDs or details..." className="adhoc-textarea" />
          </Form.Item>
          <div className="adhoc-info-card">
            <Info size={15} aria-hidden="true" />
            <p>Stock levels update immediately. Admin receives a system alert.</p>
          </div>
          <Button permissionAction="create" type="primary" htmlType="submit" loading={submitting} className="adhoc-submit">
            Post Consumption
          </Button>
        </div>
        <div className="mess-panel adhoc-panel">
          <div className="mess-panel-heading">
            <h2><Package size={17} aria-hidden="true" /> Select materials</h2>
          </div>
          <div className="adhoc-toolbar">
            <Input className="adhoc-search-box" aria-label="Search materials" placeholder="Search items..." value={searchText} onChange={e => setSearchText(e.target.value)} allowClear />
            <Select className="adhoc-filter-select" aria-label="Filter materials by category" value={selectedCategory} onChange={setSelectedCategory}>
              <Option value="all">All Categories</Option>
              {categories.map(c => <Option key={c.id} value={c.id}>{c.name}</Option>)}
            </Select>
          </div>
          <Table dataSource={filteredItems} columns={columns} pagination={{ pageSize: 7, showTotal: (t) => `Total ${t} items` }} className="adhoc-table" scroll={{ x: 460 }} />
          {selectedCount > 0 && <p className="adhoc-summary-footer">Selected materials: {selectedCount}</p>}
        </div>
      </div>
    </Form>
  );
};

/* ─── Return Tab ─── */
const ReturnTab = ({ items, categories, refetch }) => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [returnQuantities, setReturnQuantities] = useState({});
  useScopeForm(form, true, submitting);
  useScopeDraft(Object.values(returnQuantities).some(value => Number(value) > 0), submitting);

  const filteredItems = useMemo(() => items.filter(item => {
    const matchesCat = selectedCategory === 'all' || item.category_id === parseInt(selectedCategory);
    const matchesSearch = !searchText ||
      item.name.toLowerCase().includes(searchText.toLowerCase()) ||
      (item.tbl_ItemCategory?.name || '').toLowerCase().includes(searchText.toLowerCase());
    return matchesCat && matchesSearch;
  }), [items, selectedCategory, searchText]);

  const handleQuantityChange = (itemId, value) => {
    setReturnQuantities(prev => ({ ...prev, [itemId]: value > 0 ? value : undefined }));
  };

  const onFinish = async (values) => {
    const itemsToReturn = Object.entries(returnQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({
        item_id: parseInt(id),
        quantity_returned: qty,
        unit_id: items.find(i => i.id === parseInt(id))?.unit_id,
      }));

    if (itemsToReturn.length === 0) return message.warning('Enter return quantity for at least one item.');

    setSubmitting(true);
    try {
      await messAPI.recordItemReturn({
        items: itemsToReturn,
        return_date: values.return_date.format('YYYY-MM-DD'),
        reason: values.reason,
      });
      message.success('Items returned to stock successfully.');
      form.resetFields();
      setReturnQuantities({});
      refetch();
    } catch (err) {
      message.error(err.response?.data?.message || 'Return failed');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: 'Material details', key: 'item',
      render: (_, r) => (
        <div className="mess-table-detail">
          <Text strong className="text-slate-700">{r.name}</Text>
          <span>
            {r.tbl_ItemCategory?.name || 'General'}
          </span>
        </div>
      )
    },
    {
      title: 'Current stock', align: 'right',
      render: (_, r) => (
        <div className="mess-table-detail mess-table-stock">
          <Text strong>{parseFloat(r.stock_quantity).toFixed(2)}</Text>
          <span className="uppercase">{r.UOM?.abbreviation}</span>
        </div>
      )
    },
    {
      title: 'Qty to Return', width: 138,
      render: (_, r) => (
        <InputNumber
          aria-label={`Quantity to return for ${r.name}`}
          min={0} placeholder="0.00"
          className="adhoc-qty-input"
          value={returnQuantities[r.id]}
          onChange={(val) => handleQuantityChange(r.id, val)}
        />
      )
    },
  ];

  const selectedCount = Object.values(returnQuantities).filter(Boolean).length;

  return (
    <Form form={form} layout="vertical" onFinish={onFinish} initialValues={{ return_date: moment() }} className="adhoc-return">
      <div className="adhoc-grid">
        <div className="mess-panel adhoc-panel adhoc-details">
          <div className="mess-panel-heading">
            <h2><Undo2 size={17} aria-hidden="true" /> Return details</h2>
          </div>
          <Form.Item name="return_date" label="Return date" rules={[{ required: true }]}>
            <DatePicker className="w-full adhoc-datepicker" format="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item name="reason" label="Reason for return" rules={[{ required: true, message: 'Please provide a reason' }]}>
            <Input.TextArea rows={3} placeholder="e.g., Prepared 18kg but 20kg was issued. Returning 2kg unused rice." className="adhoc-textarea" />
          </Form.Item>
          <div className="adhoc-info-card">
            <Info size={15} aria-hidden="true" />
            <p>Returned quantities will be credited back to the most recent batch for that item. Stock levels update immediately.</p>
          </div>
          <Button permissionAction="create"
            type="primary" htmlType="submit" loading={submitting}
            className="adhoc-submit"
            disabled={selectedCount === 0}
          >
            Post Return ({selectedCount} item{selectedCount !== 1 ? 's' : ''})
          </Button>
        </div>
        <div className="mess-panel adhoc-panel">
          <div className="mess-panel-heading">
            <h2><Undo2 size={17} aria-hidden="true" /> Select items to return</h2>
          </div>
          <div className="adhoc-toolbar">
            <Input className="adhoc-search-box" aria-label="Search materials" placeholder="Search items..." value={searchText} onChange={e => setSearchText(e.target.value)} allowClear />
            <Select className="adhoc-filter-select" aria-label="Filter materials by category" value={selectedCategory} onChange={setSelectedCategory}>
              <Option value="all">All Categories</Option>
              {categories.map(c => <Option key={c.id} value={c.id}>{c.name}</Option>)}
            </Select>
          </div>
          <Table dataSource={filteredItems} columns={columns} pagination={{ pageSize: 7, showTotal: (t) => `Total ${t} items` }} className="adhoc-table" scroll={{ x: 460 }} />
          {selectedCount > 0 && <p className="adhoc-summary-footer">Selected materials: {selectedCount}</p>}
        </div>
      </div>
    </Form>
  );
};

/* ─── Main Component ─── */
const RecordAdhocConsumption = ({ onSuccess }) => {
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [activeTab, setActiveTab] = useState('consume');

  useEffect(() => { fetchData(); }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [itemsRes, catsRes] = await Promise.all([
        messAPI.getItems(),
        messAPI.getItemCategories(),
      ]);
      setItems((itemsRes.data.data || []).map(i => ({ ...i, key: i.id })));
      setCategories(catsRes.data.data || []);
    } catch {
      message.error('Failed to fetch inventory data.');
    } finally {
      setTimeout(() => setLoading(false), 800);
    }
  };

  const tabItems = [
    {
      key: 'consume',
      label: 'Record Consumption',
      children: <ConsumptionTab items={items} categories={categories} onSuccess={onSuccess} refetch={fetchData} />,
    },
    {
      key: 'return',
      label: 'Item Return',
      children: <ReturnTab items={items} categories={categories} refetch={fetchData} />,
    },
  ];

  return (
    <section className="mess-design adhoc-shell">
      <MessPageHeader title={activeTab === 'return' ? 'Item Return Entry' : 'Ad-hoc Consumption'}
        description={activeTab === 'return' ? 'Return unused materials to stock.' : 'Record one-off inventory withdrawals.'} />
      {loading ? <AdhocSkeleton /> : (
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
          className="mess-tabs adhoc-tabs"
        />
      )}
    </section>
  );
};

export default RecordAdhocConsumption;
