import React, { useEffect, useMemo, useState } from 'react';
import { Button, Spin, Tag } from 'antd';
import { BarChart3, Calendar, Clock, Package, Soup } from 'lucide-react';
import { screenForView } from '../../../../shared/permissions.js';
import { usePermissions } from '../../context/PermissionContext';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import { ScopeAnchor } from '../common/WorkspaceScope';
import { MessEmpty, MessMetric, MessPageHeader } from './MessPageDesign';
import { messAPI, menuPlanningAPI } from '../../services/api';
import moment from 'moment';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title as ChartTitle,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';

ChartJS.register(CategoryScale, LinearScale, BarElement, ChartTitle, Tooltip, Legend);

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false } },
};

const stockChartOptions = {
  ...chartOptions,
  indexAxis: 'y',
  elements: { bar: { backgroundColor: '#5aadb2', borderRadius: 5, borderSkipped: false } },
  datasets: { bar: { maxBarThickness: 8 } },
  scales: {
    x: { beginAtZero: true, grid: { display: false }, ticks: { color: '#526780', font: { size: 10 } } },
    y: {
      grid: { display: false },
      border: { display: false },
      ticks: {
        color: '#526780',
        font: { size: 10 },
        callback(value) {
          const label = String(this.getLabelForValue(value));
          const limit = Math.max(12, Math.floor(this.chart.width / 16));
          return label.length > limit ? `${label.slice(0, limit - 1)}…` : label;
        },
      },
    },
  },
};

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const mealTime = time => time ? moment(time, ['HH:mm:ss', 'HH:mm']).format('h:mm a') : '—';

const MessDashboard = ({ setCurrentView }) => {
  const { can } = usePermissions();
  const staff = useStaffWorkspace();
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [todayMenus, setTodayMenus] = useState([]);
  const [menusLoading, setMenusLoading] = useState(true);
  const [specialOrders, setSpecialOrders] = useState([]);
  const [monthlyExpensesData, setMonthlyExpensesData] = useState(null);
  const [itemStockData, setItemStockData] = useState(null);
  const [chartsLoading, setChartsLoading] = useState(true);

  useEffect(() => {
    fetchDashboardData();
    fetchTodayMenus();
    fetchSpecialOrders();
    fetchChartData();
  }, []);

  const fetchDashboardData = async () => {
    try {
      const response = await messAPI.getMessDashboardStats();
      setDashboardData(response.data.data);
    } catch (error) { console.error(error); } finally { setLoading(false); }
  };

  const fetchTodayMenus = async () => {
    setMenusLoading(true);
    try {
      const today = moment().format('YYYY-MM-DD');
      const hostels = (await menuPlanningAPI.hostels()).data.data;
      const rows = await Promise.all(hostels.map(async hostel => {
        const hostelId = hostel.inventory_id ? undefined : hostel.id;
        const daily = (await menuPlanningAPI.day(hostelId, today)).data.data;
        if (daily.some(meal => meal.plan_id || meal.configured)) return daily.filter(meal => meal.configured && meal.status !== 'skipped').map(meal => ({
          id: `${hostel.id}:${meal.slot_key}`, meal_time: meal.slot.category, meal_label: meal.slot.label, time: meal.slot.time,
          Menu: { name: meal.dishes }, estimated_servings: meal.expected_count, status: meal.status, weekly: true, total_cost: meal.total_cost,
          hostel_name: hostel.name
        }));
        const legacy = await messAPI.getMenuSchedule({ hostel_id: hostelId, start_date: today, end_date: today });
        return (legacy.data.data || []).filter(meal => meal.status !== 'cancelled');
      }));
      setTodayMenus(rows.flat());
    } catch (error) { console.error(error); } finally { setMenusLoading(false); }
  };

  const fetchSpecialOrders = async () => {
    try {
      const today = moment().format('YYYY-MM-DD');
      const response = await messAPI.getFoodOrders({ from_date: today, to_date: today, status: 'pending,confirmed,preparing' });
      setSpecialOrders(response.data.data || []);
    } catch (error) { console.error(error); }
  };

  const fetchChartData = async () => {
    setChartsLoading(true);
    try {
      const currentMonth = moment().month() + 1;
      const currentYear = moment().year();
      const [expenses, stock] = await Promise.all([
        messAPI.getMonthlyExpensesChartData({ month: currentMonth, year: currentYear }),
        messAPI.getItemStockChartData(),
      ]);
      setMonthlyExpensesData(expenses.data.data);
      setItemStockData(stock.data.data);
    } catch (error) { console.error(error); } finally { setChartsLoading(false); }
  };

  const upcomingMenu = useMemo(() => {
    const weekly = todayMenus.filter(meal => meal.weekly && meal.status === 'planned');
    if (todayMenus.some(meal => meal.weekly)) return weekly.filter(meal => meal.time >= moment().format('HH:mm')).sort((a, b) => a.time.localeCompare(b.time))[0];
    const hour = moment().hour();
    let next = 'breakfast';
    if (hour < 10) next = 'breakfast';
    else if (hour < 15) next = 'lunch';
    else if (hour < 18) next = 'snacks';
    else next = 'dinner';
    return todayMenus.find(m => m.meal_time === next);
  }, [todayMenus]);

  const metrics = [
    { label: 'Ingredient templates', value: dashboardData?.totalMenus, view: 'menu-templates' },
    { label: 'Meals today', value: todayMenus.length, view: 'menus' },
    { label: 'Additional food orders', value: specialOrders.length, view: 'food-orders-dashboard' },
    { label: 'Low stock', value: dashboardData?.lowStockCount, view: 'inventory', warning: dashboardData?.lowStockCount > 0 },
  ];
  const actions = [
    ['Weekly Plan', 'weekly-menu'],
    ["Today's Menu", 'menus'],
    ['Additional Food Orders', 'food-orders-dashboard'],
    ['Billing/Fees', 'mess-fee'],
    ['Daily Rate', 'daily-rate-report'],
  ].filter(([, view]) => can(screenForView(view, 'mess')));
  const expenseValues = (monthlyExpensesData?.datasets?.[0]?.data || []).map(Number);
  const expenseScale = Math.max(0, ...expenseValues.map(Math.abs));

  return (
    <section className="mess-design mess-overview">
      <MessPageHeader overview title="Mess Overview" description={moment().format('dddd, D MMMM YYYY')}>
        {staff && (
          <div className="mess-overview-scope">
            <ScopeAnchor />
          </div>
        )}
      </MessPageHeader>

      <div className="mess-grid mess-grid-metrics">
        {metrics.map(({ label, value, view, warning }) => (
          <MessMetric key={view} label={label} warning={warning} value={loading ? <Spin size="small" /> : value ?? '—'}>
            <Button onClick={() => setCurrentView(view)}>View Details</Button>
          </MessMetric>
        ))}
      </div>

      <div className="mess-grid mess-grid-pair">
        <section className="mess-panel mess-overview-panel">
          <div className="mess-panel-heading">
            <h2><Calendar size={17} aria-hidden="true" /> Today's Meal Plan</h2>
            <Button onClick={() => setCurrentView('menus')}>Today's Menu</Button>
          </div>
          {menusLoading ? <div className="mess-empty"><Spin /></div> : todayMenus.length ? (
            <ul className="mess-today-meals" aria-label="Today's meal schedule">
              {todayMenus.map(item => (
                <li key={item.id}>
                  <strong>{item.meal_label || item.meal_time}</strong>
                  <span>{mealTime(item.time)}</span>
                  <div>
                    {item.Menu?.name}
                    <small>
                      {item.estimated_servings ?? 0} expected
                      {item.weekly ? ` · ${item.hostel_name} · ${item.status === 'served' ? 'Consumption recorded' : 'Planned'}` : ` · ${rupees.format(item.cost_per_serving || 0)} per serving`}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          ) : <MessEmpty icon={Soup} title="No meals scheduled for today" />}
        </section>
        <section className="mess-panel mess-overview-panel">
          <div className="mess-panel-heading"><h2><Clock size={17} aria-hidden="true" /> Live: Next Meal</h2></div>
          {menusLoading ? <div className="mess-empty"><Spin /></div> : upcomingMenu ? (
            <div className="mess-next-meal">
              <div className="mess-panel-heading">
                <Tag color="blue" variant="filled">Next up</Tag>
              </div>
              <h3>{upcomingMenu.meal_label || upcomingMenu.meal_time}{upcomingMenu.time && ` · ${mealTime(upcomingMenu.time)}`}</h3>
              <p>{upcomingMenu.Menu?.name}</p>
              <dl>
                <div><dt>Scheduled servings</dt><dd>{upcomingMenu.estimated_servings}</dd></div>
                {!upcomingMenu.weekly && <div><dt>Allocated budget</dt><dd>{rupees.format(upcomingMenu.total_cost || 0)}</dd></div>}
              </dl>
              <Button type="primary" onClick={() => setCurrentView('menus')}>Menu Management</Button>
            </div>
          ) : <MessEmpty icon={Soup} title="Kitchen is closed" />}
        </section>
      </div>

      <div className="mess-grid mess-grid-pair">
        <section className="mess-panel mess-overview-panel">
          <div className="mess-panel-heading"><h2>Monthly Expense Trends</h2></div>
          <div className="mess-chart">
            {chartsLoading ? <div className="mess-empty"><Spin /></div> :
              expenseScale > 0 ? (
                <div className="mess-expense-chart">
                  <strong>{moment().format('MMMM YYYY')} expenses</strong>
                  <ul aria-label="Expenses by category">
                    {expenseValues.map((amount, index) => (
                      <li key={index}>
                        <span>{monthlyExpensesData.labels[index]}</span>
                        <div className="mess-expense-track" aria-hidden="true"><div style={{ width: `${Math.abs(amount) / expenseScale * 100}%` }} /></div>
                        <strong>{rupees.format(amount)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : <MessEmpty icon={BarChart3} title="No expense data to show" />}
          </div>
        </section>
        <section className="mess-panel mess-overview-panel">
          <div className="mess-panel-heading"><h2>Stock Inventory Status</h2></div>
          <div className="mess-chart">
            {chartsLoading ? <div className="mess-empty"><Spin /></div> : itemStockData?.labels?.length ? (
              <Bar aria-label="Stock inventory status" data={itemStockData} options={stockChartOptions} />
            ) : <MessEmpty icon={Package} title="No inventory stock data" />}
          </div>
        </section>
      </div>

      {actions.length > 0 && (
        <section className="mess-panel mess-overview-panel">
          <div className="mess-panel-heading"><h2>Quick Actions</h2></div>
          <div className="mess-quick-actions">
            {actions.map(([label, view]) => <Button key={view} onClick={() => setCurrentView(view)}>{label}</Button>)}
          </div>
        </section>
      )}
    </section>
  );
};

export default MessDashboard;
