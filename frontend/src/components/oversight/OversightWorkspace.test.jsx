import React from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import OversightWorkspace from './OversightWorkspace';
import api from '../../services/api';

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }));
// The academics and profile flows render several antd tables and drawers; role queries over them are slow in jsdom.
vi.setConfig({ testTimeout: 30000 });

const hostels = [{ id: 10, name: 'East Hostel' }, { id: 20, name: 'West Hostel' }];
const resident = { id: 1, name: 'Anu Ravi', roll: 'NEC-101', college: 'nec', hostel: 'East Hostel', department: 'CSE', batch: 2025, status: 'active' };
const report = {
  count: 4, groups: { college: [{ key: 'nec', label: 'nec', count: 3 }, { key: 'lapc', label: 'lapc', count: 1 }],
    hostelId: [{ key: '10', label: 'East Hostel', count: 4 }] },
  month: '2026-11', newEnrollments: 1, active: 3, suspended: 1,
  ims: {
    status: 'available', eligible: 3, matched: 2,
    cohorts: [
      { key: '1', department: 'Computer Science', course: 'B.E.', admissionYear: '2025', count: 2 },
      { key: '2', department: 'Mechanical', course: 'B.E.', admissionYear: '2023', count: 12 },
      { key: '3', department: 'Computer Science', course: 'B.Tech.', admissionYear: '2024', count: 5 },
    ],
    campusAttendance: { recorded: 1, latest: '2026-11-20',
      departments: [{ key: 'CSE', department: 'Computer Science', count: 2, recorded: 1, present: 9, absent: 1 }] },
  },
  attendance: { marked: 2, byDepartment: [{ key: 'CSE', label: 'CSE', count: 2, marked: 2, P: 15, A: 1, OD: 2 }] },
};
const success = data => Promise.resolve({ data: { data } });

function open(path, role = 'principal') {
  return render(<ConfigProvider theme={{ token: { motion: false } }}>
    <MemoryRouter initialEntries={[path]}><OversightWorkspace role={role} /></MemoryRouter>
  </ConfigProvider>);
}

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  api.get.mockReset();
  api.get.mockImplementation(url => {
    if (url === '/oversight/scope') return success({ colleges: ['nec', 'lapc'], hostels });
    if (url.startsWith('/oversight/academics')) return success(report);
    if (url.startsWith('/oversight/hostel')) return success({
      asOf: '2026-12-12T09:00:00Z', date: '2026-12-12', attendance: [], residents: 0,
      overdue: [], unmarked: [], unmarkedSessions: [], pending: [], complaints: [], occupied: [], outside: [], late: [],
    });
    if (url.includes('/monthly-attendance') || url.includes('/roommates')) return success([]);
    if (url.includes('/profile-records')) return success({
      ims: { relatives: [{ id: '1', name: 'Ravi', approved: false, canOverrideLogin: true }] },
    });
    if (url.startsWith('/oversight/students/1')) return success({
      userId: 1, userName: resident.name, roll_number: resident.roll, hostel: resident.hostel,
      tbl_RoomAllotments: [{ is_active: true, HostelRoom: { id: 14, room_number: 'E-14' } }],
    });
    if (url.startsWith('/oversight/students/2')) return success({
      userId: 2, userName: 'Nila Kumar', roll_number: 'NEC-102', hostel: resident.hostel,
      tbl_Enrollment: [{ status: 'suspended' }],
    });
    if (url.includes('status=suspended')) return success({
      rows: [{ ...resident, id: 2, name: 'Nila Kumar', roll: 'NEC-102', status: 'suspended' }],
      groups: { department: [], batch: [] },
    });
    if (url.startsWith('/oversight/students')) return success({ rows: [resident], groups: { department: [], batch: [] } });
    throw new Error('Unexpected API request ' + url);
  });
});

test('Principal opens a college cohort and returns from a student record with its cohort filter', async () => {
  open('/academics-overview');
  const list = await screen.findByRole('list', { name: 'Enrollment by College' }, { timeout: 5000 });
  fireEvent.click(within(list).getByRole('link', { name: /^NEC/ }));
  const student = await screen.findByRole('button', { name: /Anu Ravi/ }, { timeout: 5000 });
  expect(api.get).toHaveBeenCalledWith('/oversight/students?cohortCollege=nec', expect.anything());
  fireEvent.click(student);
  await waitFor(() => expect(screen.getByText('E-14')).toBeVisible(), { timeout: 5000 });
  expect(await screen.findByText('Ravi')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /override for parent/i })).not.toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/oversight/students/1/profile-records', expect.anything());
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));
  expect(screen.getByRole('button', { name: 'Clear cohort filters' })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('1 resident');
});

test('Academics shows IMS cohorts and one department attendance table and uses the shared month control', async () => {
  open('/academics-overview?month=2026-11');
  const table = await screen.findByRole('table', { name: 'IMS academic cohorts' }, { timeout: 5000 });
  expect(within(table).getByRole('row', { name: 'Computer Science B.E. 2025 2' })).toBeVisible();
  expect(within(table).getByRole('columnheader', { name: 'Admission year' })).toBeVisible();
  expect(within(table).getByText('2025')).toBeVisible();
  expect(screen.getByText('67% matched')).toBeVisible();
  const attendance = screen.getByRole('table', { name: 'Attendance by department' });
  expect(within(attendance).getByRole('columnheader', { name: 'Campus present' })).toBeVisible();
  expect(within(attendance).getByText('90%')).toBeVisible();
  expect(within(attendance).getByText('94%')).toBeVisible();
  expect(screen.getByText('New this month')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Previous reporting month' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/oversight/academics?month=2026-10', expect.anything()), { timeout: 5000 });
});

test('IMS cohorts combine filters and sort admission years in either direction', async () => {
  open('/academics-overview');
  const table = await screen.findByRole('table', { name: 'IMS academic cohorts' }, { timeout: 5000 });
  const years = () => Array.from(table.tBodies[0].rows, row => row.cells[2].textContent);
  expect(years()).toEqual(['2023', '2024', '2025']);

  const yearHeader = within(table).getByRole('columnheader', { name: 'Admission year' });
  const sortYear = within(yearHeader).getByRole('button', { name: 'Admission year' });
  fireEvent.click(sortYear);
  expect(yearHeader).toHaveAttribute('aria-sort', 'ascending');
  fireEvent.click(sortYear);
  expect(yearHeader).toHaveAttribute('aria-sort', 'descending');
  expect(years()).toEqual(['2025', '2024', '2023']);

  fireEvent.change(screen.getByRole('combobox', { name: 'Department' }), { target: { value: 'Computer Science' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Course' }), { target: { value: 'B.Tech.' } });
  expect(years()).toEqual(['2024']);
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(years()).toEqual(['2025', '2024', '2023']);
});

test('Suspended enrollments opens the scoped directory and the suspended student profile', async () => {
  open('/academics-overview?college=nec&hostel=10');
  fireEvent.click(await screen.findByRole('link', { name: /Suspended enrollments/i }, { timeout: 5000 }));
  const student = await screen.findByRole('button', { name: /Nila Kumar/ }, { timeout: 5000 });
  expect(api.get).toHaveBeenCalledWith('/oversight/students?college=nec&hostel=10&status=suspended', expect.anything());
  expect(screen.queryByRole('button', { name: /Anu Ravi/ })).not.toBeInTheDocument();
  fireEvent.click(student);
  expect(await screen.findByText('Enrollment suspended', {}, { timeout: 5000 })).toBeInTheDocument();
});

test('Principal lands on Hostel Overview with severity tiers', async () => {
  open('/dashboard', 'principal');
  expect(await screen.findByRole('heading', { name: 'Hostel Overview' }, { timeout: 5000 })).toBeVisible();
  expect(await screen.findByRole('heading', { name: 'Needs attention now' }, { timeout: 5000 })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Follow up' })).toBeVisible();
  expect(screen.getByText('No hostel attendance recorded this month yet.')).toBeVisible();
  expect(api.get.mock.calls.some(([url]) => url.startsWith('/oversight/academics'))).toBe(false);
});

test('Associate Warden lands on Hostel Overview', async () => {
  open('/dashboard', 'associate_warden');
  expect(await screen.findByRole('heading', { name: 'Hostel Overview' }, { timeout: 5000 })).toBeVisible();
});

test('Associate Warden can open Today and an empty day reads as all clear', async () => {
  open('/today', 'associate_warden');
  expect(await screen.findByRole('heading', { name: 'Today' }, { timeout: 5000 })).toBeVisible();
  expect(await screen.findByRole('heading', { name: 'All clear for today' }, { timeout: 5000 })).toBeVisible();
  expect(screen.getByText('No overdue returns.')).toBeVisible();
});

test('Today lists overdue students first and opens the list and profile drawers', async () => {
  const late = { key: 'outpass-7', student: { ...resident, room: 'E-14' }, description: 'Return deadline passed', status: 'outside',
    due: '2026-12-12T15:00:00Z', exit: '2026-12-12T08:00:00Z', purpose: 'Medical visit', destination: 'City Hospital',
    approvedBy: { name: 'Meena Warden', role: 'Warden' }, approvedAt: '2026-12-12T07:30:00Z',
    parent: { name: 'Ravi', role: 'Parent', decision: 'approved', at: '2026-12-12T07:00:00Z' } };
  const others = Array.from({ length: 5 }, (_, index) => ({ ...resident, id: 10 + index, name: 'Resident ' + index }));
  api.get.mockImplementation(url => {
    if (url === '/oversight/scope') return success({ colleges: ['nec'], hostels: [hostels[0]] });
    if (url.startsWith('/oversight/hostel')) return success({
      asOf: '2026-12-12T17:00:00Z', date: '2026-12-12', attendance: [], residents: 6,
      overdue: [late], outside: [late], unmarked: others, unmarkedSessions: [], pending: [], complaints: [], occupied: [], late: [],
    });
    if (url.includes('/monthly-attendance') || url.includes('/roommates')) return success([]);
    if (url.includes('/profile-records')) return success({});
    if (url.startsWith('/oversight/students/1')) return success({ userId: 1, userName: resident.name, roll_number: resident.roll, hostel: resident.hostel });
    throw new Error('Unexpected API request ' + url);
  });
  open('/today', 'associate_warden');
  expect(await screen.findByRole('heading', { name: '6 items need follow-up' }, { timeout: 5000 })).toBeVisible();
  const overdue = screen.getByRole('list', { name: 'Overdue returns' });
  const room = within(overdue).getByText('Room E-14');
  expect(room).toBeVisible();
  expect(room.parentElement).toHaveTextContent('NEC-101 · Room E-14');
  expect(within(overdue).getByText(/^Overdue \d/)).toBeVisible();
  const permissions = within(overdue).getByRole('list', { name: 'Permissions' });
  expect(permissions).toHaveTextContent('Approved by Meena Warden · Warden');
  expect(permissions).toHaveTextContent('Parent approved · Ravi');
  expect(within(overdue).getByRole('list', { name: 'Gate pass times' })).toHaveTextContent(/Out.*Due back.*In.*Not back yet/);
  expect(within(overdue).getByText('City Hospital')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'See all 5' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getAllByRole('listitem')).toHaveLength(5);
  fireEvent.change(within(drawer).getByRole('textbox', { name: 'Search this list' }), { target: { value: 'Resident 3' } });
  expect(within(drawer).getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
  fireEvent.click(within(overdue).getByRole('button', { name: 'Open profile for Anu Ravi' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/oversight/students/1?hostel=10', expect.anything()), { timeout: 5000 });
});

test('Students quick views request flagged residents', async () => {
  open('/students-and-reports');
  fireEvent.click(await screen.findByText('Frequently late', {}, { timeout: 5000 }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/oversight/students?flag=late', expect.anything()), { timeout: 5000 });
  expect(screen.getByText('Residents with two or more late returns in the last 30 days.')).toBeVisible();
});

test('Mess Overview compares hostel rates until a hostel is chosen', async () => {
  api.get.mockImplementation(url => {
    if (url === '/oversight/scope') return success({ colleges: ['nec'], hostels });
    if (url === '/oversight/mess?month=2026-11') return success({ month: '2026-11', status: 'all-hostels', hostels: [
      { id: 10, name: 'East Hostel', rate: { value: 95, scope: 'East Hostel', source: 'Finalized' }, previous: { value: 90 } },
      { id: 20, name: 'West Hostel', rate: null, previous: null },
    ] });
    if (url === '/oversight/mess?hostel=10&month=2026-11') return success({ month: '2026-11', rate: null, trend: [], consumption: null });
    throw new Error('Unexpected API request ' + url);
  });
  open('/mess-overview?month=2026-11', 'principal');
  const table = await screen.findByRole('table', { name: 'Daily rate by hostel' }, { timeout: 5000 });
  expect(within(table).getByText('₹95.00')).toBeVisible();
  expect(within(table).getByText('Not reported')).toBeVisible();
  fireEvent.click(within(table).getByRole('button', { name: 'East Hostel' }));
  expect(await screen.findByText('Daily rate unavailable', {}, { timeout: 5000 })).toBeVisible();
});

test('Associate Warden sees the rate and consumption period for a fixed authorized scope', async () => {
  api.get.mockImplementation(url => {
    if (url === '/oversight/scope') return success({ colleges: ['nec'], hostels: [hostels[0]] });
    expect(url).toBe('/oversight/mess?hostel=10&month=2026-11');
    return success({ month: '2026-11', rate: { value: 92.98, scope: 'East Hostel', source: 'Finalized' },
      trend: [], consumption: { scope: 'East Hostel', previousMonth: '2026-10',
        categories: [{ key: 'grain', category: 'Grains', matched: 1, total: 1, currentCost: 8700, previousCost: 7500 }],
        rows: [{ key: '1', item: 'Rice', category: 'Grains', quantity: 150, unit: 'kg', cost: 8700, unitPrice: 58, previousPrice: 50 }] } });
  });
  open('/mess-overview?month=2026-11', 'associate_warden');
  expect(await screen.findByText('₹92.98', {}, { timeout: 5000 })).toBeVisible();
  expect(screen.getByText('Per resident per day · Finalized')).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Top items by cost' })).getByText('150 kg')).toBeVisible();
  expect(screen.getByText('Price ↑ 16%')).toBeVisible();
  fireEvent.click(screen.getByText('Categories'));
  const chart = await screen.findByRole('list', { name: 'Top categories by cost' });
  expect(within(chart).getByText('Grains')).toBeVisible();
  expect(within(chart).getByText('Price ↑ 16%')).toBeVisible();
  expect(screen.queryByRole('table', { name: /price changes/i })).toBeNull();
});

test('Mess Overview explains the rate and shows fees, mess complaints and low stock', async () => {
  api.get.mockImplementation(url => {
    if (url === '/oversight/scope') return success({ colleges: ['nec'], hostels: [hostels[0]] });
    return success({ month: '2026-11', rate: { value: 100, scope: 'East Hostel', source: 'Calculated', month: '2026-11' },
      trend: [{ value: 90, month: '2026-10', scope: 'East Hostel', source: 'Calculated' }, { value: 100, month: '2026-11', scope: 'East Hostel', source: 'Calculated' }],
      breakdown: { expenses: [{ name: 'Rice & Grocery', amount: 90000 }, { name: 'Gas', amount: 12000 }], gross: 102000,
        deductions: [{ name: 'Guest meals', amount: 2000 }], totalDeductions: 2000, water: 0, food: 100000, manDays: 1000,
        reductionDays: 12, rate: 100, previous: { food: 90000, manDays: 1000, rate: 90 } },
      fees: { status: 'generated', billed: { count: 4, amount: 12000 }, paid: { count: 2, amount: 6000 },
        unpaid: { count: 2, amount: 6000 }, overdue: { count: 1, amount: 3500 }, dueDate: '2026-12-10',
        dues: [{ key: 'bill-1', student: { ...resident, room: 'E-14' }, amount: 3500, dueDate: '2026-12-01', overdue: true },
          { key: 'bill-2', student: { ...resident, id: 2, name: 'Kavi', roll: 'NEC-102' }, amount: 2500, dueDate: '2026-12-31', overdue: false }] },
      complaints: { raised: 3, resolved: 1, open: [{ key: 'complaint-9', student: resident, status: 'submitted', subject: 'Rice undercooked',
        body: 'Lunch rice was undercooked.', category: 'mess', priority: 'high', raisedAt: '2026-12-10T09:00:00Z', updatedAt: '2026-12-10T09:00:00Z',
        assignedTo: null, photoCount: 0 }] },
      stock: { tracked: 8, low: [{ key: 'stock-1', item: 'Rice', unit: 'kg', current: 40, minimum: 100, lastPurchase: '2026-11-20' }] },
      consumption: { scope: 'East Hostel', rows: [] } });
  });
  open('/mess-overview?month=2026-11', 'associate_warden');
  const equation = await screen.findByRole('group', { name: 'Daily rate calculation' }, { timeout: 5000 });
  expect(equation).toHaveTextContent(/Food cost.*1,00,000.*Man-days.*1,000.*Daily rate.*100/);
  expect(screen.getByText(/food spending was up 11% and man-days were about the same/)).toBeVisible();
  expect(screen.getByText('Less guest meals')).toBeVisible();
  expect(screen.getByText('12 approved reduction days were left out.', { exact: false })).toBeVisible();
  expect(screen.getByRole('progressbar', { name: 'Share of mess fees collected' })).toHaveAttribute('aria-valuenow', '50');
  expect(within(screen.getByRole('list', { name: 'Largest unpaid bills' })).getByText(/3,500.00 overdue/)).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Open mess complaints' })).getByText('Rice undercooked')).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Items at or below minimum stock' })).getByText('40% of minimum')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Fees collected/ }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Unpaid mess bills')).toBeVisible();
  expect(within(drawer).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    expect.stringContaining('Anu Ravi'), expect.stringContaining('Kavi')]);
});

test('a forbidden hostel deep link displays access unavailable with no report rows', async () => {
  api.get.mockImplementation(url => url === '/oversight/scope'
    ? success({ colleges: ['nec'], hostels: [hostels[0]] })
    : Promise.reject(Object.assign(new Error('This college or hostel is outside your assignment.'), { status: 403 })));
  open('/hostel-overview?hostel=20', 'associate_warden');
  expect(await screen.findByText('Access unavailable')).toBeVisible();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

test('Open complaints show priority, details and assignment, and filter by priority', async () => {
  const complaint = (id, priority, extra = {}) => ({ key: 'complaint-' + id, student: { ...resident, room: 'E-14' }, status: 'submitted',
    subject: 'Complaint ' + id, body: 'Details for complaint ' + id, category: 'maintenance', priority,
    raisedAt: '2026-12-10T09:00:00Z', updatedAt: '2026-12-10T09:00:00Z', assignedTo: null, photoCount: 0, ...extra });
  api.get.mockImplementation(url => {
    if (url === '/oversight/scope') return success({ colleges: ['nec'], hostels: [hostels[0]] });
    if (url.startsWith('/oversight/hostel')) return success({
      asOf: '2026-12-12T09:00:00Z', date: '2026-12-12', attendance: [], residents: 1, overdue: [], unmarked: [], unmarkedSessions: [],
      pending: [], occupied: [], outside: [], late: [],
      complaints: [complaint(1, 'low'), complaint(2, 'urgent', { status: 'in_progress', photoCount: 2,
        assignedTo: { name: 'Kumar', role: 'Warden' } })],
    });
    throw new Error('Unexpected API request ' + url);
  });
  open('/hostel-overview', 'principal');
  fireEvent.click(await screen.findByRole('button', { name: /Open complaints/ }, { timeout: 5000 }));
  expect(screen.getByText('1 high or urgent')).toBeVisible();
  const drawer = await screen.findByRole('dialog');
  const cards = within(drawer).getByRole('list', { name: 'Open complaints' });
  const titles = () => within(cards).getAllByRole('heading').map(node => node.textContent);
  expect(titles()).toEqual(['Complaint 2', 'Complaint 1']);
  expect(cards).toHaveTextContent('Urgent priority');
  expect(cards).toHaveTextContent('Assigned toKumar · Warden');
  expect(cards).toHaveTextContent('Photos 2');
  expect(cards).toHaveTextContent('Not assigned yet');
  fireEvent.click(within(drawer).getByText('Low 1'));
  expect(titles()).toEqual(['Complaint 1']);
});
