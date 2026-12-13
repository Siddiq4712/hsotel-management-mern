import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, DatePicker, Drawer, Input, Pagination, Segmented, Select, Skeleton, Tag, Tooltip } from 'antd';
import {
  ArrowRight, BedDouble, Building2, CalendarDays, Camera, CheckCircle2, ChevronLeft, ChevronRight,
  ClipboardCheck, ClipboardList, Clock3, ClockAlert, ClockArrowUp, IndianRupee, PackageX, ShieldCheck, UserCheck, Download, GraduationCap, Info, LogOut, MapPin, MessageSquare,
  RefreshCw, Search, Users, Utensils, X,
} from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Bar, Line } from 'react-chartjs-2';
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, LineElement, PointElement, Tooltip as ChartTooltip } from 'chart.js';
import dayjs from 'dayjs';
import { MonthStringSelector } from '../common/MonthSelector';
import StudentProfileContent from '../warden/StudentProfileContent';
import '../warden/WardenPages.css';
import { usePermissions } from '../../context/PermissionContext';
import api from '../../services/api';
import { tokens } from '../../theme/tokens';
import DataTable from '../ui/DataTable';
import EmptyState from '../ui/EmptyState';
import FactList from '../ui/FactList';
import Metric, { Trend } from '../ui/Metric';
import Panel from '../ui/Panel';
import PersonHeader, { initials } from '../ui/PersonHeader';
import StatusBadge from '../ui/StatusBadge';
import Timeline from '../ui/Timeline';
import './OversightWorkspace.css';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, ChartTooltip, Legend);

const pages = {
  today: ['today', 'Today', 'Students who need follow-up today, most urgent first.'],
  'hostel-overview': ['hostel', 'Hostel Overview', 'Review resident occupancy, attendance, and issues that need attention.'],
  'academics-overview': ['academics', 'Academics Overview', 'Review IMS academic cohorts, campus attendance, and resident enrollment.'],
  'mess-overview': ['mess', 'Mess Overview', 'Review mess rates and recorded consumption.'],
  'students-and-reports': ['students', 'Students and Reports', 'Find residents and download a scoped report.'],
};
// Associate Wardens land on their daily queue; Principals land on the hostel trends.
const roleLabels = { principal: 'Principal', associate_warden: 'Associate Warden' };
const whole = new Intl.NumberFormat('en-IN');
const decimal = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 0 });
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const time = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const clock = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const dates = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthNames = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const formatDate = value => value ? dates.format(new Date(value)) : '—';
const formatTime = value => value ? time.format(new Date(value)) : '—';
const formatMonth = value => monthNames.format(new Date(value + '-01T00:00:00Z'));
const labelStatus = value => String(value || '—').replaceAll('_', ' ');
const visible = value => value ?? '—';
const share = (part, total) => total ? part / total : null;
const plural = (count, one, many = one + 's') => whole.format(count) + ' ' + (count === 1 ? one : many);
const shiftMonth = (month, by) => dayjs(month + '-01').add(by, 'month').format('YYYY-MM');

function duration(from, to = Date.now()) {
  const minutes = Math.max(0, Math.round((to - new Date(from).getTime()) / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  if (days) return `${days}d ${hours}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function useReport(path, query = '') {
  const [attempt, setAttempt] = useState(0);
  const key = path + '?' + query + ':' + attempt;
  const [state, setState] = useState({});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api.get(path + (query ? '?' + query : ''), { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setState({ key, data: data.data, loadedAt: new Date() });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ key, error });
    });
    return () => controller.abort();
  }, [path, query, key]);
  return { ...(state.key === key ? state : { loading: Boolean(path) }), retry: () => setAttempt(value => value + 1) };
}

function ReportState({ result, children }) {
  if (result.loading) return <Card aria-busy="true" aria-label="Loading report"><Skeleton active paragraph={{ rows: 5 }} /></Card>;
  if (result.error) {
    const denied = [403, 404].includes(result.error.status);
    return <Alert showIcon type={denied ? 'warning' : 'error'}
      title={denied ? 'Access unavailable' : 'Could not load this report'}
      description={result.error.response?.data?.message || result.error.message}
      action={!denied && <Button onClick={result.retry}>Retry</Button>} />;
  }
  return result.data ? children(result.data) : null;
}

function DayControl({ value, max, onChange }) {
  const current = dayjs(value);
  const step = by => onChange(current.add(by, 'day').format('YYYY-MM-DD'));
  return <div className="workspace-month-selector oversight-day-selector">
    <Button type="text" aria-label="Previous day" icon={<ChevronLeft size={16} />} onClick={() => step(-1)} />
    <DatePicker aria-label="Attendance date" value={current} className="workspace-month-center" variant="borderless"
      format="D MMM YYYY" inputReadOnly suffixIcon={null} allowClear={false} maxDate={dayjs(max)}
      presets={[{ label: 'Today', value: dayjs(max) }, { label: 'Yesterday', value: dayjs(max).subtract(1, 'day') }]}
      onChange={next => next && onChange(next.format('YYYY-MM-DD'))} />
    <Button type="text" aria-label="Next day" icon={<ChevronRight size={16} />} disabled={value >= max} onClick={() => step(1)} />
  </div>;
}

/* ------------------------------ Popups ------------------------------ */

const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const longDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

// "Today", "Yesterday", "Tomorrow", "4 Dec" or "4 Dec 2025".
function dayLabel(value) {
  const date = new Date(value);
  const day = localDate.format(date);
  const today = localDate.format(new Date());
  const offset = Math.round((new Date(day + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 86400000);
  if (offset === 0) return 'Today';
  if (offset === -1) return 'Yesterday';
  if (offset === 1) return 'Tomorrow';
  return day.slice(0, 4) === today.slice(0, 4) ? shortDate.format(date) : longDate.format(date);
}
const when = value => value ? `${dayLabel(value)}, ${clock.format(new Date(value))}` : '—';
function ago(value) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / 1440);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

const isGatePass = row => String(row.key || '').startsWith('outpass-');
const person = value => value?.name ? <><strong>{value.name}</strong>{value.role && <span className="oversight-role-note"> · {value.role}</span>}</>
  : <strong>Name unavailable</strong>;

function passState(row, now) {
  if (row.status === 'pending') return { tone: 'neutral', label: 'Awaiting approval' };
  if (row.returned) {
    const late = new Date(row.returned) > new Date(row.due);
    return late ? { tone: 'warning', label: `Back ${duration(row.due, new Date(row.returned).getTime())} late`, late: true }
      : { tone: 'clear', label: 'Returned on time' };
  }
  if (row.exit && new Date(row.due) < now) return { tone: 'danger', label: `Overdue ${duration(row.due, now)}`, overdue: true };
  if (row.exit) return { tone: 'info', label: 'Outside' };
  return { tone: 'neutral', label: 'Not left yet' };
}

// Out → due back → in, then trip details, then who gave permission.
function GatePassDetails({ row, state }) {
  const pending = row.status === 'pending';
  return <div className="oversight-pass">
    <Timeline label="Gate pass times" formatTime={value => clock.format(new Date(value))} formatDay={dayLabel} steps={[
      { label: pending ? 'Leaves' : 'Out', at: row.exit || (pending ? row.from : null), state: row.exit ? 'done' : 'idle', fallback: 'Not left yet' },
      { label: 'Due back', at: row.due, state: state.overdue ? 'late' : 'idle' },
      { label: 'In', at: row.returned, state: state.late || state.overdue ? 'late' : row.returned ? 'done' : row.exit ? 'open' : 'idle',
        fallback: row.exit ? 'Not back yet' : '—' },
    ]} />
    <FactList items={[
      ...(row.purpose ? [{ label: 'Purpose', value: row.purpose }] : []),
      ...(row.destination ? [{ label: 'Destination', value: row.destination }] : []),
    ]} />
    <div className="oversight-permissions">
      <h4>Permission</h4>
      <ul aria-label="Permissions">
        <li className={row.approvedBy ? 'is-done' : 'is-waiting'}>
          {row.approvedBy ? <ShieldCheck size={16} aria-hidden="true" /> : <Clock3 size={16} aria-hidden="true" />}
          <span>{row.approvedBy ? <>Approved by {person(row.approvedBy)}</> : 'Awaiting warden approval'}</span>
          {row.approvedAt && <time dateTime={new Date(row.approvedAt).toISOString()}>{when(row.approvedAt)}</time>}</li>
        {row.parent && <li className={row.parent.decision === 'approved' ? 'is-done' : 'is-declined'}>
          <UserCheck size={16} aria-hidden="true" />
          <span>Parent {row.parent.decision}{row.parent.name && <> · <strong>{row.parent.name}</strong></>}</span>
          {row.parent.at && <time dateTime={new Date(row.parent.at).toISOString()}>{when(row.parent.at)}</time>}</li>}
        {row.clearedBy && <li className="is-done"><CheckCircle2 size={16} aria-hidden="true" />
          <span>Late return cleared by {person(row.clearedBy)}
            {row.clearanceReason && <span className="oversight-quote">“{row.clearanceReason}”</span>}</span>
          {row.clearedAt && <time dateTime={new Date(row.clearedAt).toISOString()}>{when(row.clearedAt)}</time>}</li>}
      </ul>
    </div>
  </div>;
}

const priorityColors = { urgent: 'danger', high: 'high', medium: 'warning', low: 'neutral' };
const priorityRank = { urgent: 0, high: 1, medium: 2, low: 3 };
const capitalize = value => value ? value[0].toUpperCase() + value.slice(1) : value;
const leaveWaiting = { pending_parent: 'Awaiting parent', pending_tutor: 'Awaiting tutor', pending_warden: 'Awaiting warden', pending: 'Awaiting warden' };

function ComplaintRow({ row, onProfile }) {
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef(null);
  // Offer "Read more" only when the three-line clamp actually hides text.
  useLayoutEffect(() => {
    const node = body.current;
    if (node && !expanded) setLong(node.scrollHeight > node.clientHeight + 1);
  }, [row.body, expanded]);
  return <li className={`oversight-complaint oversight-priority-${row.priority || 'medium'}`}>
    <div className="oversight-complaint-top">
      <h3>{row.subject || row.description}</h3>
      {row.raisedAt && <time dateTime={new Date(row.raisedAt).toISOString()} title={formatTime(row.raisedAt)}>{ago(row.raisedAt)}</time>}
    </div>
    <div className="oversight-complaint-tags">
      <StatusBadge tone={priorityColors[row.priority]}><span className="ui-dot" aria-hidden="true" />{capitalize(row.priority)} priority</StatusBadge>
      <span className="oversight-chip-plain">{capitalize(labelStatus(row.category))}</span>
      <span className="oversight-chip-plain">{row.status === 'in_progress' ? 'In progress' : 'Submitted'}</span>
    </div>
    {row.body && <p ref={body} className={expanded ? undefined : 'oversight-clamp'}>{row.body}</p>}
    {long && <Button type="link" size="small" className="oversight-read-more" aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}>{expanded ? 'Show less' : 'Read more'}</Button>}
    <dl className="ui-facts oversight-complaint-facts">
      <div><dt>Assigned to</dt><dd>{row.assignedTo ? person(row.assignedTo) : <span className="oversight-unassigned">Not assigned yet</span>}</dd></div>
      {row.photoCount > 0 && <div><dt>Photos</dt><dd><Camera size={14} aria-hidden="true" /> {whole.format(row.photoCount)}</dd></div>}
      {row.updatedAt && row.updatedAt !== row.raisedAt && <div><dt>Last update</dt><dd>{when(row.updatedAt)}</dd></div>}
    </dl>
    <div className="oversight-raised-by">
      <span className="ui-step-label">Raised by</span>
      <PersonHeader compact person={row.student} onProfile={onProfile} />
    </div>
  </li>;
}

function RequestDetails({ row }) {
  if (row.leaveType) return <div className="oversight-request">
    <span className="oversight-request-title">{capitalize(row.leaveType)} leave · {dayLabel(row.from)} → {dayLabel(row.due)}</span>
    {row.reason && <span className="oversight-quote">“{row.reason}”</span>}
  </div>;
  return <div className="oversight-request"><span className="oversight-request-title">{row.description} request</span></div>;
}

function StudentRow({ row, kind, onProfile }) {
  if (kind.complaint) return <ComplaintRow row={row} onProfile={onProfile} />;
  const student = row.student || (kind.session ? null : row);
  const now = Date.now();
  const pass = isGatePass(row);
  const state = pass ? passState(row, now) : null;
  const request = !pass && kind.title === 'Pending requests';
  const badge = state ? <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
    : kind.badge ? kind.badge(row)
    : request ? <StatusBadge>{leaveWaiting[row.status] || 'Awaiting decision'}</StatusBadge>
      : kind.session ? <StatusBadge tone="warning">{row.description}</StatusBadge> : null;
  const detail = !pass && !request && !kind.session && (kind.detail?.(row, now) || row.description || null);
  return <li className={`oversight-person oversight-person-${kind.tone || 'neutral'}`}>
    <PersonHeader person={student} onProfile={onProfile} badge={badge}
      fallback={kind.session ? { name: capitalize(String(row.name).toLowerCase()) + ' GPS session', hostel: row.hostel } : row} />
    {pass && <GatePassDetails row={row} state={state} />}
    {request && <RequestDetails row={row} />}
    {detail && <span className="oversight-person-detail">{detail}</span>}
  </li>;
}

const sorters = {
  name: (a, b) => String(a.student?.name || a.name).localeCompare(String(b.student?.name || b.name)),
  urgent: (a, b) => new Date(a.due || a.exit || 0) - new Date(b.due || b.exit || 0),
  priority: (a, b) => (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || new Date(a.raisedAt) - new Date(b.raisedAt),
  oldest: (a, b) => new Date(a.raisedAt || 0) - new Date(b.raisedAt || 0),
  amount: (a, b) => b.amount - a.amount || sorters.name(a, b),
};
const sortOptions = {
  urgent: { value: 'urgent', label: 'Most urgent first' }, name: { value: 'name', label: 'Name A–Z' },
  priority: { value: 'priority', label: 'Highest priority first' }, oldest: { value: 'oldest', label: 'Oldest first' },
  amount: { value: 'amount', label: 'Largest amount first' },
};

function DetailDrawer({ kind, rows, scopeLabel, onClose, onProfile }) {
  const sorts = kind?.sorts || (kind?.urgentSort ? ['urgent', 'name'] : ['name']);
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState(sorts[0]);
  const [priority, setPriority] = useState('all');
  useEffect(() => {
    setQuery('');
    setOrder((kind?.sorts || (kind?.urgentSort ? ['urgent'] : ['name']))[0]);
    setPriority('all');
  }, [kind]);
  const search = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => (priority === 'all' || row.priority === priority) && (!search ||
    [row.student?.name, row.student?.roll, row.name, row.student?.room, row.subject, row.destination]
      .some(value => String(value ?? '').toLowerCase().includes(search)))).sort(sorters[order]);
  const priorities = kind?.complaint ? Object.keys(priorityRank).map(value => ({ value, count: rows.filter(row => row.priority === value).length }))
    .filter(row => row.count) : [];
  const Icon = kind?.icon;
  return <Drawer open={Boolean(kind)} onClose={onClose} size={kind?.complaint ? 640 : 600} destroyOnHidden className="oversight-drawer"
    title={kind && <div className="oversight-drawer-title">
      <span className={`ui-metric-icon ui-tone-${kind.tone}`}>{Icon && <Icon size={18} aria-hidden="true" />}</span>
      <div><span>{kind.title}</span><small>{plural(rows?.length || 0, kind.session ? 'session' : kind.complaint ? 'complaint' : 'student')} · {scopeLabel}</small></div>
    </div>}>
    {kind && <>
      {rows.length > 0 && <div className="oversight-drawer-tools">
        <Input allowClear prefix={<Search size={15} aria-hidden="true" />} aria-label="Search this list"
          placeholder={kind.complaint ? 'Subject, name or room' : 'Name, roll or room'}
          value={query} onChange={event => setQuery(event.target.value)} />
        {sorts.length > 1 && <Select aria-label="Sort list" value={order} onChange={setOrder} options={sorts.map(key => sortOptions[key])} />}
        {priorities.length > 1 && <Segmented className="oversight-priority-filter" aria-label="Filter by priority" value={priority} onChange={setPriority}
          options={[{ value: 'all', label: `All ${rows.length}` }, ...priorities.map(row => ({ value: row.value, label: `${capitalize(row.value)} ${row.count}` }))]} />}
      </div>}
      {shown.length ? <ul className={kind.complaint ? 'oversight-complaints' : 'oversight-people'} aria-label={kind.title}>
        {shown.map(row => <StudentRow key={row.key ?? row.id} row={row} kind={kind} onProfile={onProfile} />)}
      </ul> : <EmptyState title={rows.length ? 'Nothing matches this search.' : kind.emptyTitle || 'Nothing to show.'}
        reason={rows.length ? 'Try a different name, roll number, room or priority.' : kind.emptyReason} />}
    </>}
  </Drawer>;
}

function StudentProfileDrawer({ row, scopeQuery, onClose }) {
  const result = useReport(row ? '/oversight/students/' + row.id : '', scopeQuery);
  const profileAPI = useMemo(() => {
    const get = (studentId, section, config) => api.get(`/oversight/students/${studentId}/${section}${scopeQuery ? '?' + scopeQuery : ''}`, config);
    return {
      getStudentProfileRecords: (id, config) => get(id, 'profile-records', config),
      getStudentMonthlyAttendance: (id, config) => get(id, 'monthly-attendance', config),
      getRoomOccupants: (_, id) => get(id, 'roommates'),
    };
  }, [scopeQuery]);
  return <Drawer open={Boolean(row)} onClose={onClose} size={1120} destroyOnHidden className="oversight-drawer oversight-profile-drawer"
    title={row && <div className="oversight-drawer-title">
      <span className="ui-avatar" aria-hidden="true">{initials(row.name)}</span>
      <div><span>Student profile</span><small>{[row.name, row.roll, row.hostel].filter(Boolean).join(' · ')}</small></div>
    </div>}>
    <ReportState result={result}>{student => <StudentProfileContent key={student.userId} student={student}
      hostelName={student.hostel} profileAPI={profileAPI} readOnly />}</ReportState>
  </Drawer>;
}

/* ------------------------------ Hostel ------------------------------ */

const listKinds = {
  overdue: { title: 'Overdue returns', icon: ClockAlert, tone: 'danger', urgentSort: true,
    emptyTitle: 'No overdue returns.', emptyReason: 'Everyone on a gate pass is back or still within their return time.' },
  unmarked: { title: 'Residents without a daily mark', icon: ClipboardCheck, tone: 'warning',
    detail: () => 'No attendance mark yet',
    emptyTitle: 'Every resident has a mark.', emptyReason: 'Daily attendance is complete for this date.' },
  unmarkedSessions: { title: 'GPS sessions with missing marks', icon: MapPin, tone: 'warning', session: true,
    emptyTitle: 'No GPS sessions are missing marks.', emptyReason: 'Closed sessions have a mark for every resident.' },
  pending: { title: 'Pending requests', icon: ClipboardList, tone: 'neutral',
    emptyTitle: 'No pending requests.', emptyReason: 'Gate passes, leave and mess reductions are all decided.' },
  complaints: { title: 'Open complaints', icon: MessageSquare, tone: 'neutral', complaint: true, sorts: ['priority', 'oldest', 'name'],
    emptyTitle: 'No open complaints.', emptyReason: 'Every complaint has been resolved.' },
  late: { title: 'Late returns this month', icon: ClockArrowUp, tone: 'neutral',
    emptyTitle: 'No late returns this month.' },
  outside: { title: 'Currently outside', icon: LogOut, tone: 'neutral', urgentSort: true,
    emptyTitle: 'Everyone is inside the hostel.' },
  messComplaints: { title: 'Open mess complaints', icon: MessageSquare, tone: 'neutral', complaint: true, sorts: ['priority', 'oldest', 'name'],
    emptyTitle: 'No open mess complaints.', emptyReason: 'Every food or mess complaint has been resolved.' },
  dues: { title: 'Unpaid mess bills', icon: IndianRupee, tone: 'warning', sorts: ['amount', 'name'],
    badge: row => <StatusBadge tone={row.overdue ? 'danger' : 'neutral'}>{rupees.format(row.amount)} {row.overdue ? 'overdue' : 'due'}</StatusBadge>,
    detail: row => row.dueDate ? `${row.overdue ? 'Was due' : 'Due'} ${dayLabel(row.dueDate)}` : null,
    emptyTitle: 'Every bill is paid.' },
  occupied: { title: 'Residents with a room', icon: BedDouble, tone: 'neutral',
    detail: row => row.department || null, emptyTitle: 'No room allotments in this scope.' },
};

function attendanceStats(data) {
  const days = data.attendance || [];
  const day = date => days.find(row => row.date === date);
  const previousDate = dayjs(data.date).subtract(1, 'day').format('YYYY-MM-DD');
  const summary = row => row && { marked: row.P + row.A + row.OD, present: share(row.P + row.OD, row.P + row.A + row.OD) };
  return { today: summary(day(data.date)), yesterday: summary(day(previousDate)) };
}

function severity(key, data, today) {
  const count = (data[key] || []).length;
  if (!count) return 'clear';
  if (key === 'overdue') return 'danger';
  if (key === 'unmarked') return data.date < today ? 'danger' : 'warning';
  if (key === 'unmarkedSessions') return 'warning';
  return 'neutral';
}

function AttendanceChart({ data, onPickDate }) {
  const [view, setView] = useState('chart');
  const rows = data.attendance.map(row => ({ ...row, key: row.date }));
  if (!rows.length) return <EmptyState title="No hostel attendance recorded this month yet."
    reason="Marks appear here once wardens take daily attendance or residents check in by GPS." />;
  return <>
    <Segmented className="oversight-view-toggle" aria-label="Attendance view" value={view} onChange={setView}
      options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
    {view === 'chart' ? <div className="oversight-chart">
      <Bar role="img" aria-label="Daily hostel attendance: present, on duty and absent residents. Select a day to review it."
        data={{
          labels: rows.map(row => shortDay.format(new Date(row.date + 'T00:00:00Z'))),
          datasets: [
            { label: 'Present', data: rows.map(row => row.P), backgroundColor: tokens.color.primary, stack: 'day' },
            { label: 'On duty', data: rows.map(row => row.OD), backgroundColor: '#8fb4e8', stack: 'day' },
            { label: 'Absent', data: rows.map(row => row.A), backgroundColor: '#d9622b', stack: 'day' },
          ],
        }}
        options={{
          responsive: true, maintainAspectRatio: false, animation: false,
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } },
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, title: { display: true, text: 'Residents' } } },
          onClick: (_, elements) => elements[0] && onPickDate(rows[elements[0].index].date),
          onHover: (event, elements) => { if (event.native?.target) event.native.target.style.cursor = elements.length ? 'pointer' : 'default'; },
        }} />
      <p className="oversight-context">Select a day to load its follow-up counts.</p>
    </div> : <DataTable label="Daily hostel attendance" rows={rows} columns={[
      { key: 'date', label: 'Date', render: row => <button type="button" className="oversight-text-button"
        onClick={() => onPickDate(row.date)}>{formatDate(row.date)}</button> },
      { key: 'P', label: 'Present', numeric: true }, { key: 'OD', label: 'On duty', numeric: true },
      { key: 'A', label: 'Absent', numeric: true },
      { key: 'share', label: 'Present share', numeric: true, render: row => {
        const value = share(row.P + row.OD, row.P + row.A + row.OD);
        return value == null ? '—' : percent.format(value);
      } },
    ]} />}
  </>;
}

function HostelOverview({ data, scopeLabel, today, onPickDate, onProfile }) {
  const [detail, setDetail] = useState(null);
  const stats = attendanceStats(data);
  const yesterdayUnmarked = stats.yesterday ? Math.max(0, data.residents - stats.yesterday.marked) : null;
  const count = key => (data[key] || []).length;
  const tile = (key, extra = {}) => <Metric opensDialog key={key} icon={listKinds[key].icon} title={listKinds[key].title}
    value={whole.format(count(key))} tone={extra.tone ?? severity(key, data, today)} onClick={() => setDetail(key)} {...extra} />;
  const occupancy = share(count('occupied'), data.residents);
  return <>
    <section aria-labelledby="oversight-now" className="oversight-tier">
      <h2 id="oversight-now" className="oversight-section-title">Needs attention now</h2>
      <div className="oversight-metrics oversight-metrics-now">
        {tile('overdue', { context: 'As of ' + clock.format(new Date(data.asOf)) })}
        {tile('unmarked', { context: formatDate(data.date),
          trend: <Trend current={count('unmarked')} previous={yesterdayUnmarked} lowerIsBetter /> })}
        {tile('unmarkedSessions', { context: formatDate(data.date) })}
      </div>
    </section>
    <section aria-labelledby="oversight-follow" className="oversight-tier">
      <h2 id="oversight-follow" className="oversight-section-title">Follow up</h2>
      <div className="oversight-metrics">
        {tile('pending', { tone: count('pending') ? 'neutral' : 'clear', context: 'Awaiting a decision' })}
        {tile('complaints', { tone: data.complaints.some(row => ['urgent', 'high'].includes(row.priority)) ? 'warning' : count('complaints') ? 'neutral' : 'clear',
          context: (() => {
            const serious = data.complaints.filter(row => ['urgent', 'high'].includes(row.priority)).length;
            return serious ? `${whole.format(serious)} high or urgent` : 'Submitted or in progress';
          })() })}
        {tile('late', { tone: 'neutral', context: 'Through ' + formatDate(data.date) })}
      </div>
    </section>
    <section aria-labelledby="oversight-status" className="oversight-tier">
      <h2 id="oversight-status" className="oversight-section-title">Status</h2>
      <div className="oversight-metrics oversight-metrics-quiet">
        {tile('occupied', { tone: 'neutral', quiet: true, title: 'Occupancy',
          value: occupancy == null ? '—' : percent.format(occupancy),
          context: `${whole.format(count('occupied'))} of ${plural(data.residents, 'resident')} have a room` })}
        {tile('outside', { tone: 'neutral', quiet: true, context: 'On an active gate pass' })}
        <Metric opensDialog quiet icon={Users} title="Present share" tone="neutral"
          value={stats.today?.present == null ? '—' : percent.format(stats.today.present)}
          context={stats.today ? `${plural(stats.today.marked, 'mark')} on ${formatDate(data.date)}` : 'No marks for this date yet'}
          trend={<Trend current={stats.today?.present} previous={stats.yesterday?.present}
            format={value => Math.round(Math.abs(value) * 100) + ' pts'} />} />
      </div>
    </section>
    <Panel title="Hostel attendance this month">
      <AttendanceChart data={data} onPickDate={onPickDate} />
    </Panel>
    <DetailDrawer kind={detail && listKinds[detail]} rows={data[detail] || []} scopeLabel={scopeLabel}
      onClose={() => setDetail(null)} onProfile={onProfile} />
  </>;
}

const queueOrder = ['overdue', 'unmarkedSessions', 'unmarked', 'pending', 'complaints'];

function TodayQueue({ data, scopeLabel, onProfile }) {
  const [detail, setDetail] = useState(null);
  const open = queueOrder.filter(key => data[key]?.length);
  const clear = queueOrder.filter(key => !data[key]?.length);
  const total = open.reduce((sum, key) => sum + data[key].length, 0);
  const occupancy = share(data.occupied.length, data.residents);
  return <>
    <section className={`oversight-today-hero ${data.overdue.length ? 'ui-tone-danger' : open.length ? 'ui-tone-warning' : 'ui-tone-clear'}`}
      aria-labelledby="oversight-today-summary">
      <span className="ui-metric-icon">{open.length ? <ClockAlert size={22} aria-hidden="true" /> : <CheckCircle2 size={22} aria-hidden="true" />}</span>
      <div>
        <h2 id="oversight-today-summary">{open.length ? `${plural(total, 'item')} need follow-up` : 'All clear for today'}</h2>
        <p>{formatDate(data.date)} · as of {clock.format(new Date(data.asOf))}</p>
      </div>
      <dl className="oversight-today-stats">
        <div><dt>Outside now</dt><dd><button type="button" className="oversight-text-button" onClick={() => setDetail('outside')}>
          {whole.format(data.outside.length)}</button></dd></div>
        <div><dt>Occupancy</dt><dd>{occupancy == null ? '—' : percent.format(occupancy)}</dd></div>
        <div><dt>Late this month</dt><dd><button type="button" className="oversight-text-button" onClick={() => setDetail('late')}>
          {whole.format(data.late.length)}</button></dd></div>
      </dl>
    </section>
    {open.length > 0 && <div className="oversight-queue">
      {open.map(key => {
        const kind = listKinds[key];
        const Icon = kind.icon;
        const rows = [...data[key]].sort(sorters[kind.sorts?.[0] || (kind.urgentSort ? 'urgent' : 'name')]);
        return <Panel key={key} className={`oversight-queue-group ui-tone-${severity(key, data, data.date)}`}
          title={<span className="oversight-queue-title"><Icon size={18} aria-hidden="true" />{kind.title}
            <span className="oversight-count">{whole.format(rows.length)}</span></span>}
          extra={rows.length > (kind.complaint || kind.urgentSort ? 3 : 4) && <Button type="link" onClick={() => setDetail(key)}>See all {whole.format(rows.length)}</Button>}>
          <ul className={kind.complaint ? 'oversight-complaints' : 'oversight-people'} aria-label={kind.title}>
            {rows.slice(0, kind.complaint || kind.urgentSort ? 3 : 4).map(row => <StudentRow key={row.key ?? row.id} row={row} kind={kind} onProfile={onProfile} />)}
          </ul>
        </Panel>;
      })}
    </div>}
    {clear.length > 0 && <section aria-labelledby="oversight-clear" className="oversight-clear">
      <h2 id="oversight-clear" className="oversight-section-title">Done for today</h2>
      <ul>{clear.map(key => <li key={key}><CheckCircle2 size={16} aria-hidden="true" />{listKinds[key].emptyTitle}</li>)}</ul>
    </section>}
    <DetailDrawer kind={detail && listKinds[detail]} rows={data[detail] || []} scopeLabel={scopeLabel}
      onClose={() => setDetail(null)} onProfile={onProfile} />
  </>;
}

/* ------------------------------ Academics ------------------------------ */

const cohorts = {
  college: ['College', 'cohortCollege'], department: ['Department', 'department'],
  batch: ['Batch', 'batch'], hostelId: ['Hostel', 'cohortHostel'],
};

const imsCohortColumns = [
  { key: 'department', label: 'Department', all: 'All departments' },
  { key: 'course', label: 'Course', all: 'All courses' },
  { key: 'admissionYear', label: 'Admission year', all: 'All admission years' },
  { key: 'count', label: 'Residents', numeric: true, render: row => whole.format(row.count) },
];
const compareCohortValues = new Intl.Collator('en-IN', { numeric: true, sensitivity: 'base' });

function ImsCohortTable({ cohorts: rows }) {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({});
  const [sort, setSort] = useState({ key: 'count', direction: 'descending' });
  const pageSize = 12;
  const shown = rows.filter(row => Object.entries(filters).every(([key, value]) => !value || String(row[key]) === value))
    .sort((a, b) => {
      const left = a[sort.key];
      const right = b[sort.key];
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      return (sort.direction === 'ascending' ? 1 : -1) * compareCohortValues.compare(left, right);
    });
  const changeSort = key => {
    setSort(current => ({
      key, direction: current.key === key && current.direction === 'ascending' || current.key !== key && key === 'count'
        ? 'descending' : 'ascending',
    }));
    setPage(1);
  };
  return <>
    {rows.length > 0 && <div className="oversight-filters oversight-cohort-filters">
      {imsCohortColumns.filter(column => column.all).map(({ key, label, all }) => {
        const values = [...new Set(rows.map(row => row[key]).filter(value => value != null).map(String))].sort(compareCohortValues.compare);
        return <label key={key}><span>{label}</span>
          <select value={filters[key] || ''} onChange={event => {
            setFilters({ ...filters, [key]: event.target.value });
            setPage(1);
          }}>
            <option value="">{all}</option>
            {values.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>;
      })}
      <Button disabled={!Object.values(filters).some(Boolean)} onClick={() => { setFilters({}); setPage(1); }}>Clear filters</Button>
    </div>}
    <DataTable label="IMS academic cohorts" rows={shown.slice((page - 1) * pageSize, page * pageSize)}
      columns={imsCohortColumns} sort={sort} onSort={changeSort}
      empty={rows.length ? 'No IMS academic cohorts match these filters.' : 'No IMS academic records matched the residents in this scope.'}
      emptyReason={rows.length ? 'Clear a filter to see more cohorts.' : 'IMS covers NEC residents whose roll numbers match an IMS record.'} />
    {shown.length > pageSize && <Pagination className="oversight-list-pages" aria-label="IMS cohort pages"
      current={page} pageSize={pageSize} total={shown.length} showSizeChanger={false} onChange={setPage} />}
  </>;
}

const departmentKey = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Hostel marks come from enrollment departments; campus marks come from IMS. Rows are joined by department name.
function departmentAttendance(coverage, campus) {
  const rows = new Map();
  for (const row of coverage?.byDepartment || []) {
    const total = row.P + row.A + row.OD;
    rows.set(departmentKey(row.label) || row.key, { key: 'h-' + row.key, label: row.label, department: row.key, count: row.count,
      marked: row.marked, hostel: row.marked ? share(row.P + row.OD, total) : null, campus: null });
  }
  for (const row of campus?.departments || []) {
    const key = departmentKey(row.department);
    const value = row.recorded ? share(row.present, row.present + row.absent) : null;
    const existing = rows.get(key);
    if (existing) existing.campus = value;
    else rows.set(key, { key: 'c-' + row.key, label: row.department, count: row.count, marked: null, hostel: null, campus: value });
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function AttendanceByDepartment({ data, monthLabel, studentLink }) {
  const { can } = usePermissions();
  const coverage = data.attendance;
  const campus = data.ims?.status === 'available' ? data.ims.campusAttendance : null;
  const rows = departmentAttendance(coverage, campus);
  const pct = value => value == null ? '—' : percent.format(value);
  const columns = [
    { key: 'label', label: 'Department', render: row => can('oversight-students') && row.department !== undefined
      ? <Link to={studentLink({ key: row.department }, 'department')}>{row.label}</Link> : row.label },
    { key: 'count', label: 'Residents', numeric: true, render: row => whole.format(row.count) },
    { key: 'marked', label: 'Hostel marks', numeric: true, render: row => row.marked == null ? '—' : `${whole.format(row.marked)} / ${whole.format(row.count)}` },
    { key: 'hostel', label: 'Hostel present', numeric: true, render: row => pct(row.hostel) },
  ];
  if (campus) columns.push(
    { key: 'campus', label: 'Campus present', numeric: true, render: row => pct(row.campus) },
    { key: 'gap', label: 'Gap', numeric: true, render: row => {
      if (row.hostel == null || row.campus == null) return '—';
      const gap = Math.round((row.campus - row.hostel) * 100);
      return <span className={Math.abs(gap) >= 10 ? 'oversight-gap-flag' : undefined}>{gap > 0 ? '+' : gap < 0 ? '−' : ''}{Math.abs(gap)} pts</span>;
    } },
  );
  return <Panel title="Attendance by department" extra={campus && <Tooltip title="Gap is campus present share minus hostel present share. Gaps of 10 points or more are highlighted.">
    <Info size={16} aria-label="About the gap column" /></Tooltip>}>
    <p className="oversight-context">{monthLabel} · {whole.format(coverage.marked)} of {plural(data.count, 'current resident')} have a hostel mark.
      {campus && ` ${whole.format(campus.recorded)} have IMS campus marks${campus.latest ? `, latest ${formatDate(campus.latest)}` : ''}.`}
      {' '}Present share counts on-duty days as present.</p>
    {data.ims?.status === 'available' && !campus && <Alert showIcon type="warning" title="IMS campus attendance is temporarily unavailable" />}
    <DataTable label="Attendance by department" rows={rows} columns={columns} empty="No enrolled residents in this scope." />
    {data.missingDepartment > 0 && <p className="oversight-context">{plural(data.missingDepartment, 'resident')} have no department recorded.</p>}
  </Panel>;
}

function ImsAcademics({ ims }) {
  if (!ims) return null;
  if (ims.status !== 'available') {
    return <Alert showIcon type={ims.status === 'unavailable' ? 'warning' : 'info'}
      title={ims.status === 'unavailable' ? 'IMS academic records are temporarily unavailable' : 'IMS academics cover NEC residents'}
      description={ims.status === 'unavailable' ? 'Resident enrollment and hostel attendance are still available below.'
        : 'There are no NEC residents in the selected college and hostel scope.'} />;
  }
  const matched = share(ims.matched, ims.eligible);
  return <Panel title="IMS academic cohorts" extra={<Tooltip title={`${whole.format(ims.matched)} of ${whole.format(ims.eligible)} NEC residents matched an IMS academic record.`}>
    <Tag className="oversight-quality" color={matched >= 0.9 ? 'green' : matched >= 0.6 ? 'gold' : 'red'}>
      {percent.format(matched ?? 0)} matched
    </Tag></Tooltip>}>
    <ImsCohortTable cohorts={ims.cohorts} />
  </Panel>;
}

function CohortBars({ values, group, name, link }) {
  const [expanded, setExpanded] = useState(false);
  if (!values.length) return <EmptyState title="No enrollment records in this scope." reason="Residents appear here once they are enrolled in an assigned hostel." />;
  const maximum = values[0].count || 1;
  const total = values.reduce((sum, row) => sum + row.count, 0);
  const shown = expanded ? values : values.slice(0, 8);
  return <>
    <ul className="oversight-bars" aria-label={'Enrollment by ' + cohorts[group][0]}>
      {shown.map(row => {
        const label = <><span className="oversight-bar-label"><span>{name(row)}</span>
          <strong>{whole.format(row.count)} <small>{percent.format(row.count / total)}</small></strong></span>
        <span className="oversight-bar-track" aria-hidden="true"><span style={{ width: `${row.count * 100 / maximum}%` }} /></span></>;
        return <li key={row.key}>{link ? <Link to={link(row)} className="oversight-bar-link">{label}</Link> : label}</li>;
      })}
    </ul>
    {values.length > 8 && <Button type="link" onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Show top 8' : `Show all ${whole.format(values.length)}`}</Button>}
  </>;
}

function Academics({ data, params, group, setGroup, scopeLabel }) {
  const { can } = usePermissions();
  const values = data.groups[group] || [];
  const studentLink = (row, field = group) => {
    const next = new URLSearchParams(params);
    next.set(cohorts[field][1], row.key);
    return '/students-and-reports?' + next;
  };
  const name = row => group === 'college' ? row.label.toUpperCase() : row.label;
  const monthLabel = data.month && formatMonth(data.month);
  const suspendedResidents = new URLSearchParams(params);
  suspendedResidents.set('status', 'suspended');
  return <>
    <div className="oversight-metrics">
      <Metric opensDialog icon={Users} title="Enrolled residents" value={whole.format(data.count)} context={scopeLabel} />
      {data.month && <>
        <Metric opensDialog icon={CalendarDays} title="New this month" value={whole.format(data.newEnrollments)} context={'Enrolled in ' + monthLabel} />
        <Metric opensDialog icon={CheckCircle2} title="Active enrollments" value={whole.format(data.active)} context="Current resident roster" />
        <Metric opensDialog icon={ClockAlert} title="Suspended enrollments" value={whole.format(data.suspended)} context="Current resident roster"
          tone={data.suspended ? 'warning' : 'neutral'}
          to={can('oversight-students') ? '/students-and-reports?' + suspendedResidents : undefined} />
      </>}
    </div>
    {data.attendance && <AttendanceByDepartment data={data} monthLabel={monthLabel} studentLink={studentLink} />}
    <div className="oversight-two-up">
      <Panel title="Enrollment by cohort" extra={<Select aria-label="Group enrollment by" value={group} onChange={setGroup}
        options={Object.entries(cohorts).map(([value, [label]]) => ({ value, label }))} />}>
        <CohortBars values={values} group={group} name={name} link={can('oversight-students') ? studentLink : null} />
      </Panel>
      <ImsAcademics ims={data.ims} />
    </div>
  </>;
}

/* ------------------------------ Mess ------------------------------ */

function HostelRates({ data, onSelectHostel }) {
  const rows = data.hostels.map(row => ({ ...row, key: row.id }));
  const maximum = Math.max(...rows.map(row => row.rate?.value || 0), 1);
  return <Panel title={'Daily rate by hostel · ' + formatMonth(data.month)}>
    <p className="oversight-context">Per resident per day. Select a hostel for its rate history and item consumption.</p>
    <DataTable label="Daily rate by hostel" rows={rows} empty="No hostels in this scope." columns={[
      { key: 'name', label: 'Hostel', render: row => <button type="button" className="oversight-text-button"
        onClick={() => onSelectHostel(row.id)}>{row.name}{row.rate?.scope?.startsWith('Shared') && <small>{row.rate.scope}</small>}</button> },
      { key: 'rate', label: 'This month', numeric: true, render: row => row.rate ? <span className="oversight-inline-bar">
        <span aria-hidden="true" style={{ width: `${row.rate.value * 100 / maximum}%` }} />{rupees.format(row.rate.value)}</span> : 'Not reported' },
      { key: 'previous', label: 'Last month', numeric: true, render: row => row.previous ? rupees.format(row.previous.value) : '—' },
      { key: 'change', label: 'Change', numeric: true, render: row => row.rate && row.previous
        ? <Trend current={row.rate.value} previous={row.previous.value} label="" lowerIsBetter format={value => rupees.format(Math.abs(value))} /> : '—' },
      { key: 'source', label: 'Status', render: row => row.rate?.source || '—' },
    ]} />
  </Panel>;
}

function priceChange(current, previous) {
  if (current == null || !(previous > 0)) return 'Price —';
  const delta = (current - previous) * 100 / previous;
  if (!delta) return 'Price 0%';
  const value = Math.abs(delta);
  return <span style={{ color: delta > 0 ? 'var(--c-danger)' : 'var(--c-success)' }}>
    Price {delta > 0 ? '↑' : '↓'} {value < 0.01 ? '<0.01' : decimal.format(value)}%
  </span>;
}

function Consumption({ consumption, month }) {
  const [showAll, setShowAll] = useState(false);
  const [mode, setMode] = useState('Items');
  if (!consumption) return <Panel title="Item consumption"><Alert type="info" showIcon title="Consumption unavailable for this scope"
    description="This mess shares stock with hostels outside your assignment." /></Panel>;
  const { rows, categories = [] } = consumption;
  const total = rows.reduce((sum, row) => sum + row.cost, 0);
  const grouped = mode === 'Categories' && categories.length > 0;
  const costs = new Map();
  if (grouped) for (const row of rows) costs.set(row.category, (costs.get(row.category) || 0) + row.cost);
  const sorted = (grouped ? categories.map(row => ({ ...row, cost: costs.get(row.category) || 0 })) : [...rows])
    .sort((a, b) => b.cost - a.cost);
  const maximum = sorted[0]?.cost || 1;
  const noun = grouped ? 'categories' : 'items';
  return <Panel title="Item consumption" extra={rows.length > 0 && <strong className="oversight-total">{rupees.format(total)} total</strong>}>
    <p className="oversight-context">{formatMonth(month)} · {consumption.scope}</p>
    {!rows.length ? <EmptyState title="No item consumption was recorded for this period."
      reason="Consumption appears after the mess records daily or monthly usage." /> : <>
      {categories.length > 0 && <Segmented aria-label="Consumption by" options={['Items', 'Categories']} value={mode}
        onChange={value => { setMode(value); setShowAll(false); }} />}
      <h3 className="oversight-subtitle">{showAll ? 'All' : `Top ${Math.min(10, sorted.length)}`} {noun} by cost</h3>
      {consumption.previousMonth && <p className="oversight-context">Price change vs {formatMonth(consumption.previousMonth)} · — No comparison</p>}
      <ul className="oversight-bars" aria-label={`${showAll ? 'All' : 'Top'} ${noun} by cost`}>
        {(showAll ? sorted : sorted.slice(0, 10)).map(row => <li key={row.key}>
          <span className="oversight-bar-label" style={{ flexWrap: 'wrap', rowGap: 2 }}>
            <span>{grouped ? row.category : row.item} <small>{grouped
              ? `${row.matched} of ${row.total} compared` : `${decimal.format(row.quantity)} ${row.unit}`}</small>
              {consumption.previousMonth && <small className="whitespace-nowrap">{grouped
                ? priceChange(row.currentCost, row.previousCost) : priceChange(row.unitPrice, row.previousPrice)}</small>}
            </span>
            <strong>{rupees.format(row.cost)} <small>{percent.format(share(row.cost, total) ?? 0)} of spend</small></strong>
          </span>
          <span className="oversight-bar-track" aria-hidden="true"><span style={{ width: `${row.cost * 100 / maximum}%` }} /></span>
        </li>)}
      </ul>
      {sorted.length > 10 && <Button type="link" onClick={() => setShowAll(value => !value)} aria-expanded={showAll}>
        {showAll ? 'Show top 10' : `Show all ${sorted.length} ${noun}`}</Button>}
    </>}
  </Panel>;
}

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

function RateBreakdown({ breakdown, month }) {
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

function FeeCollection({ fees, month, onDues, onProfile }) {
  if (!fees) return null;
  if (fees.status === 'not-generated') return <Panel title="Mess fee collection">
    <EmptyState title={`Bills for ${formatMonth(month)} haven't been generated yet.`}
      reason="Collection figures appear once the warden generates the month's mess bills." />
  </Panel>;
  const collected = share(fees.paid.amount, fees.billed.amount) ?? 0;
  return <Panel title="Mess fee collection" extra={fees.dueDate && <span className="oversight-context oversight-extra">Due {shortDate.format(new Date(fees.dueDate))}</span>}>
    <div className="oversight-collection">
      <div className="oversight-collection-head">
        <strong>{percent.format(collected)}</strong>
        <span>collected · {rupees.format(fees.paid.amount)} of {rupees.format(fees.billed.amount)}</span>
      </div>
      <div className="oversight-progress" role="progressbar" aria-label="Share of mess fees collected"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(collected * 100)}>
        <span style={{ width: `${collected * 100}%` }} />
      </div>
      <dl className="ui-facts oversight-collection-facts">
        <div><dt>Paid</dt><dd>{plural(fees.paid.count, 'bill')}</dd></div>
        <div><dt>Outstanding</dt><dd><strong>{rupees.format(fees.unpaid.amount)}</strong>&nbsp;· {plural(fees.unpaid.count, 'bill')}</dd></div>
        <div><dt>Overdue</dt><dd className={fees.overdue.count ? 'oversight-text-danger' : undefined}>
          <strong>{rupees.format(fees.overdue.amount)}</strong>&nbsp;· {plural(fees.overdue.count, 'bill')}</dd></div>
      </dl>
    </div>
    {fees.dues.length ? <>
      <h3 className="oversight-subtitle">Largest unpaid bills</h3>
      <ul className="oversight-people" aria-label="Largest unpaid bills">
        {fees.dues.slice(0, 3).map(row => <StudentRow key={row.key} row={row} kind={listKinds.dues} onProfile={onProfile} />)}
      </ul>
      {fees.dues.length > 3 && <Button type="link" className="oversight-see-all" onClick={onDues}>
        See all {plural(fees.dues.length, 'unpaid bill')} <ArrowRight size={15} aria-hidden="true" /></Button>}
    </> : <EmptyState title="Every bill is paid." reason={`All ${plural(fees.billed.count, 'bill')} for ${formatMonth(month)} are settled.`} />}
  </Panel>;
}

function MessComplaints({ complaints, month, onAll, onProfile }) {
  if (!complaints) return null;
  const urgent = complaints.open.filter(row => ['urgent', 'high'].includes(row.priority)).length;
  const shown = [...complaints.open].sort(sorters.priority).slice(0, 2);
  return <Panel title="Mess complaints" extra={complaints.open.length > 2 && <Button type="link" className="oversight-see-all" onClick={onAll}>
    See all {complaints.open.length} <ArrowRight size={15} aria-hidden="true" /></Button>}>
    <p className="oversight-context">{whole.format(complaints.open.length)} open now
      {urgent > 0 && <> (<span className="oversight-text-danger">{whole.format(urgent)} high or urgent</span>)</>}
      {' · '}{plural(complaints.raised, 'complaint')} raised in {formatMonth(month)}, {whole.format(complaints.resolved)} resolved</p>
    {shown.length ? <ul className="oversight-complaints" aria-label="Open mess complaints">
      {shown.map(row => <ComplaintRow key={row.key} row={row} onProfile={onProfile} />)}
    </ul> : <EmptyState title="No open mess complaints." reason="Every food or mess complaint has been resolved." />}
  </Panel>;
}

function LowStock({ stock }) {
  const [showAll, setShowAll] = useState(false);
  if (stock === undefined) return null;
  if (!stock) return <Panel title="Low stock"><EmptyState title="Stock levels unavailable."
    reason="This hostel has no inventory assigned, or it shares stock with hostels outside your assignment." /></Panel>;
  const shown = showAll ? stock.low : stock.low.slice(0, 5);
  return <Panel title="Low stock" extra={stock.low.length > 0 && <StatusBadge tone="warning">{plural(stock.low.length, 'item')}</StatusBadge>}>
    <p className="oversight-context">Current stock, at or below the minimum level the mess has set · {plural(stock.tracked, 'item')} tracked</p>
    {stock.low.length ? <>
      <ul className="oversight-stock" aria-label="Items at or below minimum stock">
        {shown.map(row => {
          const level = Math.min(1, row.minimum ? row.current / row.minimum : 0);
          const out = row.current <= 0;
          return <li key={row.key} className={out ? 'is-out' : level < 0.5 ? 'is-critical' : undefined}>
            <div className="oversight-stock-head">
              <span className="oversight-stock-name">{row.item}</span>
              <StatusBadge tone={out || level < 0.5 ? 'danger' : 'warning'}>{out ? 'Out of stock' : `${percent.format(level)} of minimum`}</StatusBadge>
            </div>
            <span className="oversight-stock-track" aria-hidden="true"><span style={{ width: `${level * 100}%` }} /></span>
            <span className="oversight-stock-meta">
              <span><strong>{decimal.format(row.current)} {row.unit}</strong> left · minimum {decimal.format(row.minimum)} {row.unit}</span>
              <span>{row.lastPurchase ? 'Last bought ' + dayLabel(row.lastPurchase) : 'No purchase recorded'}</span>
            </span>
          </li>;
        })}
      </ul>
      {stock.low.length > 5 && <Button type="link" className="oversight-see-all" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
        {showAll ? 'Show fewer' : `Show all ${plural(stock.low.length, 'item')}`}</Button>}
    </> : <EmptyState title={stock.tracked ? 'Every tracked item is above its minimum.' : 'No minimum stock levels are set.'}
      reason={stock.tracked ? undefined : 'Set minimum levels on stock items to get low-stock alerts here.'} />}
  </Panel>;
}

// Memoised so opening a drawer does not redraw the chart.
function RateChart({ trend }) {
  const chart = useMemo(() => ({
    data: { labels: trend.map(row => formatMonth(row.month)),
      datasets: [{ label: 'Daily rate (₹)', data: trend.map(row => row.value),
        borderColor: tokens.color.primary, backgroundColor: tokens.color.primary, pointRadius: 4, tension: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } },
      scales: { y: { title: { display: true, text: '₹ per resident per day' } } } },
  }), [trend]);
  return <div className="oversight-chart oversight-chart-small">
    <Line role="img" aria-label="Mess rate trend in rupees per resident per day" data={chart.data} options={chart.options} />
  </div>;
}

function MessOverview({ data, scopeLabel, onSelectHostel, onProfile }) {
  const [detail, setDetail] = useState(null);
  if (data.status === 'all-hostels') return <HostelRates data={data} onSelectHostel={onSelectHostel} />;
  if (data.status === 'select-hostel') return <Card><EmptyState title="Choose a hostel to view its mess reports." /></Card>;
  const { rate, trend = [], consumption, month, fees, complaints, stock, breakdown } = data;
  const previous = trend.find(row => row.month === shiftMonth(month, -1));
  const collected = fees?.status === 'generated' ? share(fees.paid.amount, fees.billed.amount) : null;
  const urgent = complaints?.open.filter(row => ['urgent', 'high'].includes(row.priority)).length || 0;
  const drawerRows = detail === 'dues' ? fees?.dues : complaints?.open;
  return <>
    <section className="oversight-metrics oversight-mess-summary" aria-label="Mess summary">
      {rate ? <Metric opensDialog icon={Utensils} title="Daily rate" value={rupees.format(rate.value)}
        context={`Per resident per day · ${rate.source}`}
        trend={<Trend current={rate.value} previous={previous?.value} label="vs last month" lowerIsBetter
          format={value => rupees.format(Math.abs(value))} />} />
        : <Metric opensDialog icon={Utensils} title="Daily rate" value="—" quiet context="Not calculated yet" />}
      {fees && <Metric opensDialog icon={IndianRupee} title="Fees collected"
        value={collected == null ? '—' : percent.format(collected)} quiet={collected == null}
        tone={fees.overdue?.count ? 'warning' : 'neutral'}
        context={collected == null ? 'Bills not generated yet' : fees.unpaid.count
          ? `${rupees.format(fees.unpaid.amount)} outstanding · ${plural(fees.unpaid.count, 'bill')}` : 'Every bill is paid'}
        onClick={fees.dues?.length ? () => setDetail('dues') : undefined} />}
      {stock !== undefined && <Metric opensDialog icon={PackageX} title="Low stock items" value={stock ? whole.format(stock.low.length) : '—'}
        quiet={!stock} tone={stock?.low.length ? 'warning' : 'neutral'}
        context={!stock ? 'Stock unavailable' : stock.low.length ? 'At or below minimum level' : 'All items above minimum'} />}
      {complaints && <Metric opensDialog icon={MessageSquare} title="Open mess complaints" value={whole.format(complaints.open.length)}
        tone={urgent ? 'warning' : 'neutral'}
        context={urgent ? `${whole.format(urgent)} high or urgent` : `${plural(complaints.raised, 'complaint')} raised in ${formatMonth(month)}`}
        onClick={complaints.open.length ? () => setDetail('messComplaints') : undefined} />}
    </section>
    {!rate && <Alert showIcon type="info" title="Daily rate unavailable"
      description={`There is no reportable rate for this scope in ${formatMonth(month)}. Rates appear once the month's mess statement is calculated.`} />}
    {rate && <div className={trend.length > 1 ? 'oversight-mess-grid' : 'oversight-rate-single'}>
      <RateBreakdown breakdown={breakdown} month={month} />
      {trend.length > 1 ? <Panel title="Daily rate history">
        <p className="oversight-context">{rate.scope}{trend.length < 4 && ` · ${plural(trend.length, 'comparable month')} available`}</p>
        <RateChart trend={trend} />
        <DataTable label="Comparable daily rates" rows={trend.map(row => ({ ...row, key: row.month }))} columns={[
          { key: 'month', label: 'Month', render: row => formatMonth(row.month) },
          { key: 'value', label: 'Daily rate', numeric: true, render: row => rupees.format(row.value) },
        ]} />
      </Panel> : <p className="oversight-context mt-2">Daily rate history will appear when two months are available.</p>}
    </div>}
    <FeeCollection fees={fees} month={month} onDues={() => setDetail('dues')} onProfile={onProfile} />
    <div className="oversight-mess-grid">
      <MessComplaints complaints={complaints} month={month} onAll={() => setDetail('messComplaints')} onProfile={onProfile} />
      <LowStock stock={stock} />
    </div>
    <Consumption consumption={consumption} month={month} />
    <DetailDrawer kind={detail && listKinds[detail]} rows={drawerRows || []} scopeLabel={scopeLabel}
      onClose={() => setDetail(null)} onProfile={onProfile} />
  </>;
}

/* ------------------------------ Students ------------------------------ */

const quickViews = [
  { value: 'all', label: 'All residents' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'late', label: 'Frequently late' },
  { value: 'unmarked', label: 'Unmarked today' },
];
const quickViewNotes = {
  late: 'Residents with two or more late returns in the last 30 days.',
  unmarked: 'Residents with no hostel attendance mark today.',
};

function Students({ result, params, change, reportQuery, scopeLabel, search, onSearch, onProfile }) {
  const { can } = usePermissions();
  const data = result.data;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [pagination, setPagination] = useState({});
  const pageSize = 25;
  const page = pagination.query === reportQuery ? pagination.page : 1;
  const cohortFilters = ['cohortCollege', 'cohortHostel'].filter(field => params.has(field));
  const quickView = params.get('flag') || (params.get('status') === 'suspended' ? 'suspended' : 'all');
  const searching = search !== (params.get('q') || '');
  const exportReport = async () => {
    setExporting(true);
    setExportError('');
    try {
      const { data: csv } = await api.get('/oversight/students/export?' + reportQuery, { responseType: 'blob' });
      const url = URL.createObjectURL(csv);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'student-report.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError('The report could not be downloaded. Check your access and try again.');
    } finally {
      setExporting(false);
    }
  };
  const exportBlocked = !data?.rows.length ? 'There are no residents to export for these filters.'
    : searching ? 'Wait for the search to finish before downloading.' : '';
  return <Panel title="Resident directory">
    <Segmented className="oversight-quick-views" aria-label="Quick views" value={quickView} options={quickViews}
      onChange={value => change({ flag: ['late', 'unmarked'].includes(value) ? value : null, status: value === 'suspended' ? 'suspended' : null })} />
    {quickViewNotes[quickView] && <p className="oversight-context">{quickViewNotes[quickView]}</p>}
    <div className="oversight-filters oversight-directory-filters">
      <label><span>Search</span><Input allowClear prefix={<Search size={15} aria-hidden="true" />}
        value={search} onChange={event => onSearch(event.target.value)} placeholder="Name or roll number" /></label>
      {['department', 'batch'].map(field => <label key={field}><span>{cohorts[field][0]}</span>
        <Select aria-label={cohorts[field][0]} placeholder={'All ' + field + (field === 'batch' ? 'es' : 's')}
          allowClear value={params.get(field) ?? undefined} onChange={value => change({ [field]: value })}
          options={(data?.groups[field] || []).map(row => ({ value: row.key, label: row.label }))} />
      </label>)}
      <label><span>Enrollment</span>
        <Select aria-label="Enrollment" placeholder="Any status" allowClear value={params.get('status') ?? undefined}
          onChange={value => change({ status: value })}
          options={[{ value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }]} />
      </label>
    </div>
    <div className="oversight-list-meta">
      <span role="status">{data ? plural(data.rows.length, 'resident') + ' · ' : ''}{scopeLabel}</span>
      {can('oversight-students', 'export') && <Tooltip title={exportBlocked}>
        <span><Button loading={exporting} disabled={Boolean(exportBlocked)}
          onClick={exportReport} icon={<Download size={16} aria-hidden="true" />}>Download filtered CSV</Button></span>
      </Tooltip>}
    </div>
    {cohortFilters.length > 0 && <div className="oversight-applied">
      {cohortFilters.map(field => <Tag key={field}>{field === 'cohortCollege' ? params.get(field).toUpperCase()
        : data?.rows[0]?.hostel || 'Selected hostel cohort'}</Tag>)}
      <Button type="link" onClick={() => change(Object.fromEntries(cohortFilters.map(field => [field, null])))}>Clear cohort filters</Button>
    </div>}
    {exportError && <Alert showIcon type="error" title={exportError} />}
    <ReportState result={result}>{report => <><DataTable label="Residents" rows={report.rows.slice((page - 1) * pageSize, page * pageSize)}
      empty="No residents match these filters." emptyReason="Clear a filter or choose a different quick view."
      columns={[
        { key: 'name', label: 'Student', render: row => <button type="button" className="oversight-text-button" onClick={() => onProfile(row)}>
          {row.name}<small>{row.roll || 'Roll number unavailable'}</small>
        </button> },
        { key: 'hostel', label: 'Hostel', render: row => <>{row.hostel}<small>{row.college.toUpperCase()}</small></> },
        { key: 'department', label: 'Department' },
        { key: 'batch', label: 'Batch' },
        { key: 'status', label: 'Enrollment', render: row => <Tag color={row.status === 'suspended' ? 'orange' : 'green'}>{labelStatus(row.status)}</Tag> },
      ]} />
      {report.rows.length > pageSize && <Pagination className="oversight-list-pages" aria-label="Resident pages"
        current={page} pageSize={pageSize} total={report.rows.length} showSizeChanger={false}
        onChange={value => setPagination({ query: reportQuery, page: value })} />}
    </>}</ReportState>
  </Panel>;
}

/* ------------------------------ Workspace ------------------------------ */

const sectionIcons = { today: CalendarDays, hostel: Building2, academics: GraduationCap, mess: Utensils, students: Users };

function ScopeBar({ role, title, description, section, scope, college, hostel, hostelName, date, month, today, result,
  updateScope, change, scopeQuery }) {
  const { can } = usePermissions();
  const SectionIcon = sectionIcons[section];
  const asOf = result.data?.asOf ? new Date(result.data.asOf) : result.loadedAt;
  const chips = [
    college && scope.colleges.length > 1 && { key: 'college', label: college.toUpperCase(), clear: () => updateScope({ college: null }) },
    hostel && scope.hostels.length > 1 && { key: 'hostel', label: hostelName, clear: () => updateScope({ hostel: null }) },
  ].filter(Boolean);
  return <header className="oversight-bar">
    <div className="oversight-bar-row">
      <div className="oversight-bar-title">
        <span className="oversight-bar-icon"><SectionIcon size={20} aria-hidden="true" /></span>
        <div>
          <span className="oversight-role">{roleLabels[role]}</span>
          <div className="oversight-title-line"><h1>{title}</h1>
            <Tooltip title={description}><span className="oversight-help" tabIndex={0} role="note" aria-label={description}>
              <Info size={16} aria-hidden="true" /></span></Tooltip></div>
        </div>
      </div>
      <div className="oversight-bar-controls">
        {scope.colleges.length > 1 && <Select aria-label="College" value={college} onChange={value => updateScope({ college: value || null })}
          options={[{ value: '', label: 'All assigned colleges' }, ...scope.colleges.map(value => ({ value, label: value.toUpperCase() }))]} />}
        {scope.hostels.length > 1 && <Select aria-label="Hostel" value={hostel} onChange={value => updateScope({ hostel: value || null })}
          options={[{ value: '', label: 'All assigned hostels' }, ...scope.hostels.map(option => ({ value: String(option.id), label: option.name }))]} />}
        {(section === 'mess' || section === 'academics') && <MonthStringSelector aria-label="Reporting month" max={today.slice(0, 7)}
          min="2000-01" value={month} onChange={value => change({ month: value })} />}
        {section === 'hostel' && <DayControl value={date} max={today} onChange={value => change({ date: value === today ? null : value })} />}
        <span className="oversight-freshness">
          {asOf && !result.loading && <>Updated {clock.format(asOf)}</>}
          <Button type="text" size="small" aria-label="Refresh report" loading={result.loading}
            icon={!result.loading && <RefreshCw size={15} aria-hidden="true" />} onClick={result.retry} />
        </span>
      </div>
    </div>
    {(chips.length > 0 || (can('oversight-students') && section !== 'students')) && <div className="oversight-bar-chips">
      {chips.map(chip => <span key={chip.key} className="oversight-chip">{chip.label}
        <button type="button" aria-label={'Remove ' + chip.label + ' filter'} onClick={chip.clear}><X size={13} aria-hidden="true" /></button></span>)}
      {can('oversight-students') && section !== 'students' && <Link className="oversight-directory-link"
        to={'/students-and-reports' + (scopeQuery ? '?' + scopeQuery : '')}><Users size={15} aria-hidden="true" />
        View residents <ArrowRight size={15} aria-hidden="true" /></Link>}
    </div>}
  </header>;
}

function ScopedWorkspace({ role, scope }) {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') || '');
  const [group, setGroup] = useState(role === 'principal' ? 'college' : 'hostelId');
  const [profile, setProfile] = useState(null);
  const path = pathname.split('/')[1];
  const [section, title, description] = pages[path] || pages['hostel-overview'];
  const college = params.get('college') || '';
  const hostel = params.get('hostel') || (scope.hostels.length === 1 ? String(scope.hostels[0].id) : '');
  const hostelName = scope.hostels.find(option => String(option.id) === hostel)?.name;
  const scopeLabel = [college ? college.toUpperCase() : scope.colleges.map(value => value.toUpperCase()).join(' + '),
    hostelName || 'All assigned hostels'].join(' · ');
  const today = localDate.format(new Date());
  const date = section === 'today' ? today : params.get('date') || today;
  const month = params.get('month') || today.slice(0, 7);
  const relevant = [college && ['college', college], hostel && ['hostel', hostel]].filter(Boolean);
  const scopeQuery = new URLSearchParams(relevant).toString();
  const reportParams = new URLSearchParams(relevant);
  if (section === 'hostel' || section === 'today') reportParams.set('date', date);
  if (section === 'mess' || section === 'academics') reportParams.set('month', month);
  if (section === 'students') {
    for (const field of ['q', 'department', 'batch', 'cohortCollege', 'cohortHostel', 'status', 'flag']) {
      if (params.has(field)) reportParams.set(field, params.get(field));
    }
  }
  const reportQuery = reportParams.toString();
  const { can } = usePermissions();
  const result = useReport('/oversight/' + (section === 'today' ? 'hostel' : section), reportQuery);
  const change = (fields, options = {}) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(fields)) {
      if (value == null || (value === '' && !['department', 'batch'].includes(key))) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, options);
  };
  const updateScope = fields => change({ department: null, batch: null, cohortCollege: null, cohortHostel: null, ...fields });
  const openProfile = can('oversight-students') ? setProfile : undefined;
  const submittedSearch = params.get('q') || '';
  useEffect(() => {
    setSearch(submittedSearch);
  }, [submittedSearch]);
  useEffect(() => {
    if (section !== 'students' || search === submittedSearch) return;
    const timer = window.setTimeout(() => {
      setParams(previous => {
        const next = new URLSearchParams(previous);
        if (search) next.set('q', search);
        else next.delete('q');
        return next;
      }, { replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, submittedSearch, section, setParams]);
  return <>
    <ScopeBar role={role} title={title} description={description} section={section} scope={scope} college={college}
      hostel={hostel} hostelName={hostelName} date={date} month={month} today={today} result={result}
      updateScope={updateScope} change={change} scopeQuery={scopeQuery} />
    {section === 'students' ? <Students key={scopeQuery} result={result} params={params} change={change}
      reportQuery={reportQuery} scopeLabel={scopeLabel} search={search} onSearch={setSearch} onProfile={setProfile} />
      : <ReportState result={result}>{data => {
        if (section === 'today') return <TodayQueue data={data} scopeLabel={scopeLabel} onProfile={openProfile} />;
        if (section === 'hostel') return <HostelOverview data={data} scopeLabel={scopeLabel} today={today} onProfile={openProfile}
          onPickDate={value => change({ date: value === today ? null : value })} />;
        if (section === 'mess') return <MessOverview data={data} scopeLabel={scopeLabel} onProfile={openProfile}
          onSelectHostel={id => updateScope({ hostel: String(id) })} />;
        return <Academics data={data} params={new URLSearchParams(scopeQuery)} group={group} setGroup={setGroup} scopeLabel={scopeLabel} />;
      }}</ReportState>}
    <StudentProfileDrawer row={profile} scopeQuery={scopeQuery} onClose={() => setProfile(null)} />
  </>;
}

export default function OversightWorkspace({ role }) {
  const scope = useReport('/oversight/scope');
  return <section className="oversight-workspace">
    <ReportState result={scope}>{data => <ScopedWorkspace role={role} scope={data} />}</ReportState>
  </section>;
}
