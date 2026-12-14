import { cornerRadius } from '../../theme/cornerRadius';
import workspaceTheme from '../../theme/workspaceTheme';
import { MessMetric, MessPageHeader } from './MessPageDesign';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import { PermissionButton as Button, PermissionModal as Modal } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import { useScopeDraft } from '../common/WorkspaceScope';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Card, Tag, Select, InputNumber, Typography, Row, Col, Spin } from 'antd';
import { message } from '../common/workspaceFeedback';
import Alert from '../common/WorkspaceAlert';
import { CheckCircle2, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { adminAPI, messAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useInventoryWorkspace } from './InventoryWorkspace';
import useConsumptionMonth from './useConsumptionMonth';
import { Link } from 'react-router-dom';
import moment from 'moment';

const { Option } = Select;
const { Title, Text, Paragraph } = Typography;

const { colorBgContainer, colorBgLayout, colorBorder, colorPrimary, colorText } = workspaceTheme.token;

const newRow = id => ({ id, item_id: null, quantity: '' });

const SinglePageDailyConsumption = ({ showHeader = true, active = true, revision = 0 }) => {
  const { user } = useAuth();
  const inventory = useInventoryWorkspace();
  const staff = useStaffWorkspace();
  const isAdmin = user?.role === 'admin';
  const [hostels, setHostels] = useState([]);
  const [selectedHostel, setSelectedHostel] = useState(staff?.hostel?.id ?? null);
  const [hostelsLoading, setHostelsLoading] = useState(isAdmin);
  const [hostelsError, setHostelsError] = useState('');
  const [loadError, setLoadError] = useState('');
  const stockRequest = useRef(0);
  const [items, setItems] = useState([]);
  const [uoms, setUoms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [consumptionDate, setConsumptionDate] = useState(moment());
  
  const activePolicy = useMemo(() => (inventory?.billing_policies || [])
    .filter(policy => policy.effective_from <= consumptionDate.clone().startOf('month').format('YYYY-MM-DD'))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] || inventory?.billing_policy, [inventory, consumptionDate]);
  const sharedMode = activePolicy?.mode === 'shared';
  const needsHostel = isAdmin && !sharedMode;
  const billingHostels = hostels.filter(hostel => !activePolicy?.hostel_ids || activePolicy.hostel_ids.map(Number).includes(Number(hostel.id)));
  const defaultHostelId = staff?.hostel?.id ?? (billingHostels.length === 1 ? billingHostels[0].id : null);
  const validHostel = billingHostels.some(hostel => hostel.id === selectedHostel);
  const date = consumptionDate.format('YYYY-MM-DD');
  const month = date.slice(0, 7);
  const [statusRevision, setStatusRevision] = useState(0);
  const monthStatus = useConsumptionMonth(month, needsHostel ? selectedHostel : undefined, {
    enabled: active && (!needsHostel || Boolean(selectedHostel)), date, revision: `${revision}:${statusRevision}`,
  });
  const monthlyPosted = monthStatus.data?.method === 'monthly';
  const dayPosted = Boolean(monthStatus.data?.daily_entry_type);

  const [entries, setEntries] = useState(() => [newRow(0)]);
  const nextRow = useRef(0);

  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  useScopeDraft(entries.some(entry => entry.item_id || entry.quantity), submitting);
  const [resultModalData, setResultModalData] = useState(null);

  const fetchHostels = useCallback(async () => {
    if (inventory) {
      setHostels(inventory.hostels);
      setHostelsLoading(false);
      return;
    }
    setHostelsLoading(true);
    setHostelsError('');
    try {
      const response = await adminAPI.getHostels();
      setHostels(response.data.data || []);
    } catch {
      setHostelsError('Unable to load hostels. Please retry.');
    } finally {
      setHostelsLoading(false);
    }
  }, [inventory]);

  useEffect(() => {
    if (isAdmin) fetchHostels();
  }, [isAdmin, fetchHostels]);

  const changeHostel = (hostelId) => {
    stockRequest.current += 1;
    setItems([]);
    setUoms([]);
    setLoading(true);
    setLoadError('');
    setConfirmModalVisible(false);
    setResultModalData(null);
    setEntries([newRow(0)]);
    setSelectedHostel(hostelId);
  };

  const previousMode = useRef(sharedMode);
  useEffect(() => {
    if (previousMode.current !== sharedMode || (needsHostel && !selectedHostel && defaultHostelId)
      || (selectedHostel && selectedHostel !== defaultHostelId && hostels.length && !validHostel)) {
      changeHostel(sharedMode ? null : defaultHostelId);
      previousMode.current = sharedMode;
    }
  }, [sharedMode, needsHostel, selectedHostel, defaultHostelId, hostels.length, validHostel]);

  // Fetch items and stocks
  const fetchData = useCallback(async () => {
    const sequence = ++stockRequest.current;
    if (needsHostel && !selectedHostel) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError('');
    setItems([]);
    try {
      const [itemsRes, uomsRes, stockRes] = await Promise.all([
        messAPI.getItems(),
        messAPI.getUOMs(),
        messAPI.getItemStock(needsHostel ? { hostel_id: selectedHostel } : undefined),
      ]);
      if (sequence !== stockRequest.current) return;

      const itemsList = itemsRes.data?.data || itemsRes.data || [];
      const uomsList = uomsRes.data?.data || uomsRes.data || [];
      const stockList = stockRes.data?.data || stockRes.data || [];

      // Create a map of item stock by item_id
      const stockMap = new Map();
      stockList.forEach(s => {
        stockMap.set(s.item_id, s);
      });

      // Merge stock data into items
      const enrichedItems = itemsList.map(item => {
        const s = stockMap.get(item.id);
        return {
          ...item,
          current_stock: s ? parseFloat(s.current_stock || 0) : 0,
          minimum_stock: s ? parseFloat(s.minimum_stock || 0) : 0,
        };
      });

      setItems(enrichedItems);
      setUoms(uomsList);
    } catch (err) {
      if (sequence !== stockRequest.current) return;
      console.error('Failed to load inventory data:', err);
      setLoadError('Unable to load stock. Refresh stock before entering consumption.');
      message.error('Failed to load raw items stock data.');
    } finally {
      if (sequence === stockRequest.current) setLoading(false);
    }
  }, [needsHostel, selectedHostel]);

  useEffect(() => {
    if (!active) return;
    fetchData();
    return () => { stockRequest.current += 1; };
  }, [active, fetchData, revision]);

  const canEnterStock = !loading && !loadError && !monthlyPosted && !dayPosted && (!needsHostel || Boolean(selectedHostel));
  const canPost = canEnterStock && !monthStatus.loading && !monthStatus.error;
  const selectedHostelName = staff?.hostel?.name || hostels.find(hostel => hostel.id === selectedHostel)?.name;

  // Create an item lookup map
  const itemMap = useMemo(() => {
    const map = new Map();
    items.forEach(i => map.set(i.id, i));
    return map;
  }, [items]);

  // Create a UOM lookup map
  const uomMap = useMemo(() => {
    const map = new Map();
    uoms.forEach(u => map.set(u.id, u));
    return map;
  }, [uoms]);

  const addRow = () => {
    const row = newRow(++nextRow.current);
    setEntries(current => [...current, row]);
  };

  const removeRow = (rowId) => {
    setEntries(current => current.length > 1 ? current.filter(row => row.id !== rowId) : [newRow(0)]);
  };

  const updateRowField = (rowId, field, value) => {
    setEntries(current => current.map(row => row.id === rowId ? { ...row, [field]: value } : row));
  };

  const flattenedSubmissionData = entries.filter(row => row.item_id && Number(row.quantity) > 0).map(row => {
    const item = itemMap.get(row.item_id);
    return {
      item_id: row.item_id,
      item_name: item?.name || 'Unknown Item',
      quantity_consumed: Number(row.quantity),
      unit_id: item?.unit_id,
      unit_name: item?.UOM?.abbreviation || uomMap.get(item?.unit_id)?.abbreviation || 'units',
      current_stock: item?.current_stock || 0,
    };
  });
  const lowStockCount = items.filter(item => item.current_stock <= item.minimum_stock).length;
  const entryCount = flattenedSubmissionData.length;
  const hasIncompleteEntry = entries.some(row => (row.item_id || row.quantity) && !(row.item_id && Number(row.quantity) > 0));

  const stockImpact = flattenedSubmissionData.map(item => ({
    id: item.item_id, name: item.item_name, unit: item.unit_name,
    before: item.current_stock, quantity: item.quantity_consumed,
  }));

  const validateStockBeforeSubmit = () => {
    const shortage = stockImpact.find(item => item.quantity > item.before);
    if (!shortage) return true;
    message.error(`${shortage.name}: Requested ${shortage.quantity} ${shortage.unit}, but only ${shortage.before} ${shortage.unit} is available.`);
    return false;
  };

  // Handle final submission to backend
  const handleFinalSubmit = async () => {
    if (!canPost || submitting || hasIncompleteEntry) return;

    if (flattenedSubmissionData.length === 0) {
      return message.warning(
        'Please select at least one item and enter a quantity.'
      );
    }

    if (!validateStockBeforeSubmit()) return;

    setSubmitting(true);
    try {
      const dateStr = consumptionDate ? consumptionDate.format('YYYY-MM-DD') : moment().format('YYYY-MM-DD');
      
      const response = await messAPI.recordSinglePageDailyConsumption({
        ...(needsHostel ? { hostel_id: selectedHostel } : {}),
        entry_type: 'daily_total',
        consumption_date: dateStr,
        items: flattenedSubmissionData.map(d => ({
          item_id: d.item_id,
          quantity_consumed: d.quantity_consumed,
          unit: d.unit_id,
        }))
      });

      const resData = response.data?.data || {};

      message.success('Daily consumption recorded.');
      
      // Set result data for summary popup
      setResultModalData({
        date: dateStr,
        totalCost: resData.totalCost || 0,
        itemCount: resData.itemCount || flattenedSubmissionData.length,
        lowStockItems: resData.lowStockItems || [],
      });

      setConfirmModalVisible(false);

      // Reset form entries to clean state
      setEntries([newRow(0)]);
      setStatusRevision(value => value + 1);

      // Refetch latest stock levels
      fetchData();
    } catch (err) {
      console.error('Submission error:', err);
      message.error(err.response?.data?.message || err.message || 'Failed to record daily consumption.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mess-design mess-meal-entry">
        {showHeader && <MessPageHeader title="Daily Consumption"
          description={!staff?.headerScope && !sharedMode && selectedHostelName ? selectedHostelName : 'Record each item’s total quantity used on the selected date.'} />}
        <Card className="mess-meal-controls">
          {sharedMode && <Alert persistent className="mess-notice" type="info" showIcon title="Shared inventory entry"
            description={`Enter the total quantity used across ${(inventory?.hostels || []).map(hostel => hostel.name).join(', ')}. Stock is deducted once and the ingredient cost belongs to this inventory's shared billing group.`} />}
          {/* Date Selector & Action */}
          <WorkspaceToolbar className="workspace-toolbar-labeled">
            {needsHostel && !staff?.hostel && <div>
              <label htmlFor="consumption-hostel" style={{ display: 'block', fontWeight: 600 }}>Hostel</label>
              <Select id="consumption-hostel" aria-label="Hostel for daily stock entry"
                placeholder="Select hostel" value={selectedHostel} onChange={changeHostel}
                loading={hostelsLoading} disabled={submitting || hostelsLoading}
                style={{ minWidth: 220 }}
                options={billingHostels.map(hostel => ({ value: hostel.id, label: hostel.name }))} />
            </div>}
            <div className="flex flex-col gap-1">
              <label htmlFor="daily-entry-date">Consumption date</label>
              <DatePicker
                id="daily-entry-date"
                value={consumptionDate}
                onChange={(date) => setConsumptionDate(date || moment())}
                format="YYYY-MM-DD"
                disabledDate={value => value.isAfter(moment(), 'day')}
                allowClear={false}
              />
            </div>

            <div className="workspace-toolbar-actions">
              <Button onClick={fetchData}
                disabled={loading || submitting || (needsHostel && !selectedHostel)}>Refresh Stock</Button>
              <Button permissionAction="create" type="primary"
                disabled={!canPost || submitting || !entryCount || hasIncompleteEntry}
                onClick={() => setConfirmModalVisible(true)}>
                Submit & Reduce Stock ({entryCount} items)
              </Button>
            </div>
          </WorkspaceToolbar>
        </Card>

        {isAdmin && hostelsError && <Alert type="error" showIcon title={hostelsError}
          action={<Button onClick={fetchHostels} loading={hostelsLoading}>Retry hostels</Button>} />}
        {needsHostel && !selectedHostel && !hostelsError && <Alert type="info" showIcon
          title={hostelsLoading ? 'Loading hostels...' : hostels.length ? 'Select a hostel to load its stock and enter daily consumption.' : 'No hostels available. Add a hostel before recording consumption.'} />}
        {loading && <div style={{ padding: 40, textAlign: 'center' }}>
          <Spin size="large" />
          <Paragraph>Loading Mess Raw Material Inventory Stock...</Paragraph>
        </div>}
        {loadError && <Alert type="error" showIcon title={loadError} />}
        {monthlyPosted && <Alert persistent type="info" showIcon title="This month was recorded through Monthly Entry."
          action={<Link to={`/consumption-report?workspace=mess&month=${month}${needsHostel && selectedHostel ? `&hostel_id=${selectedHostel}` : ''}`}>View Consumption Report</Link>} />}
        {!monthlyPosted && dayPosted && <Alert persistent type="info" showIcon title="Consumption is already recorded for this date."
          action={<Link to={`/consumption-report?workspace=mess&month=${month}${needsHostel && selectedHostel ? `&hostel_id=${selectedHostel}` : ''}`}>View Consumption Report</Link>} />}
        {monthStatus.error && <Alert type="error" showIcon title={monthStatus.error} />}
        {canEnterStock && <>
        <div className="mess-grid mess-grid-triple">
          <MessMetric label="Ready to deduct" value={`${entryCount} items`} />
          <MessMetric label="Available inventory" value={`${items.length} materials`} />
          <MessMetric label="Low stock alerts" value={`${lowStockCount} items low`} warning={lowStockCount > 0} />
        </div>

              <section className="mess-panel mess-meal-card">
                <div className="mess-meal-card-heading">
                  <h2>Daily item quantities</h2>
                </div>

                <div className="mess-meal-fields">
                  {entries.map((row, index) => {
                      const selectedItem = itemMap.get(row.item_id);
                      const unitName = selectedItem?.UOM?.abbreviation || uomMap.get(selectedItem?.unit_id)?.abbreviation || 'units';
                      const currentStock = selectedItem?.current_stock || 0;
                      const isLow = selectedItem && currentStock <= selectedItem.minimum_stock;
                      const isInsufficient = selectedItem && parseFloat(row.quantity || 0) > currentStock;

                      return (
                        <div key={row.id} className={`mess-meal-row${isInsufficient ? ' mess-meal-row-warning' : ''}`}>
                          <Row gutter={[8, 8]} align="bottom">
                            {/* Item Selector */}
                            <Col xs={24} sm={13}>
                              <label htmlFor={`daily-item-${row.id}`}>Item {index + 1}</label>
                              <Select
                                id={`daily-item-${row.id}`}
                                aria-label={`Item ${index + 1}`}
                                showSearch
                                placeholder="Search & select raw item..."
                                value={row.item_id}
                                onChange={(val) => updateRowField(row.id, 'item_id', val)}
                                style={{ width: '100%' }}
                                optionLabelProp="label"
                                optionFilterProp="children"
                                filterOption={(input, option) =>
                                  (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                                }
                              >
                                {items.map(item => (
                                  <Option
                                    key={item.id}
                                    value={item.id}
                                    label={item.name}
                                    disabled={entries.some(entry => entry.id !== row.id && entry.item_id === item.id)}
                                  >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                      <span style={{ fontWeight: 600 }}>{item.name}</span>
                                      <Tag style={{ fontSize: 10, margin: 0, borderRadius: cornerRadius.tag }}>
                                        Stock: {item.current_stock} {item.UOM?.abbreviation || 'units'}
                                      </Tag>
                                    </div>
                                  </Option>
                                ))}
                              </Select>
                            </Col>

                            {/* Quantity Input */}
                            <Col xs={16} sm={8}>
                              <label htmlFor={`daily-qty-${row.id}`}>Quantity used ({unitName})</label>
                              <InputNumber
                                id={`daily-qty-${row.id}`}
                                aria-label={`Quantity ${index + 1}`}
                                min={0.01}
                                precision={2}
                                step={0.5}
                                placeholder="Qty"
                                value={row.quantity}
                                onChange={(val) => updateRowField(row.id, 'quantity', val)}
                                style={{ width: '100%', borderRadius: cornerRadius.control }}
                              />
                            </Col>

                            {/* Delete Row Button */}
                            <Col xs={8} sm={3} style={{ textAlign: 'right' }}>
                              <Button
                                type="text"
                                danger
                                icon={<Trash2 size={16} />}
                                onClick={() => removeRow(row.id)}
                                title="Remove row"
                              />
                            </Col>
                          </Row>

                          {/* Live Stock Status Indicator */}
                          {selectedItem && (
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 6, borderTop: `1px dashed ${colorBorder}` }}>
                              <Text type={isInsufficient ? 'danger' : isLow ? 'warning' : 'secondary'} style={{ fontSize: 11, fontWeight: 600 }}>
                                Available Stock: <strong>{currentStock} {unitName}</strong>
                                {isInsufficient && ' (⚠️ Exceeds Available Stock!)'}
                                {!isInsufficient && isLow && ' (⚠️ Low Stock Threshold)'}
                              </Text>

                              <Tag color={isInsufficient ? 'error' : isLow ? 'warning' : 'default'} variant="filled" style={{ borderRadius: cornerRadius.tag, fontSize: 10 }}>
                                {unitName}
                              </Tag>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <Button icon={<Plus size={14} />} onClick={addRow}>
                      Add item
                    </Button>
                </div>
              </section>

        <div className="mess-panel mess-meal-submit">
          <div>
            <h2>Ready to execute daily stock deduction?</h2>
            <p>Submitting deducts the quantities entered and records their weighted-average stock cost.</p>
          </div>
          <Button permissionAction="create" type="primary"
            disabled={!canPost || submitting || !entryCount || hasIncompleteEntry}
            onClick={() => setConfirmModalVisible(true)}
          >
            Review daily total
          </Button>
        </div>

        {/* ─── Confirmation Modal ─── */}
        <Modal permissionAction="create"
          title={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <ShieldAlert color={colorPrimary} size={22} />
              <span style={{ fontWeight: 800, fontSize: 18 }}>Confirm Daily Stock Consumption</span>
            </div>
          }
          open={confirmModalVisible}
          onCancel={() => setConfirmModalVisible(false)}
          onOk={handleFinalSubmit}
          confirmLoading={submitting}
          okText="Confirm & Deduct Stock Now"
          okButtonProps={{ disabled: !canPost }}
          cancelText="Review Entries"
          closable={!submitting}
          mask={{ closable: !submitting }}
          keyboard={!submitting}
          cancelButtonProps={{ disabled: submitting }}
          width={640}
        >
          <Paragraph type="secondary" style={{ fontSize: 13 }}>
            You are submitting the following daily raw material consumption for <strong>{consumptionDate.format('MMMM DD, YYYY')}</strong>:
          </Paragraph>
          {needsHostel && <Paragraph>Hostel: <strong>{selectedHostelName}</strong></Paragraph>}
          {inventory && <Paragraph>Stock inventory: <strong>{inventory.name}</strong></Paragraph>}

          <div style={{ maxHeight: 320, overflowY: 'auto', border: `1px solid ${colorBorder}`, borderRadius: cornerRadius.surface, padding: 12, marginBottom: 16 }}>
            {flattenedSubmissionData.map((d, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: i % 2 === 0 ? colorBgLayout : colorBgContainer, borderRadius: cornerRadius.compact, marginBottom: 4 }}>
                <div>
                  <span style={{ fontWeight: 700, color: colorText }}>{d.item_name}</span>
                </div>
                <span style={{ fontWeight: 800, color: colorPrimary }}>
                  {d.quantity_consumed} {d.unit_name}
                </span>
              </div>
            ))}
          </div>

          <Paragraph strong>Estimated stock after this entry</Paragraph>
          <ul>
            {stockImpact.map(item => <li key={item.id}>
              {item.name} · {item.before} → {Number((item.before - item.quantity).toFixed(4))} {item.unit}
            </li>)}
          </ul>
        </Modal>
        </>}

        {/* ─── Success & Result Summary Modal ─── */}
        <Modal
          title={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CheckCircle2 color={colorPrimary} size={24} />
              <span style={{ fontWeight: 800, fontSize: 18 }}>Consumption Successfully Recorded!</span>
            </div>
          }
          open={!!resultModalData}
          onOk={() => setResultModalData(null)}
          cancelButtonProps={{ style: { display: 'none' } }}
          okText="Done"
          width={560}
        >
          {resultModalData && (
            <div>
              <div style={{ background: colorBgLayout, border: `1px solid ${colorBorder}`, borderRadius: cornerRadius.surface, padding: 16, marginBottom: 20, textAlign: 'center' }}>
                <Text type="secondary" style={{ fontSize: 12, fontWeight: 600 }}>TOTAL CONSUMPTION COST CALCULATED</Text>
                <Title level={2} style={{ margin: '4px 0 0 0', color: colorPrimary, fontWeight: 800 }}>
                  ₹{parseFloat(resultModalData.totalCost || 0).toFixed(2)}
                </Title>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {resultModalData.itemCount} item(s) deducted for {resultModalData.date}
                </Text>
              </div>

              {resultModalData.lowStockItems && resultModalData.lowStockItems.length > 0 && (
                <Alert type="warning" showIcon title="Low Stock Warning for Reordering"
                  description={resultModalData.lowStockItems.map((item, idx) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, padding: '4px 0' }}>
                      <span>• {item.name}</span>
                      <strong>Remaining: {item.current_stock} {item.unit}</strong>
                    </div>
                  ))} />
              )}
            </div>
          )}
        </Modal>

    </section>
  );
};

export default SinglePageDailyConsumption;
