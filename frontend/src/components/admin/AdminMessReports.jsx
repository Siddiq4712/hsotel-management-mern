import React, { useEffect, useRef, useState } from 'react';
import { Empty, Input, Select, Tabs, Typography } from 'antd';
import { MonthStringSelector } from '../common/MonthSelector';
import { BarChart2, Coffee, FileText, Receipt } from 'lucide-react';
import moment from 'moment';
import { adminAPI } from '../../services/api';
import { initialBillingDate } from '../../utils/billingDate';
import { PermissionButton as Button } from '../common/PermissionControls';
import ReportPreview from '../common/ReportPreview';
import Alert from '../common/WorkspaceAlert';
import WorkspacePageHeader from '../common/WorkspacePageHeader';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import WorkspaceToolbar from '../common/WorkspaceToolbar';

const monthlyColumns = {
  name: 'Name', messDays: 'M.Days', dailyRate: 'Daily rate', messAmount: 'Mess amount', additionalAmount: 'Additional amount',
  bedCharges: 'Bed charges', guestIncome: 'GUEST INCOME', hinduIndianExpress: 'Hindu & Indian Express', aprilFine: 'April fine',
  total: 'Total', netAmount: 'Net Amount'
};
const deductionLabels = {
  cashToken: 'Cash token', creditToken: 'Sister concern bill', specialOrders: 'Student additional credit token',
  guestIncome: 'Student guest income', legacyUnclassified: 'Recorded legacy deductions'
};
const decimal = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rate = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const expenseEntryColumns = { date: 'Date', category: 'Expense category', scope: 'Hostel / inventory', description: 'Notes', recordedBy: 'Recorded by', amount: 'Amount (₹)' };

function monthlyRows(rows) {
  return rows.map(row => Object.fromEntries(Object.keys(monthlyColumns).map(key => {
    const value = row[key];
    return [key, typeof value === 'number' && !['messDays', 'dailyRate'].includes(key) ? Number(value.toFixed(2)) : value];
  })));
}

function dailyRateRows(report) {
  const foodExpenses = report.foodExpenses ?? report.totalExpenses;
  const waterSeparate = !report.waterIncluded && !report.historicalImport;
  return [
    ...(report.expenses || []).map(expense => ({ section: 'Expense', item: expense.name, value: expense.amount })),
    { section: 'Summary', item: 'Gross expenses', value: report.subTotal },
    ...Object.entries(report.deductions || {}).map(([key, entry]) => ({ section: 'Deduction', item: deductionLabels[key] || key, value: entry?.amount ?? 0 })),
    { section: 'Summary', item: 'Net expenses', value: report.totalExpenses },
    ...(waterSeparate ? [
      { section: 'Deduction', item: 'Water charges (billed separately)', value: report.waterTotal || 0 },
      { section: 'Summary', item: 'Net food expenses', value: foodExpenses },
    ] : []),
    { section: 'Summary', item: 'Mess days', value: report.totalManDays },
    { section: 'Summary', item: 'Daily rate', value: report.dailyRate },
  ];
}

function additionalFoodRows(report) {
  return [...report.veg, ...report.nonVeg, ...report.unclassified].map(row => ({
    name: row.name, roll: row.roll_number, room: row.room_number, meal: row.meal_type,
    category: row.category, item: row.food, quantity: row.quantity
  }));
}

const reportOrder = ['monthly-mess', 'daily-rate', 'mess-expenses', 'additional-food'];
const monthlyReportKeys = ['monthly-mess', 'daily-rate', 'mess-expenses'];

const reports = {
  'monthly-mess': { title: 'Monthly Mess Report', icon: FileText, columns: monthlyColumns, getRows: report => monthlyRows(report.rows) },
  'daily-rate': { title: 'Daily Rate Report', icon: BarChart2, columns: { section: 'Section', item: 'Particulars', value: 'Value' }, getRows: dailyRateRows },
  'mess-expenses': { title: 'Mess Expense Details', icon: Receipt, columns: { category: 'Expense category', amount: 'Amount (₹)' }, getRows: report => report.categories },
  'additional-food': { title: 'Additional Food Report', icon: Coffee,
    columns: { name: 'Name', roll: 'Roll No', room: 'Room No', meal: 'Meal', category: 'Category', item: 'Food item', quantity: 'Quantity' }, getRows: additionalFoodRows }
};

const resolveKind = value => (value && reports[value] ? value : 'monthly-mess');

export default function AdminMessReports({ kind: initialPropKind, initialKind = 'monthly-mess' }) {
  const resolvedInitial = resolveKind(initialPropKind || initialKind);
  const [kind, setKind] = useState(resolvedInitial);
  const { title, columns, getRows } = reports[kind];
  const isAdditionalFood = kind === 'additional-food';
  const [hostels, setHostels] = useState([]);
  const [hostelId, setHostelId] = useState();
  const [hostelsLoading, setHostelsLoading] = useState(true);
  const [hostelsError, setHostelsError] = useState('');
  const [hostelsRetry, setHostelsRetry] = useState(0);
  const [monthPeriod, setMonthPeriod] = useState(() => initialBillingDate().format('YYYY-MM'));
  const [servingDate, setServingDate] = useState(() => moment().utcOffset(330).format('YYYY-MM-DD'));
  const [meal, setMeal] = useState('all');
  const [busyByKind, setBusyByKind] = useState({});
  const [errors, setErrors] = useState({});
  const [results, setResults] = useState({});
  const requestIdsRef = useRef({});

  useEffect(() => {
    setKind(resolvedInitial);
  }, [resolvedInitial]);

  useEffect(() => {
    let active = true;
    setHostelsLoading(true);
    setHostelsError('');
    adminAPI.getHostels({ include_inactive: 'true' }).then(({ data }) => {
      if (active) setHostels(data.data || []);
    }).catch(err => {
      if (active) setHostelsError(err.message);
    }).finally(() => {
      if (active) setHostelsLoading(false);
    });
    return () => { active = false; };
  }, [hostelsRetry]);

  const clearReports = (targetKinds = reportOrder) => {
    targetKinds.forEach(targetKind => {
      requestIdsRef.current[targetKind] = (requestIdsRef.current[targetKind] || 0) + 1;
    });
    setResults(prev => {
      const next = { ...prev };
      targetKinds.forEach(targetKind => delete next[targetKind]);
      return next;
    });
    setErrors(prev => {
      const next = { ...prev };
      targetKinds.forEach(targetKind => delete next[targetKind]);
      return next;
    });
    setBusyByKind(prev => {
      const next = { ...prev };
      targetKinds.forEach(targetKind => delete next[targetKind]);
      return next;
    });
  };

  const period = isAdditionalFood ? servingDate : monthPeriod;
  const result = results[kind] || null;
  const error = errors[kind] || '';
  const busy = Boolean(busyByKind[kind]);

  const generate = async event => {
    event.preventDefault();
    const targetKind = kind;
    const targetPeriod = period;
    const targetHostelId = hostelId;
    if (busyByKind[targetKind] || !targetHostelId || !targetPeriod) return;

    const requestId = (requestIdsRef.current[targetKind] || 0) + 1;
    requestIdsRef.current[targetKind] = requestId;
    setResults(prev => {
      const next = { ...prev };
      delete next[targetKind];
      return next;
    });
    setErrors(prev => ({ ...prev, [targetKind]: '' }));
    setBusyByKind(prev => ({ ...prev, [targetKind]: true }));

    try {
      const targetIsAdditional = targetKind === 'additional-food';
      const [year, month] = targetPeriod.split('-').map(Number);
      const params = targetIsAdditional ? { date: targetPeriod, meal_type: meal } : { month, year };
      const { data: { data: report } } = await adminAPI.getMessReport(targetHostelId, targetKind, params);
      if (requestIdsRef.current[targetKind] !== requestId) return;

      const hostelName = hostels.find(hostel => hostel.id === targetHostelId)?.name;
      const scope = report.scopeLabel || hostelName;
      const rows = reports[targetKind].getRows(report);
      const metadata = [['Hostel scope', scope], [targetIsAdditional ? 'Serving date' : 'Month', targetPeriod]];
      if (report.status) metadata.push(['Source', report.status]);
      if (targetKind === 'daily-rate' && report.billingMode === 'shared') metadata.push(['Billing scope', 'Shared mess']);
      const waterSeparate = targetKind === 'daily-rate' && !report.waterIncluded && !report.historicalImport;
      if (waterSeparate) metadata.push(['Water billing', 'Charged separately']);
      if (targetIsAdditional) metadata.push(['Meal', meal === 'all' ? 'All meals' : meal]);
      const hasOlderBreakdown = targetKind === 'monthly-mess' && rows.some(row => row.guestIncome == null || row.aprilFine == null);
      const note = hasOlderBreakdown
        ? 'Blank cells indicate unavailable detail. Older records may include guest income and fines in Additional amount.'
        : report.note || (waterSeparate ? 'Water charges are excluded from the daily food rate and billed separately.' : undefined);
      if (report.total != null) metadata.push(['Total expenses (₹)', report.total]);
      if (note) metadata.push([hasOlderBreakdown ? 'Billing detail' : 'Report detail', note]);
      const summary = targetKind === 'daily-rate' ? [
        ['Daily rate', `₹${rate.format(report.dailyRate ?? 0)} / day`],
        [waterSeparate ? 'Net food expenses' : 'Net expenses', `₹${decimal.format(report.foodExpenses ?? report.totalExpenses ?? 0)}`],
        ['Billable student days', Number(report.totalManDays || 0).toLocaleString('en-IN')],
        ['Gross expenses', `₹${decimal.format(report.subTotal ?? 0)}`],
        ['Deductions', `₹${decimal.format(report.totalDeductions ?? 0)}`],
      ] : null;
      setResults(prev => ({
        ...prev,
        [targetKind]: { rows, metadata, note, scope, period: targetPeriod, hostelId: targetHostelId, status: report.status, total: report.total, entries: report.entries, summary },
      }));
    } catch (err) {
      if (requestIdsRef.current[targetKind] === requestId) {
        setErrors(prev => ({ ...prev, [targetKind]: err.message || 'Unable to generate the report.' }));
      }
    } finally {
      if (requestIdsRef.current[targetKind] === requestId) {
        setBusyByKind(prev => ({ ...prev, [targetKind]: false }));
      }
    }
  };

  const formatValue = (value, key, row) => {
    if (value == null || value === '') return '—';
    if (kind === 'mess-expenses' && key === 'amount') return decimal.format(value);
    if (kind === 'daily-rate' && key === 'value' && typeof value === 'number') {
      if (row?.item === 'Mess days') return value.toLocaleString('en-IN');
      return (row?.item === 'Daily rate' ? rate : decimal).format(value);
    }
    if (kind !== 'monthly-mess' || typeof value !== 'number' || key === 'messDays') return value;
    return (key === 'dailyRate' ? rate : decimal).format(value);
  };

  const preview = (rows, labels, detail = '') => <ReportPreview
    key={`${kind}-${detail || 'main'}-${result.hostelId}-${result.period}`}
    rows={rows}
    title={`${title}${detail ? ` · ${detail}` : ''} — ${result.scope} — ${result.period}`}
    metadata={result.metadata} label={key => labels[key]} formatValue={formatValue}
    filename={`${title.replaceAll(' ', '_')}${detail ? '_Entries' : ''}_${result.hostelId}_${result.period}.xlsx`} compact />;

  const reportContent = (
    <>
      <form className="workspace-data-toolbar" onSubmit={generate}>
        <WorkspaceToolbar className="workspace-toolbar-labeled">
          <div className="flex flex-col gap-1">
            <label htmlFor="report-hostel">Hostel</label>
            <Select id="report-hostel" placeholder="Select hostel" value={hostelId} className="workspace-toolbar-filter"
              disabled={busy || hostelsLoading} loading={hostelsLoading} onChange={id => { setHostelId(id); clearReports(); }}
              options={hostels.map(hostel => ({ value: hostel.id, label: hostel.name }))} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="report-period">{isAdditionalFood ? 'Serving date' : 'Month'}</label>
            {isAdditionalFood ? <Input id="report-period" type="date" value={servingDate} disabled={busy} required
              onChange={event => { setServingDate(event.target.value); clearReports(['additional-food']); }} />
              : <MonthStringSelector id="report-period" aria-label="Report month" value={monthPeriod} disabled={busy}
                onChange={month => { setMonthPeriod(month); clearReports(monthlyReportKeys); }} />}
          </div>
          {isAdditionalFood && <div className="flex flex-col gap-1">
            <label htmlFor="report-meal">Meal</label>
            <Select id="report-meal" value={meal} className="workspace-toolbar-filter" disabled={busy}
              onChange={value => { setMeal(value); clearReports(['additional-food']); }} options={[
                { value: 'all', label: 'All meals' }, ...['Breakfast', 'Lunch', 'Dinner'].map(value => ({ value, label: value }))
              ]} />
          </div>}
          <Button type="primary" htmlType="submit" permissionAction="generate" loading={busy} disabled={!hostelId || !period}>
            Generate Report
          </Button>
        </WorkspaceToolbar>
      </form>
      {hostelsError && <div className="workspace-data-content pt-0"><Alert type="error" title={hostelsError}
        action={<Button onClick={() => setHostelsRetry(value => value + 1)}>Retry</Button>} /></div>}
      {!hostelsLoading && !hostelsError && !hostels.length && <div className="workspace-data-content pt-0"><Alert type="info" title="No hostels are available." /></div>}
      {error && <div className="workspace-data-content pt-0"><Alert type="error" showIcon title={error} /></div>}
      {result && <section className="workspace-data-content border-t border-slate-200" aria-label="Report results">
        <div className="workspace-toolbar mb-3">
          <Typography.Text strong>{result.scope} · {result.period}</Typography.Text>
          {result.status && <Typography.Text type="secondary">{result.status}</Typography.Text>}
        </div>
        {result.note && <Alert type="info" className="mb-4" title={result.note} showIcon />}
        {result.summary && <WorkspaceTableSummary entries={result.summary} />}
        {result.total != null && <Typography.Paragraph strong>Total expenses · ₹{decimal.format(result.total)}</Typography.Paragraph>}
        {result.entries?.length ? <Tabs items={[
          { key: 'categories', label: 'Category totals', children: preview(result.rows, columns) },
          { key: 'entries', label: 'Recorded entries', children: preview(result.entries, expenseEntryColumns, 'Recorded entries') }
        ]} /> : result.rows.length ? preview(result.rows, columns) : <Empty description="No records found for the selected filters." />}
      </section>}
    </>
  );

  return (
    <section className="module-page" aria-labelledby="admin-report-title">
      <WorkspacePageHeader
        id="admin-report-title"
        title="Mess Reports"
        icon={FileText}
        description="Generate monthly mess, daily rate, expense details, and additional food reports."
      />
      <div className="workspace-data-panel">
        <Tabs
          className="workspace-data-tabs"
          activeKey={kind}
          onChange={setKind}
          destroyOnHidden
          items={reportOrder.map(reportKey => {
            const { title: tabTitle, icon: TabIcon } = reports[reportKey];
            return {
              key: reportKey,
              label: (
                <span className="inline-flex items-center gap-2">
                  <TabIcon size={15} aria-hidden="true" />
                  <span>{tabTitle}</span>
                </span>
              ),
              children: reportKey === kind ? reportContent : null,
            };
          })}
        />
      </div>
    </section>
  );
}
