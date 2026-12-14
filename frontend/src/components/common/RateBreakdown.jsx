import { Info } from 'lucide-react';
import Panel from '../ui/Panel';
import EmptyState from '../ui/EmptyState';

const whole = new Intl.NumberFormat('en-IN');
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 0 });
const monthNames = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const formatMonth = month => monthNames.format(new Date(month + '-01T00:00:00Z'));
const share = (amount, total) => total ? amount / total : null;
const plural = (count, one) => whole.format(count) + ' ' + (count === 1 ? one : one + 's');

const signedPercent = (current, previous) => {
  if (!previous) return null;
  const change = (current - previous) / previous;
  return Math.abs(change) < 0.005 ? 'about the same' : `${change > 0 ? 'up' : 'down'} ${percent.format(Math.abs(change))}`;
};

// Why the rate moved: compare spending and man-days with last month.
function rateReason(breakdown) {
  const last = breakdown.previous;
  if (!last) return null;
  const spend = signedPercent(breakdown.food, last.food);
  const days = signedPercent(breakdown.manDays, last.manDays);
  if (!spend || !days) return null;
  const direction = breakdown.rate > last.rate ? 'rose' : breakdown.rate < last.rate ? 'fell' : 'held steady';
  return `The rate ${direction} because food spending was ${spend} and man-days were ${days} compared with last month.`;
}

export default function RateBreakdown({ breakdown, month }) {
  if (!breakdown) return <Panel title="How the rate is worked out">
    <EmptyState title="No breakdown for this month."
      reason="Only a final rate was recorded for this month, so its expenses and man-days are not available." />
  </Panel>;
  const maximum = Math.max(...breakdown.expenses.map(row => row.amount), 1);
  const reason = rateReason(breakdown);
  return <Panel title="How the rate is worked out" className="oversight-breakdown">
    <div className="oversight-equation" role="group" aria-label="Daily rate calculation">
      <div><span className="ui-step-label">Food cost</span><strong>{rupees.format(breakdown.food)}</strong></div>
      <span className="oversight-operator" aria-label="divided by">÷</span>
      <div><span className="ui-step-label">Man-days</span><strong>{whole.format(breakdown.manDays)}</strong></div>
      <span className="oversight-operator" aria-label="equals">=</span>
      <div className="oversight-equation-result"><span className="ui-step-label">Daily rate</span><strong>{rupees.format(breakdown.rate)}</strong></div>
    </div>
    {breakdown.inProgress ? <p className="oversight-reason"><Info size={16} aria-hidden="true" />
      This month is still open. Spending recorded so far is divided by the whole month's man-days, so the rate will rise as more expenses are recorded.</p>
      : reason && <p className="oversight-reason"><Info size={16} aria-hidden="true" />{reason}</p>}
    <h3 className="oversight-subtitle">Spending in {formatMonth(month)}</h3>
    <ul className="oversight-bars" aria-label="Mess spending by type">
      {breakdown.expenses.map(row => <li key={row.name}>
        <span className="oversight-bar-label"><span>{row.name}</span>
          <strong>{rupees.format(row.amount)} <small>{percent.format(share(row.amount, breakdown.gross) ?? 0)}</small></strong></span>
        <span className="oversight-bar-track" aria-hidden="true"><span style={{ width: `${row.amount * 100 / maximum}%` }} /></span>
      </li>)}
    </ul>
    <dl className="oversight-ledger" aria-label="From spending to food cost">
      <div><dt>Total spending</dt><dd>{rupees.format(breakdown.gross)}</dd></div>
      {breakdown.deductions.map(row => <div key={row.name} className="oversight-ledger-minus"><dt>Less {row.name.toLowerCase()}</dt>
        <dd>− {rupees.format(row.amount)}</dd></div>)}
      {breakdown.water > 0 && <div className="oversight-ledger-minus"><dt>Less water (billed separately)</dt><dd>− {rupees.format(breakdown.water)}</dd></div>}
      <div className="oversight-ledger-total"><dt>Food cost shared by residents</dt><dd>{rupees.format(breakdown.food)}</dd></div>
    </dl>
    <p className="oversight-context">Man-days count each resident's billable mess days.
      {breakdown.reductionDays > 0 && ` ${plural(breakdown.reductionDays, 'approved reduction day')} were left out.`}</p>
  </Panel>;
}
