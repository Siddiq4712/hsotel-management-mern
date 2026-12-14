import React, { useEffect, useRef, useState } from 'react';
import { InputNumber, Select, Space, Table, Typography } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Link } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { messAPI } from '../../services/api';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import Alert from '../common/WorkspaceAlert';
import { MonthStringSelector } from '../common/MonthSelector';
import { PermissionButton as Button, PermissionModal as Modal } from '../common/PermissionControls';
import { useScopeDraft } from '../common/WorkspaceScope';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import { useInventoryWorkspace } from './InventoryWorkspace';
import useConsumptionMonth from './useConsumptionMonth';
import './MonthlyConsumptionEntry.css';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const money = value => Number(value).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
const itemColumns = [
  { title: 'Item', dataIndex: 'name', className: 'monthly-item-name' },
  { title: 'Unit', dataIndex: 'unit', width: 64, align: 'center' },
  { title: 'Quantity', dataIndex: 'quantity', width: 96, align: 'right', className: 'monthly-numeric' },
  { title: 'Cost', dataIndex: 'cost', width: 120, align: 'right', className: 'monthly-numeric', render: money },
];

function MonthlyTotalsTable({ items, total, label }) {
  return <div className="monthly-table-panel">
    <Table className="monthly-table" rowKey="item_id" size="small" tableLayout="fixed" columns={itemColumns}
      dataSource={items} pagination={false} scroll={{ x: 360 }} />
    <div className="monthly-table-footer monthly-totals-footer">
      <Typography.Text strong>{label} {money(total)}</Typography.Text>
    </div>
  </div>;
}

export default function MonthlyConsumptionEntry({ active, revision, onBusyChange, onPosted }) {
  const inventory = useInventoryWorkspace();
  const staff = useStaffWorkspace();
  const { user } = useAuth();
  const [month, setMonth] = useState(() => {
    const [year, monthNumber] = today().split('-').map(Number);
    return new Date(Date.UTC(year, monthNumber - 2, 1)).toISOString().slice(0, 7);
  });
  const [hostel, setHostel] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [catalogError, setCatalogError] = useState('');
  const [lines, setLines] = useState([]);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const nextLine = useRef(0);
  const policy = (inventory?.billing_policies || []).filter(row => row.effective_from <= `${month}-01`)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] || inventory?.billing_policy;
  const shared = policy?.mode === 'shared';
  const assigned = staff?.hostel?.id || (!staff && (user?.hostel_id || user?.hostelId));
  const hosts = (inventory?.hostels || []).filter(row => !policy?.hostel_ids || policy.hostel_ids.map(Number).includes(Number(row.id)));
  const hostelId = shared ? undefined : assigned || hosts.find(row => row.id === hostel)?.id || (hosts.length === 1 ? hosts[0].id : undefined);
  const needsHostel = !shared && !hostelId;
  const status = useConsumptionMonth(month, hostelId, { enabled: active && !needsHostel, monthly: true, revision: `${revision}:${retry}` });
  const reportLink = `/consumption-report?workspace=mess&month=${month}${hostelId ? `&hostel_id=${hostelId}` : ''}`;
  useScopeDraft(lines.some(line => line.item_id || line.quantity), busy);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);

  useEffect(() => {
    if (!active || needsHostel) return;
    let listening = true;
    messAPI.getItemStock(hostelId ? { hostel_id: hostelId } : undefined)
      .then(({ data }) => { if (listening) setCatalog((data.data || []).filter(row => row.Item?.unit_id).map(row => row.Item)); })
      .catch(() => { if (listening) setCatalogError('Unable to load the inventory items.'); });
    return () => { listening = false; };
  }, [active, needsHostel, hostelId, inventory?.id, retry]);

  function changeScope(setValue, value) {
    const apply = () => {
      setValue(value);
      setQuote(null);
      setLines([]);
      setError('');
    };
    if (lines.some(line => line.item_id || line.quantity)) {
      Modal.confirm({ title: 'Change the monthly entry scope?', content: 'Changing the selection will discard the quantities you entered.',
        okText: 'Discard and change', cancelText: 'Keep editing', onOk: apply });
    } else apply();
  }

  const validLines = lines.filter(line => line.item_id && Number(line.quantity) > 0);
  const selectable = status.data && !status.data.blocked_reason && !catalogError;

  function updateLine(key, values) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...values } : line));
  }

  async function review() {
    if (!selectable || busy || !validLines.length || validLines.length !== lines.length) return;
    setError('');
    setBusy(true);
    const payload = { month, ...(hostelId ? { hostel_id: hostelId } : {}),
      items: validLines.map(({ item_id, quantity }) => ({ item_id, quantity })) };
    try {
      const { data } = await messAPI.previewMonthlyConsumption(payload);
      setQuote({ ...data.data, payload });
    } catch (failure) {
      setError(failure.response?.data?.message || failure.message || 'Unable to review the monthly total.');
    } finally { setBusy(false); }
  }

  async function post() {
    if (!quote || busy) return;
    setBusy(true);
    try {
      await messAPI.postMonthlyConsumption({ ...quote.payload, expected_total_cost: quote.total_cost });
      setLines([]);
      message.success('Monthly consumption posted.');
      onPosted();
    } catch (failure) {
      setError(failure.response?.data?.message || failure.message || 'Unable to post monthly consumption.');
      setRetry(value => value + 1);
    } finally {
      setBusy(false);
      setQuote(null);
    }
  }

  const columns = [
    { title: 'Item', render: (_, line) => <Select className="monthly-item-select" aria-label="Item" showSearch optionFilterProp="label" value={line.item_id}
      placeholder="Select an item" disabled={busy}
      options={catalog.map(item => ({ value: item.id, label: item.name, disabled: lines.some(other => other.key !== line.key && other.item_id === item.id) }))}
      onChange={item_id => updateLine(line.key, { item_id })} /> },
    { title: 'Unit', width: 64, align: 'center', render: (_, line) => catalog.find(item => item.id === line.item_id)?.UOM?.abbreviation || '–' },
    { title: 'Quantity used', width: 126, align: 'right', render: (_, line) => <InputNumber className="monthly-quantity" aria-label="Quantity used"
      value={line.quantity} disabled={busy} min={0} max={99999999.99} precision={2} onChange={quantity => updateLine(line.key, { quantity })} /> },
    { title: <span className="monthly-visually-hidden">Remove</span>, width: 54, align: 'center', render: (_, line) => <Button
      aria-label="Remove item" title="Remove item" type="text" icon={<Trash2 size={16} />}
      disabled={busy} onClick={() => setLines(current => current.filter(row => row.key !== line.key))} /> },
  ];

  return <div className="mess-panel">
    <WorkspaceToolbar className="workspace-toolbar-labeled">
      <div><label htmlFor="consumption-month">Billing month</label>
        <MonthStringSelector id="consumption-month" aria-label="Billing month" value={month} max={today().slice(0, 7)}
          disabled={busy || Boolean(quote)} onChange={value => changeScope(setMonth, value)} />
      </div>
      {!shared && !assigned && hosts.length > 1 && <div><label htmlFor="monthly-entry-hostel">Hostel</label>
        <Select id="monthly-entry-hostel" value={hostelId} placeholder="Select hostel" disabled={busy || Boolean(quote)}
          options={hosts.map(row => ({ value: row.id, label: row.name }))} onChange={value => changeScope(setHostel, value)} />
      </div>}
      {status.data?.label && <Typography.Text strong>{status.data.label}</Typography.Text>}
    </WorkspaceToolbar>
    <Space vertical size="middle" style={{ display: 'flex' }}>
      {needsHostel && <Alert persistent type="info" title="Choose a hostel to check this month." />}
      {status.loading && <Alert type="info" title="Checking the selected month…" />}
      {(status.error || catalogError || error) && <Alert type="error" showIcon title={error || status.error || catalogError}
        action={<Button onClick={() => { setCatalogError(''); setError(''); setRetry(value => value + 1); }}>Refresh</Button>} />}
      {status.data?.blocked_reason && <Alert type="info" showIcon title={status.data.blocked_reason}
        action={status.data.method && <Link to={reportLink}>View Consumption Report</Link>} />}
      {status.data?.items && <MonthlyTotalsTable items={status.data.items} total={status.data.total_cost} label="Posted total" />}
      {selectable && <>
        <Typography.Text type="secondary">Enter the total quantity used this month for each item in its stock unit.</Typography.Text>
        <div className="monthly-table-panel">
          <Table className="monthly-table" rowKey="key" size="small" tableLayout="fixed" columns={columns}
            dataSource={lines} pagination={false} scroll={{ x: 368 }} locale={{ emptyText: 'Add the items used this month.' }} />
          <div className="monthly-table-footer">
            <Button permissionAction="create" icon={<Plus size={16} />} disabled={busy} onClick={() => {
              const key = ++nextLine.current;
              setLines(current => [...current, { key }]);
            }}>Add item</Button>
            <Button permissionAction="create" type="primary" loading={busy && !quote}
              disabled={!validLines.length || lines.length !== validLines.length} onClick={review}>Review monthly total</Button>
          </div>
        </div>
      </>}
    </Space>
    <Modal permissionAction="create" open={Boolean(quote)} title="Review monthly consumption" okText="Post and deduct stock"
      confirmLoading={busy} onCancel={() => !busy && setQuote(null)} onOk={post} width={650}>
      {quote && <Space vertical size="middle" style={{ display: 'flex' }}>
        <Typography.Text>{quote.label} · {month}</Typography.Text>
        <MonthlyTotalsTable items={quote.items} total={quote.total_cost} label="Total cost" />
      </Space>}
    </Modal>
  </div>;
}
