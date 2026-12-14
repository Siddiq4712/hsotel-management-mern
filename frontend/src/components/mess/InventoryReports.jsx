import MonthSelector from '../common/MonthSelector';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import React, { useEffect, useRef, useState } from 'react';
import { Button, Select, Typography } from 'antd';
import Alert from '../common/WorkspaceAlert';
import dayjs from 'dayjs';
import { inventoryAPI } from '../../services/api';
import { useInventoryWorkspace } from './InventoryWorkspace';
import ReportPreview from '../common/ReportPreview';
import { reportText } from '../../utils/reportView';
import { MessPageHeader } from './MessPageDesign';
import './InventoryReports.css';

const kinds = [{ value: 'consumption', label: 'Ingredient consumption' }, { value: 'expenses', label: 'Additional expenses' },
  { value: 'rate', label: 'Daily rate calculation' }, { value: 'billing', label: 'Student mess bills' },
  { value: 'stock', label: 'Current inventory stock' }, { value: 'purchases', label: 'Inventory purchases' }];
const label = key => ({ Meal: 'Entry', TransactionID: 'Stock transaction ID', totalManDays: 'Billable student days', dailyRate: 'Daily rate (₹)', foodExpenses: 'Net food expenses (₹)', grossExpenses: 'Gross expenses (₹)',
  deductions: 'Deductions (₹)', finalized: 'Finalized', waterIsSeparate: 'Water charged separately', billingMode: 'Billing mode' }[key] || key.replace(/([a-z])([A-Z])/g, '$1 $2'));
const displayValue = value => typeof value === 'boolean' ? value ? 'Yes' : 'No' : value === 'shared' ? 'Shared inventory' : value === 'hostel' ? 'Hostel-wise attribution' : value;
const money = value => value == null ? 'Unavailable' : Number(value).toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const titles = { consumption: 'Consumption Report', expenses: 'Additional Expenses', rate: 'Daily Rate Calculation', billing: 'Student Mess Bills', stock: 'Inventory Stock', purchases: 'Purchase Report' };
const detailTitles = { consumption: 'Consumption details', expenses: 'Expense details', rate: 'Expense breakdown', billing: 'Student bills', stock: 'Stock details', purchases: 'Purchase details' };
const monetaryFields = new Set(['Amount', 'Cost', 'Rate', 'Value', 'WeightedRate', 'StockValue', 'DailyRate', 'MessAmount', 'Water', 'Additional', 'Bed', 'Newspaper', 'Total']);
export default function InventoryReports({ initialKind = 'consumption' }) {
  const inventory = useInventoryWorkspace();
  const staff = useStaffWorkspace();
  const [linkedReport] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const period = params.get('month');
    if (initialKind !== 'consumption' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period || '')) return null;
    return { month: dayjs(`${period}-01`), hostel: Number(params.get('hostel_id')),
      kind: params.get('kind') === 'purchases' ? 'purchases' : 'consumption', reference: params.get('reference') || '' };
  });
  const [month, setMonth] = useState(() => linkedReport?.month || dayjs());
  const [kind, setKind] = useState(linkedReport?.kind || initialKind);
  const [policy, setPolicy] = useState(null);
  const [hostel, setHostel] = useState();
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [policyRevision, setPolicyRevision] = useState(0);
  const [policyLoading, setPolicyLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const request = useRef(0);
  useEffect(() => { setKind(linkedReport?.kind || initialKind); setReport(null); }, [initialKind, linkedReport]);
  useEffect(() => {
    let active = true;
    setPolicy(null); setReport(null); setHostel(undefined); setError('');
    setPolicyLoading(Boolean(inventory));
    if (inventory) inventoryAPI.policy(inventory.id, month.startOf('month').format('YYYY-MM-DD')).then(response => {
      if (active) {
        const data = response.data.data;
        setPolicy({ ...data, period: month.format('YYYY-MM'), inventoryId: inventory.id });
        setHostel(staff?.hostel?.id ?? data.hostels.find(row => row.id === linkedReport?.hostel)?.id ?? data.hostels[0]?.id);
      }
    }).catch(failure => active && setError(failure.response?.data?.message || failure.message || 'Unable to load reporting scope.'))
      .finally(() => { if (active) setPolicyLoading(false); });
    return () => { active = false; };
  }, [inventory?.id, month, staff?.hostel?.id, policyRevision, linkedReport?.hostel]);
  const physical = ['stock', 'purchases'].includes(kind);
  const dailyRate = kind === 'rate';
  const shared = policy?.mode === 'shared' || physical;
  useEffect(() => {
    const sequence = ++request.current;
    if (!policy || policy.period !== month.format('YYYY-MM') || policy.inventoryId !== inventory?.id || !shared && !hostel) { setReport(null); setBusy(false); return; }
    setBusy(true); setError('');
    inventoryAPI.report(inventory.id, { kind, month: month.month() + 1, year: month.year(), format: 'preview', ...(!shared ? { hostel_id: hostel } : {}) })
      .then(response => { if (sequence === request.current) setReport(response.data.data); })
      .catch(failure => { if (sequence === request.current) { setReport(null); setError(failure.response?.data?.message || failure.message || 'Unable to load this report.'); } })
      .finally(() => { if (sequence === request.current) setBusy(false); });
    return () => { request.current += 1; };
  }, [inventory?.id, policy, shared, hostel, kind, month, refresh]);
  const reportMetadata = report ? [['Scope', report.scope.name], ['Level', report.scope.level], ['Billing mode', displayValue(report.scope.billing_mode)],
    ['Period', `${report.scope.month}/${report.scope.year}`], ['Hostels', report.scope.hostels.map(row => row.name).join(', ')],
    ...(report.scope.stockAsOf ? [['Stock basis', report.scope.stockAsOf]] : []),
    ...Object.entries(report.summary).map(([key, value]) => [`Scope summary: ${label(key)}`, displayValue(value)])] : [];
  const reportContext = report && [
    report.scope.level === 'inventory' ? 'Inventory-wide' : 'Hostel-wise',
    !(report.scope.level === 'inventory' && report.scope.name === inventory?.name) && report.scope.name,
    kind === 'stock' ? 'Current stock' : dayjs(`${report.scope.year}-${String(report.scope.month).padStart(2, '0')}-01`).format('MMMM YYYY'),
  ].filter(Boolean).join(' · ');
  const total = key => (report?.rows || []).reduce((sum, row) => sum + Number(row[key] || 0), 0);
  const unique = key => new Set((report?.rows || []).map(row => row[key]).filter(value => value != null && value !== '')).size;
  const metrics = report ? ({
    consumption: [['Total cost', money(total('Cost')), 'selected period'], ['Entries', report.rows.length, 'consumption records'], ['Items', unique('Item'), 'different ingredients']],
    expenses: [['Total expenses', money(total('Amount')), 'selected period'], ['Entries', report.rows.length, 'expense records'], ['Categories', unique('Category'), 'expense categories']],
    billing: [[report.summary.finalized ? 'Total billed' : 'Total payable', money(total('Total')), 'selected period'], ['Students', report.rows.length, 'student bills'], ['Student days', total('MessDays'), 'total billable days']],
    stock: [['Stock value', money(total('StockValue')), 'current inventory'], ['Items', report.rows.length, 'stock items'], ['Low stock', report.rows.filter(row => Number(row.Quantity) <= Number(row.Minimum)).length, 'at or below minimum']],
    purchases: [['Purchase value', money(total('Value')), 'selected period'], ['Entries', report.rows.length, 'purchase records'], ['Suppliers', unique('Supplier'), 'different suppliers']],
    rate: [['Daily rate', money(report.summary.dailyRate), 'per student / day'], ['Net food expenses', money(report.summary.foodExpenses), 'after deductions'], ['Student days', Number(report.summary.totalManDays || 0), 'total billable days']],
  }[kind] || []) : [];
  const controls = <>
      <div><label htmlFor="report-month">Billing month</label><br /><MonthSelector id="report-month" aria-label="Billing month" value={month} disabled={busy} onChange={value => { setMonth(value); setReport(null); }} /></div>
      {initialKind !== 'rate' && <div><label htmlFor="report-kind">Report</label><br /><Select id="report-kind" style={{ minWidth: 240 }} value={kind} options={kinds} disabled={busy} onChange={value => { setKind(value); setReport(null); }} /></div>}
      {!shared && !staff?.hostel && <div><label htmlFor="report-hostel">Hostel</label><br /><Select id="report-hostel" placeholder="Choose hostel" style={{ minWidth: 220 }} value={hostel} disabled={busy || !policy}
        options={(policy?.hostels || []).map(row => ({ value: row.id, label: row.name }))} onChange={value => { setHostel(value); setReport(null); }} /></div>}
      <Button type="primary" loading={busy} disabled={!policy || !shared && !hostel} onClick={() => setRefresh(value => value + 1)}>Refresh preview</Button>
  </>;
  return <section className={`module-page report-page mess-design mess-report${dailyRate ? ' mess-daily-rate' : ''}`}>
    <MessPageHeader title={titles[kind]} />
    <section className="workspace-data-panel" aria-label={detailTitles[kind]}>
      <div className="workspace-data-toolbar scope-report-controls mess-report-filter">{controls}</div>
      {error && <div className="workspace-data-content"><Alert type="error" showIcon title={error}
        action={<Button onClick={() => policy ? setRefresh(value => value + 1) : setPolicyRevision(value => value + 1)}>Retry</Button>} /></div>}
      {(busy || policyLoading) && <div className="workspace-data-content"><Alert persistent type="info" title={policyLoading ? 'Loading report scope…' : 'Loading report preview…'} /></div>}
      {report && <>
        <div className="report-overview">
          <div className="report-context"><Typography.Text>{reportContext}</Typography.Text>
            {['rate', 'billing'].includes(kind) && <span className={`report-status${report.summary.finalized ? ' is-finalized' : ''}`}>{report.summary.workbookStatement ? 'Workbook preview' : report.summary.finalized ? 'Finalized' : kind === 'billing' && report.summary.issuedCount
              ? `${report.summary.issuedCount} of ${report.rows.length} bills issued` : 'Provisional'}</span>}</div>
          <WorkspaceTableSummary entries={metrics.map(([name, value, description]) =>
            [name, typeof value === 'number' ? value.toLocaleString('en-IN') : value, dailyRate ? description : undefined])} />
          {dailyRate && <div className="mess-rate-costs">
            <dl>
              <div><dt>Gross expenses</dt><dd>{money(report.summary.grossExpenses)}</dd></div>
              <div><dt>Deductions</dt><dd>{money(report.summary.deductions)}</dd></div>
              {report.summary.waterIsSeparate && Number(report.summary.waterTotal) > 0 && (
                <div><dt>Water charges (separate)</dt><dd>{money(report.summary.waterTotal)}</dd></div>
              )}
            </dl>
            {report.summary.waterIsSeparate && <small>Water is billed separately.</small>}
          </div>}
        </div>
        <div className="workspace-data-content mess-report-detail">
        <div className="mess-panel-heading"><h2>{detailTitles[kind]}</h2></div>
        {report.scope.stockAsOf && <Typography.Paragraph type="secondary">{report.scope.stockAsOf}</Typography.Paragraph>}
        {report.summary.consumptionBasis && <Typography.Paragraph type="secondary">{report.summary.consumptionBasis}</Typography.Paragraph>}
        <ReportPreview key={`${inventory.id}-${report.kind}-${report.scope.month}-${report.scope.year}-${report.scope.name}`} rows={report.rows} title={`${report.scope.name} — ${kinds.find(row => row.value === report.kind)?.label}`}
          metadata={reportMetadata} label={label} filename={`${report.kind}_${report.scope.level}_${report.scope.year}-${String(report.scope.month).padStart(2, '0')}.xlsx`} disabled={busy || Boolean(error)}
          initialSearch={kind === 'purchases' && linkedReport?.month.format('YYYY-MM') === month.format('YYYY-MM') ? linkedReport.reference : ''}
          compact searchPlaceholder="Search report" formatValue={(value, key) => monetaryFields.has(key) ? money(value) : reportText(value)} />
      </div></>}
    </section>
  </section>;
}
