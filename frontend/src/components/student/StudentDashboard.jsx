import MomentMonthSelector from '../common/MomentMonthSelector';
import StudentExitRequests from './StudentExitRequests';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';
import { Link } from 'react-router-dom';
import { usePermissions } from '../../context/PermissionContext';
import { screenForView } from '../../../../shared/permissions.js';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Button, Skeleton, Tag } from 'antd';
import Alert from '../common/WorkspaceAlert';
import {
  ArrowUpRight, Bed, CalendarDays, ChevronLeft, ChevronRight, Clock, CreditCard,
  FileText, Home, LayoutGrid, LogOut, Receipt, RefreshCw, Utensils,
} from 'lucide-react';
import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS, CategoryScale, LinearScale, 
  BarElement, Title as ChartTitle, Tooltip as ChartTooltip, Legend
} from 'chart.js';
import moment from 'moment';
import { outpassAPI, studentAPI } from '../../services/api';

ChartJS.register(CategoryScale, LinearScale, BarElement, ChartTitle, ChartTooltip, Legend);

const chartOptions = {
  maintainAspectRatio: false,
  plugins: { legend: { display: false } },
  scales: {
    x: { grid: { display: false } },
    y: { beginAtZero: true, grid: { color: '#e7eef7' } },
  },
};

const attendanceOptions = {
  ...chartOptions,
  plugins: { legend: { position: 'bottom' } },
  scales: { ...chartOptions.scales, y: { ...chartOptions.scales.y, ticks: { precision: 0 } } },
};

const attendanceStatuses = { P: 'Present', A: 'Absent', OD: 'On duty' };
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const StudentDashboard = () => {
  const { can } = usePermissions();
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [pass, setPass] = useState({ pending: true });
  const canViewPass = can(screenForView('outpass', 'student'));
  const [loading, setLoading] = useState(true);
  const [chartLoading, setChartLoading] = useState(true);
  const [heatmapLoading, setHeatmapLoading] = useState(true);
  const [heatmapError, setHeatmapError] = useState(false);
  
  const [messExpenseChartData, setMessExpenseChartData] = useState(null);
  const [attendanceChartData, setAttendanceChartData] = useState(null);
  const [attendanceHeatmapData, setAttendanceHeatmapData] = useState([]);

  // Independent Navigators
  const [selectedYear, setSelectedYear] = useState(moment().year());
  const [selectedMonth, setSelectedMonth] = useState(moment().month() + 1);

  /* -------- NAVIGATION HANDLERS -------- */
  const changeYear = (offset) => setSelectedYear(prev => prev + offset);

  /* -------- DATA FETCHING -------- */
  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setProfileError('');
    try {
      const p = await studentAPI.getProfile();
      setProfile(p.data.data);
    } catch (e) {
      setProfileError(e.message || 'Could not load your hostel details.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchChartData = useCallback(async () => {
    setChartLoading(true);
    try {
      const [messRes, attRes] = await Promise.all([
        studentAPI.getMonthlyMessExpensesChart(),
        studentAPI.getMonthlyAttendanceChart()
      ]);
      
      const expenses = Array(12).fill(0).map((_, i) => {
        const hit = messRes.data.data?.find(d => d.year === selectedYear && d.month === i + 1);
        return hit ? Number(hit.total_amount) : 0;
      });

      setMessExpenseChartData({
        labels: moment.monthsShort(),
        datasets: [{
          label: 'Mess Bill (₹)',
          data: expenses,
          backgroundColor: '#2563eb',
          borderRadius: 8,
        }]
      });

      const present = Array(12).fill(0);
      const absent = Array(12).fill(0);
      attRes.data.data?.forEach(d => {
        if(d.year === selectedYear) {
          present[d.month - 1] = d.present_days;
          absent[d.month - 1] = d.absent_days;
        }
      });

      setAttendanceChartData({
        labels: moment.monthsShort(),
        datasets: [
          { label: 'Present', data: present, backgroundColor: '#10b981' },
          { label: 'Absent', data: absent, backgroundColor: '#f43f5e' }
        ]
      });
    } catch {
      setMessExpenseChartData(null);
      setAttendanceChartData(null);
    } finally {
      setChartLoading(false);
    }
  }, [selectedYear]);

  const fetchHeatmap = useCallback(async () => {
    setHeatmapLoading(true);
    setHeatmapError(false);
    try {
      const start = moment().year(selectedYear).month(selectedMonth - 1).startOf('month').format('YYYY-MM-DD');
      const end = moment(start).endOf('month').format('YYYY-MM-DD');
      const res = await studentAPI.getMyAttendance({ from_date: start, to_date: end });
      setAttendanceHeatmapData(res.data.data || []);
    } catch {
      setHeatmapError(true);
    } finally {
      setHeatmapLoading(false);
    }
  }, [selectedYear, selectedMonth]);

  useEffect(() => { fetchDashboardData(); }, [fetchDashboardData]);
  useEffect(() => {
    if (!canViewPass) return;
    let active = true;
    outpassAPI.getCurrentOutpass().then(response => {
      if (active) setPass({ data: response.data.data });
    }).catch(() => {
      if (active) setPass({ error: true });
    });
    return () => { active = false; };
  }, [canViewPass]);
  useEffect(() => { fetchChartData(); }, [fetchChartData]);
  useEffect(() => { fetchHeatmap(); }, [fetchHeatmap]);

  const heatmapDays = useMemo(() => {
    const firstDay = moment().year(selectedYear).month(selectedMonth - 1).startOf('month');
    const start = firstDay.clone().startOf('week');
    const end = firstDay.clone().endOf('month').endOf('week');
    const days = [];
    let curr = start.clone();
    
    const attMap = new Map(attendanceHeatmapData.map(d => [moment(d.date).format('YYYY-MM-DD'), d.status]));

    while (curr.isBefore(end) || curr.isSame(end)) {
      days.push({
        date: curr.clone(),
        isCurrentMonth: curr.month() === firstDay.month(),
        status: attMap.get(curr.format('YYYY-MM-DD'))
      });
      curr.add(1, 'day');
    }
    return days;
  }, [selectedYear, selectedMonth, attendanceHeatmapData]);

  const metrics = [
    { label: 'Hostel', value: profile?.Hostel?.name || '—', icon: Home },
    { label: 'Allotted room', value: profile?.tbl_RoomAllotments?.[0]?.HostelRoom?.room_number || '—', icon: Bed },
    { label: 'Annual fee reminder', value: Number(profile?.Hostel?.show_fee_reminder) === 1 ? 'Active' : 'Off', icon: Receipt },
  ];
  const passStatus = pass.pending ? 'Loading' : pass.error ? 'Status unavailable' :
    ({ pending: 'Awaiting approval', approved: 'Approved', outside: 'Checked out' }[pass.data?.status] || 'No active pass');
  const shortcuts = [
    { label: 'Apply for leave', icon: CalendarDays, view: 'apply-leave' },
    { label: 'Track leave requests', icon: Clock, view: 'my-leaves' },
    { label: 'Complaints', icon: FileText, view: 'submit-complaint' },
    { label: 'Mess reductions', icon: Receipt, view: 'day-reduction' },
    { label: 'Additional food', icon: Utensils, view: 'food-order' },
    { label: 'Fees and payments', icon: CreditCard, view: 'hfee' },
    { label: 'Gate pass', icon: LogOut, view: 'outpass', detail: passStatus },
  ].filter(({ view }) => can(screenForView(view, 'student')));

  return (
    <section className="student-dashboard">
      <WorkspaceContextHeader
        headingAs="h1"
        title="Student Overview"
        description={profile?.userName}
        actions={<Button icon={<RefreshCw size={16} />} loading={loading} onClick={fetchDashboardData}>Refresh</Button>}
      />

      <StudentExitRequests summary />
      {profileError && <Alert showIcon type="error" title="Could not load your hostel details" description={profileError} />}

      <dl className="student-metrics" aria-label="Hostel details" aria-busy={loading}>
        {metrics.map(({ label, value, icon: Icon }) => (
          <div className="student-panel student-metric" key={label}>
            <dt><Icon size={17} aria-hidden="true" />{label}</dt>
            <dd>{loading ? <Skeleton.Input active size="small" /> : profileError ? '—' : value}</dd>
          </div>
        ))}
      </dl>

      {shortcuts.length > 0 && (
        <section className="student-panel student-panel-padded" aria-labelledby="student-services-title">
          <div className="student-panel-heading"><h2 id="student-services-title">Hostel services</h2></div>
          <ul className="student-shortcuts">
            {shortcuts.map(({ label, icon: Icon, view, detail }) => (
              <li key={view}>
                <Link to={'/' + view}>
                  <span className="student-shortcut-icon"><Icon size={18} aria-hidden="true" /></span>
                  <span className="student-shortcut-text">{label}{detail && <> <small>{detail}</small></>}</span>
                  <ArrowUpRight className="student-shortcut-arrow" size={15} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="student-overview">
        <section className="student-panel student-panel-padded">
          <div className="student-panel-heading">
            <h2><CreditCard size={17} aria-hidden="true" />Mess expenses</h2>
            <div className="student-year-picker" aria-label="Mess expense year" role="group">
              <Button type="text" size="small" aria-label="Previous year" icon={<ChevronLeft size={16} />} onClick={() => changeYear(-1)} />
              <strong aria-live="polite">{selectedYear}</strong>
              <Button type="text" size="small" aria-label="Next year" icon={<ChevronRight size={16} />} onClick={() => changeYear(1)} />
            </div>
          </div>
          {chartLoading ? <Skeleton active paragraph={{ rows: 5 }} /> : messExpenseChartData ? (
            <div className="student-chart">
              <Bar role="img" aria-label={`Monthly mess expenses for ${selectedYear}`} data={messExpenseChartData} options={chartOptions} />
            </div>
          ) : <Alert showIcon type="warning" title="Mess expenses are unavailable." />}
        </section>

        <section className="student-panel student-panel-padded">
          <div className="student-panel-heading">
            <h2><LayoutGrid size={17} aria-hidden="true" />Monthly attendance</h2>
            <MomentMonthSelector aria-label="Attendance month"
              value={moment({ year: selectedYear, month: selectedMonth - 1, date: 1 })}
              onChange={month => { setSelectedYear(month.year()); setSelectedMonth(month.month() + 1); }} />
          </div>
          {heatmapLoading ? <Skeleton active paragraph={{ rows: 4 }} /> : heatmapError ? (
            <Alert showIcon type="warning" title="Monthly attendance is unavailable." />
          ) : (
            <>
              <div className="student-calendar">
                {weekdays.map(day => <span className="student-calendar-weekday" key={day}>{day}</span>)}
                {heatmapDays.map(({ date, isCurrentMonth, status }) => {
                  const label = attendanceStatuses[status] || 'No record';
                  return <span
                    className="student-calendar-day"
                    data-status={isCurrentMonth ? status : undefined}
                    data-outside-month={!isCurrentMonth}
                    key={date.format('YYYY-MM-DD')}
                    role={isCurrentMonth ? 'img' : undefined}
                    aria-hidden={!isCurrentMonth}
                    aria-label={isCurrentMonth ? `${date.format('D MMMM YYYY')}, ${label}` : undefined}
                    title={isCurrentMonth ? label : undefined}
                  >{date.date()}</span>;
                })}
              </div>
              <div className="student-calendar-legend" aria-label="Attendance legend">
                {Object.entries(attendanceStatuses).map(([status, label]) => (
                  <Tag key={status} className="student-attendance-tag" data-status={status}>{label}</Tag>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <section className="student-panel student-panel-padded">
        <div className="student-panel-heading">
          <h2><CalendarDays size={17} aria-hidden="true" />Yearly attendance</h2>
          <span className="student-panel-meta">{selectedYear}</span>
        </div>
        {chartLoading ? <Skeleton active paragraph={{ rows: 4 }} /> : attendanceChartData ? (
          <div className="student-chart">
            <Bar role="img" aria-label={`Monthly present and absent days for ${selectedYear}`} data={attendanceChartData} options={attendanceOptions} />
          </div>
        ) : <Alert showIcon type="warning" title="Yearly attendance is unavailable." />}
      </section>
    </section>
  );
};

export default StudentDashboard;
