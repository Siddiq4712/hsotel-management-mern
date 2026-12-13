import { useEffect, useState } from 'react';
import { Button, ConfigProvider, Drawer } from 'antd';
import { Clock3, ClockAlert, MapPin, MessageSquare } from 'lucide-react';
import workspaceTheme from '../../theme/workspaceTheme';
import { tokens } from '../../theme/tokens';
import DataTable from './DataTable';
import DecisionBar from './DecisionBar';
import DecisionList from './DecisionList';
import EmptyState from './EmptyState';
import FactList from './FactList';
import Metric, { Trend } from './Metric';
import PageHeader from './PageHeader';
import Panel from './Panel';
import PersonHeader from './PersonHeader';
import StatusBadge from './StatusBadge';
import Stepper from './Stepper';
import Timeline from './Timeline';
import './uiKitPage.css';

const student = { id: 1, name: 'Arjun Krishnan', roll: 'SAMPLE-101', room: 'S-101' };
const toneExamples = [
  ['neutral', 'Pending'], ['info', 'Outside'], ['success', 'Returned'], ['warning', 'Review needed'],
  ['high', 'High priority'], ['danger', 'Overdue'],
];
const steps = [
  { label: 'Out', at: '2026-12-13T16:00:00+05:30', state: 'done' },
  { label: 'Due back', at: '2026-12-13T19:00:00+05:30', state: 'late' },
  { label: 'In', fallback: 'Not back yet', state: 'open' },
];
const facts = [
  { label: 'Purpose', value: <><MessageSquare size={16} aria-hidden="true" />Family visit</> },
  { label: 'Destination', value: <><MapPin size={16} aria-hidden="true" />Salem</> },
];
const decisions = [
  { actor: { role: 'Parent', name: 'Lakshmi' }, decision: 'approved', at: '2026-12-13T09:19:00+05:30' },
  { actor: { role: 'Warden', name: 'Meena' }, decision: 'approved', at: '2026-12-13T09:32:00+05:30' },
];
const columns = [{ key: 'student', label: 'Student' }, { key: 'days', label: 'Days present', numeric: true }];
const rows = [{ id: 1, student: 'Arjun Krishnan', days: 24 }, { id: 2, student: 'Manoj Pandian', days: 26 }];
const enrolSteps = ['Student', 'Academic', 'Room', 'Fees', 'Review'].map(label => ({ key: label.toLowerCase(), label }));
const allowed = { approve: true, reject: true };

function TokenSheet() {
  return <Panel title="Design tokens">
    <h3 className="t-label">Colours</h3>
    <ul className="kit-swatches" aria-label="Colour tokens">
      {Object.entries(tokens.color).map(([name, value]) => <li key={name}>
        <span className={`kit-swatch kit-swatch-${name}`} aria-hidden="true" />
        <span>{name} <code>{value}</code></span>
      </li>)}
    </ul>
    <FactList items={[
      { label: 'Spacing', value: tokens.space.join(' · ') + ' px' },
      { label: 'Type sizes', value: Object.values(tokens.text).join(' · ') + ' px' },
      { label: 'Corners', value: Object.entries(tokens.radius).map(([key, value]) => key === 'pill' ? 'Pill' : `${key} ${value}px`).join(' · ') },
      { label: 'Breakpoints', value: Object.values(tokens.breakpoint).join(' · ') + ' px' },
      { label: 'Motion', value: `${tokens.motion.fast} fast · ${tokens.motion.base} standard` },
    ]} />
  </Panel>;
}

function RequestExample() {
  return <div className="kit-request">
    <PersonHeader person={student} badge={<StatusBadge tone="danger">
      <ClockAlert size={15} aria-hidden="true" />Return overdue
    </StatusBadge>} />
    <section className="kit-request-section">
      <h3 className="t-section">Gate pass times</h3>
      <Timeline label="Gate pass times" steps={steps} />
    </section>
    <section className="kit-request-section">
      <FactList items={facts} />
    </section>
    <section className="kit-request-section">
      <h3 className="t-section">Decision history</h3>
      <DecisionList items={decisions} label="Decision history" />
    </section>
  </div>;
}

export default function UiKitPage() {
  const [updatedAt, setUpdatedAt] = useState(() => Date.now() - 12 * 60000);
  const [refreshing, setRefreshing] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [step, setStep] = useState(1);
  const [decision, setDecision] = useState('');
  const [sort, setSort] = useState({ key: 'days', direction: 'descending' });
  useEffect(() => {
    if (!refreshing) return;
    const timer = setTimeout(() => {
      setUpdatedAt(Date.now());
      setRefreshing(false);
    }, 700);
    return () => clearTimeout(timer);
  }, [refreshing]);
  const ordered = [...rows].sort((a, b) => {
    const comparison = sort.key === 'days' ? a.days - b.days : a.student.localeCompare(b.student);
    return sort.direction === 'ascending' ? comparison : -comparison;
  });
  const recordDecision = value => () => setDecision(value);

  return <ConfigProvider theme={workspaceTheme}>
    <main className="ui-kit kit-stack">
      <PageHeader title="Warden UI kit" eyebrow="Development reference" scope="Sample hostel"
        info="Shared workspace components shown with sample data." updatedAt={updatedAt} refreshing={refreshing}
        onRefresh={() => setRefreshing(true)} actions={<Button type="primary" onClick={() => setDrawer(true)}>Open sample drawer</Button>} />
      <TokenSheet />
      <Panel title="Metrics">
        <div className="kit-grid">
          <Metric title="Gate passes" value={7} icon={Clock3} context="Awaiting approval" tone="warning"
            opensDialog onClick={() => setDrawer(true)} trend={<Trend current={7} previous={5} lowerIsBetter />} />
          <Metric title="Overdue returns" value={0} tone="clear" />
          <Metric title="Attendance" loading />
          <Metric title="Mess reductions" unavailable="No report for this hostel" />
        </div>
      </Panel>
      <Panel title="Request details">
        <RequestExample />
      </Panel>
      <Panel title="Status and identity">
        <div className="kit-stack">
          <div className="kit-badges">{toneExamples.map(([tone, label]) => <StatusBadge key={tone} tone={tone} dot>{label}</StatusBadge>)}</div>
          <PersonHeader compact fallback={{ name: 'Resident details unavailable', hostel: 'Sample hostel' }} />
          <DecisionList label="Other decision examples" items={[
            { actor: { role: 'Warden' }, decision: 'waiting' },
            { actor: { role: 'Warden', name: 'Meena' }, decision: 'declined', note: 'Incomplete details' },
          ]} />
        </div>
      </Panel>
      <Panel title="Decision states">
        <div className="kit-stack">
          <DecisionBar allowed={allowed} onApprove={recordDecision('Approved the sample request')}
            onNext={recordDecision('Approved and moved to the next sample')}
            onDecline={recordDecision('A decline reason is required')} />
          <DecisionBar allowed={allowed} onApprove={recordDecision('Approved')} onNext={recordDecision('Approved')}
            onDecline={recordDecision('Declined')} busy="next" />
          <DecisionBar conflict="Already declined by Meena at 9:32 am." onShowNext={recordDecision('Opened the next sample')} />
          <DecisionBar error="Could not save the decision. Try again."
            allowed={allowed} onApprove={recordDecision('Approved the sample request')} />
          <p role="status" className="t-meta">{decision}</p>
        </div>
      </Panel>
      <Panel title="Data table" count={rows.length}>
        <DataTable label="Sample attendance" rows={ordered} columns={columns} sort={sort} onSort={key =>
          setSort(previous => ({ key, direction: previous.key === key && previous.direction === 'ascending' ? 'descending' : 'ascending' }))} />
      </Panel>
      <div className="kit-grid">
        <Panel title="Empty panel" empty={{ title: 'No gate passes are pending', reason: 'New requests will appear here.' }} />
        <Panel title="Unavailable panel" error="Could not load attendance." onRetry={recordDecision('Retried the sample report')} />
        <Panel title="Empty table"><DataTable label="Sample requests" rows={[]} columns={columns} /></Panel>
        <Panel title="Empty state action"><EmptyState title="No results match your search" reason="Try a different roll number."
          action={<Button onClick={recordDecision('Cleared the sample filters')}>Clear filters</Button>} /></Panel>
      </div>
      <Panel title="Enrolment steps">
        <Stepper steps={enrolSteps} current={step} onStep={key => setStep(enrolSteps.findIndex(item => item.key === key))} />
        <Button disabled={step === enrolSteps.length - 1} onClick={() => setStep(value => value + 1)}>Continue</Button>
      </Panel>
      <Drawer open={drawer} onClose={() => setDrawer(false)} title="Sample gate pass" size="min(100%, 640px)"
        className="ui-kit-drawer">
        <RequestExample />
      </Drawer>
    </main>
  </ConfigProvider>;
}
