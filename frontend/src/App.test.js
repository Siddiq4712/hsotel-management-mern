import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import api from './services/api';

vi.mock('./components/admin/AdminDashboard', () => ({ default: () => <h1>Admin dashboard</h1> }));
vi.mock('./components/warden/WardenDashboard', () => ({ default: () => <h1>Warden dashboard</h1> }));
vi.mock('./components/mess/MessDashboard', () => ({ default: () => <h1>Mess dashboard</h1> }));
vi.mock('./components/common/NotificationBell', () => ({ default: () => null }));

const originalAdapter = api.defaults.adapter;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.history.replaceState({}, '', '/login');
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  api.defaults.adapter = originalAdapter;
});

it('generates hostel-scoped mess reports on one unified Mess Reports page', async () => {
  localStorage.setItem('token', 'admin-report-token');
  localStorage.setItem('user', JSON.stringify({ userId: 99, role: 'admin' }));
  window.history.replaceState({}, '', '/dashboard?workspace=admin');
  const requests = [];
  api.defaults.adapter = async config => {
    requests.push(config);
    const data = {
      '/admin/hostels': [{ id: 2, name: 'North Hostel' }],
      '/admin/reports/2/monthly-mess': { status: 'Finalized', rows: [{ name: 'Example Student', messDays: 25, dailyRate: 90,
        messAmount: 2250, additionalAmount: 40, bedCharges: 10, guestIncome: 25, hinduIndianExpress: 15, aprilFine: 5, total: 2345.3, netAmount: 2346 }] },
      '/admin/reports/2/additional-food': { veg: [{ name: 'Food Student', food: 'Dosa', quantity: 2 }], nonVeg: [], unclassified: [] }
    }[config.url] || [];
    return { config, status: 200, headers: {}, data: { data } };
  };
  render(<App />);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Mess Reports' }));
  await screen.findByRole('heading', { name: 'Mess Reports' });
  expect(window.location.pathname).toBe('/admin-reports');

  const hostel = screen.getByRole('combobox', { name: 'Hostel' });
  await waitFor(() => expect(hostel).not.toBeDisabled());
  fireEvent.mouseDown(hostel);
  fireEvent.click(await screen.findByText('North Hostel', { selector: '.ant-select-item-option-content' }));

  const initialPeriod = screen.getByRole('textbox', { name: 'Report month' }).value;
  fireEvent.click(screen.getByRole('button', { name: 'Previous report month' }));
  const selectedPeriod = screen.getByRole('textbox', { name: 'Report month' }).value;
  expect(selectedPeriod).not.toBe(initialPeriod);
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  await screen.findByText('Example Student');

  const resultsRegion = screen.getByRole('region', { name: 'Report results' });
  const table = within(within(resultsRegion).getByRole('table'));
  expect(table.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual([
    'Name', 'M.Days', 'Daily rate', 'Mess amount', 'Additional amount', 'Bed charges', 'GUEST INCOME',
    'Hindu & Indian Express', 'April fine', 'Total', 'Net Amount'
  ]);
  expect(table.getByRole('cell', { name: '2,346.00' })).toBeInTheDocument();
  expect(requests.some(request => request.url.endsWith('/monthly-mess'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Next report month' }));
  expect(screen.queryByText('Example Student')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'Additional Food Report' }));
  expect(window.location.pathname).toBe('/admin-reports');
  fireEvent.change(screen.getByLabelText('Serving date'), { target: { value: '2026-04-20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  expect(await screen.findByRole('cell', { name: 'Dosa' })).toBeInTheDocument();
  expect(requests.find(request => request.url.endsWith('/additional-food')).params).toEqual({ date: '2026-04-20', meal_type: 'all' });
}, 120000);

it('requires sign-in before showing hostel approval controls', async () => {
  window.history.replaceState({}, '', '/');
  render(React.createElement(App));
  expect(await screen.findByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/login');
  expect(screen.getByPlaceholderText('Username or roll number')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve date range' })).not.toBeInTheDocument();
});

it.each(['/purchase-by-store', '/purchase-orders'])('opens the shared Purchases page from %s for inventory staff', async path => {
  localStorage.setItem('token', 'mess-test-token');
  localStorage.setItem('user', JSON.stringify({ userId: 99, role: 'mess' }));
  window.history.replaceState({}, '', path);
  api.defaults.adapter = async config => {
    const data = {
      '/permissions/mine': { role: 'mess', grants: { mess: { inventory: ['view', 'create'] } } },
      '/inventories': [{ id: 2, name: 'Mess Stock' }],
      '/mess/items': [{ id: 1, name: 'Rice' }],
      '/mess/stores': [{ id: 2, name: 'Supplier One' }],
    }[config.url] || [];
    return { config, status: 200, headers: {}, data: { data } };
  };

  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Purchases' }, { timeout: 15000 })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Purchases' })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Record Purchase' })).toBeEnabled(), { timeout: 15000 });
}, 120000);

it('opens the permitted dashboard on the first Google sign-in', async () => {
  const token = 'google-test-token';
  const user = { id: 42, first_name: 'Sam 100%', role: 'warden' };
  sessionStorage.setItem('googleLoginVerifier', 'test-verifier');
  window.history.replaceState({}, '', '/auth/callback#code=test-code');
  api.defaults.adapter = async config => ({
    config,
    status: 200,
    headers: {},
    data: config.url === '/auth/google/exchange' ? { token, user } : { data: config.url === '/permissions/mine'
      ? { role: 'warden', grants: { warden: { dashboard: ['view'] } } }
      : [] }
  });

  render(<App />);

  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  expect(await screen.findByRole('heading', { name: 'Warden dashboard' }, { timeout: 5000 })).toBeInTheDocument();
  expect(window.location.search).toBe('');
  expect(window.location.hash).toBe('');
  expect(localStorage.getItem('token')).toBe(token);
}, 10000);

it('generates a mess expense report with category totals and recorded entries', async () => {
  localStorage.setItem('token', 'admin-report-token');
  localStorage.setItem('user', JSON.stringify({ userId: 99, role: 'admin' }));
  window.history.replaceState({}, '', '/dashboard?workspace=admin');
  const requests = [];
  api.defaults.adapter = async config => {
    requests.push(config);
    const data = {
      '/admin/hostels': [{ id: 2, name: 'North Hostel' }],
      '/admin/reports/2/mess-expenses': { status: 'Expense ledger', total: 1250.40, categories: [{ category: 'Gas', amount: 1250.40 }],
        entries: [{ date: '2026-12-03', category: 'Gas', scope: 'North Hostel', description: 'Cylinder refill', recordedBy: 'Mess Staff', amount: 1250.40 }] }
    }[config.url] || [];
    return { config, status: 200, headers: {}, data: { data } };
  };
  render(<App />);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Mess Reports' }));
  expect(await screen.findByRole('heading', { name: 'Mess Reports' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Mess Expense Details' }));
  const hostel = screen.getByRole('combobox', { name: 'Hostel' });
  await waitFor(() => expect(hostel).not.toBeDisabled());
  fireEvent.mouseDown(hostel);
  fireEvent.click(await screen.findByText('North Hostel', { selector: '.ant-select-item-option-content' }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  expect(await screen.findByText('Total expenses · ₹1,250.40')).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: 'Gas' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Recorded entries' }));
  expect(await screen.findByRole('cell', { name: 'Cylinder refill' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
  expect(requests.find(request => request.url.endsWith('/mess-expenses')).params).toEqual(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number) }));
}, 120000);

it('offers the APK on Android before signing in', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15) Mobile Safari/537.36');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, {
    headers: { 'Content-Type': 'application/vnd.android.package-archive' },
  })));

  render(<App />);

  const download = await screen.findByRole('link', { name: 'Download Android APK' });
  expect(download).toHaveAttribute('download', 'hostel-android.apk');
  expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
});

it.each([
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1'],
  ['desktop', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36'],
])('keeps the APK download off the %s sign-in page', async (_device, userAgent) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  const fetchApk = vi.fn();
  vi.stubGlobal('fetch', fetchApk);

  render(<App />);

  expect(await screen.findByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Download Android APK' })).not.toBeInTheDocument();
  expect(fetchApk).not.toHaveBeenCalled();
});

it.each(['student', 'parent', 'warden', 'security', 'mess', 'admin', 'lapc'])(
  'lets the %s account open the Android download page from the portal', async (role) => {
    localStorage.setItem('token', 'download-token-fixture');
    localStorage.setItem('user', JSON.stringify({ userId: 42, userName: 'Portal User', role }));
    window.history.replaceState({}, '', `/dashboard${role === 'admin' ? '?workspace=warden' : ''}`);
    api.defaults.adapter = async config => ({ config, status: 200, headers: {}, data: { data: [] } });
    const fetchApk = vi.fn().mockResolvedValue(new Response(null, {
      headers: role === 'student'
        ? { 'Content-Length': '115589537' }
        : { 'Content-Type': 'application/vnd.android.package-archive' },
    }));
    vi.stubGlobal('fetch', fetchApk);

    render(<App />);
    fireEvent.click(await screen.findByRole(role === 'parent' ? 'link' : 'button', { name: 'Download Mobile App' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Download Mobile App' })).toBeInTheDocument();
    const download = await screen.findByRole('link', { name: 'Download Android APK' });
    expect(download.getAttribute('href')).toMatch(/downloads\/hostel-android\.apk$/);
    expect(download).toHaveAttribute('download', 'hostel-android.apk');
    expect(fetchApk).toHaveBeenCalledWith(download.getAttribute('href'), expect.objectContaining({ method: 'HEAD' }));

    if (role === 'parent') {
      fireEvent.click(screen.getByRole('link', { name: 'Return to Parent Portal' }));
      await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    }
    if (role === 'admin') expect(window.location.search).toBe('?workspace=warden');
  }, 15000
);

it('hides the mobile download button in the Admin workspace', async () => {
  localStorage.setItem('token', 'download-token-fixture');
  localStorage.setItem('user', JSON.stringify({ userId: 42, userName: 'Portal User', role: 'admin' }));
  window.history.replaceState({}, '', '/dashboard?workspace=admin');
  api.defaults.adapter = async config => ({ config, status: 200, headers: {}, data: { data: [] } });

  render(<App />);

  expect(await screen.findByRole('heading', { name: 'Admin dashboard' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download Mobile App' })).not.toBeInTheDocument();
}, 15000);

it('shows the unavailable state when the APK request gets the site HTML fallback', async () => {
  localStorage.setItem('token', 'download-token-fixture');
  localStorage.setItem('user', JSON.stringify({ userId: 42, role: 'student' }));
  window.history.replaceState({}, '', '/download-mobile-app');
  api.defaults.adapter = async config => ({ config, status: 200, headers: {}, data: { data: [] } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { headers: { 'Content-Type': 'text/html' } })));

  render(<App />);
  expect(await screen.findByText('The Android download is currently unavailable.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Download Android APK' })).not.toBeInTheDocument();
});

it('scopes Mess to one inventory option for two member hostels', async () => {
  const admin = { userId: 99, userName: 'Administrator', role: 'admin' };
  localStorage.setItem('token', 'admin-token-fixture');
  localStorage.setItem('user', JSON.stringify(admin));
  window.history.replaceState({}, '', '/dashboard?workspace=admin');
  api.defaults.adapter = async config => ({
    config, status: 200, headers: {},
    data: { data: config.url === '/admin/hostels' ? [
      { id: 2, name: 'South Hostel' }, { id: 1, name: 'North Hostel' }, { id: 3, name: 'Unassigned Hostel' },
    ] : config.url === '/inventories' ? [
      { id: 10, name: 'Shared Inventory', hostels: [{ id: 1, name: 'North Hostel' }, { id: 2, name: 'South Hostel' }] },
    ] : { grants: {} } },
  });
  render(<App />);
  await screen.findByRole('heading', { name: 'Admin dashboard' });
  expect(screen.queryByRole('combobox', { name: 'Hostel' })).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Inventory' })).not.toBeInTheDocument();

  const switcher = screen.getByRole('button', { name: 'Workspace' });
  fireEvent.click(switcher);
  fireEvent.click(await screen.findByRole('menuitem', { name: /Warden Students, rooms/ }));

  const wardenRadios = await screen.findByRole('radiogroup', { name: 'Warden hostels' });
  expect(within(wardenRadios).getByRole('radio', { name: 'North Hostel' })).toHaveAttribute('aria-checked', 'false');
  expect(within(wardenRadios).getByRole('radio', { name: 'South Hostel' })).toHaveAttribute('aria-checked', 'false');
  const switchWarden = screen.getByRole('button', { name: 'Switch to Warden' });
  expect(switchWarden).toBeDisabled();

  fireEvent.click(within(wardenRadios).getByRole('radio', { name: 'North Hostel' }));
  expect(switchWarden).toBeEnabled();
  fireEvent.click(switchWarden);

  expect(await screen.findByRole('heading', { name: 'Warden dashboard' })).toBeInTheDocument();
  expect(screen.getByText('Warden · North Hostel')).toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem('adminWorkspaceScope')).hostel.id).toBe(1);

  fireEvent.click(switcher);
  fireEvent.click(await screen.findByRole('menuitem', { name: /Mess Meals, stock/ }));
  const messRadios = await screen.findByRole('radiogroup', { name: 'Mess inventories' });
  const shared = within(messRadios).getByRole('radio', { name: /Shared Inventory.*North Hostel.*South Hostel/ });
  expect(within(messRadios).getAllByRole('radio')).toHaveLength(1);
  expect(shared).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Switch to Mess' }));

  expect(await screen.findByRole('heading', { name: 'Mess dashboard' })).toBeInTheDocument();
  expect(screen.getByText('Mess · Shared Inventory')).toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem('adminWorkspaceScope'))).toEqual({
    inventory: { id: 10, name: 'Shared Inventory' },
    hostels: [{ id: 1, name: 'North Hostel' }, { id: 2, name: 'South Hostel' }],
  });

  fireEvent.click(switcher);
  fireEvent.click(await screen.findByText('Manage the system'));
  await waitFor(() => expect(sessionStorage.getItem('adminWorkspaceScope')).toBeNull());
  expect(screen.getByRole('heading', { name: 'Admin dashboard' })).toBeInTheDocument();
  expect(localStorage.getItem('token')).toBe('admin-token-fixture');
  expect(JSON.parse(localStorage.getItem('user'))).toEqual(admin);
}, 120000);

it('restores the selected Mess inventory after reload and keeps it when opening Purchases', async () => {
  localStorage.setItem('token', 'admin-token-fixture');
  localStorage.setItem('user', JSON.stringify({ userId: 99, role: 'admin' }));
  sessionStorage.setItem('adminMessInventory', JSON.stringify({ userId: 99, inventoryId: 20 }));
  window.history.replaceState({}, '', '/inventory-reports?workspace=mess');
  const north = { id: 1, name: 'North Hostel' };
  const south = { id: 2, name: 'South Hostel' };
  const inventories = [{ id: 10, name: 'Central Inventory', hostels: [north] }, { id: 20, name: 'Annex Inventory', hostels: [south] }];
  const requests = [];
  api.defaults.adapter = async config => {
    requests.push(config);
    const data = {
      '/admin/hostels': [north, south], '/inventories': inventories,
      '/inventories/20/policy': { mode: 'shared', hostels: [south] },
      '/inventories/20/reports': { kind: 'consumption', scope: { name: 'Annex Inventory', level: 'inventory', hostels: [south], month: 12, year: 2026 }, summary: {}, rows: [] },
    }[config.url] || [];
    return { config, status: 200, headers: {}, data: { data } };
  };
  render(<App />);
  expect(await screen.findByText('Mess · Annex Inventory', {}, { timeout: 20000 })).toBeInTheDocument();
  await waitFor(() => {
    for (const path of ['/inventories/20/policy', '/inventories/20/reports']) {
      const config = requests.find(request => request.url === path);
      expect(config?.headers.get('X-Admin-Workspace-Inventory')).toBe('20');
      expect(config?.headers.has('X-Admin-Workspace-Hostel')).toBe(false);
    }
    expect(requests.some(config => config.url.startsWith('/inventories/10/'))).toBe(false);
  }, { timeout: 20000 });

  fireEvent.click(screen.getByRole('menuitem', { name: 'Purchases' }));
  expect(await screen.findByRole('heading', { name: 'Purchases' }, { timeout: 20000 })).toBeInTheDocument();
  expect(screen.getByText('Mess · Annex Inventory')).toBeInTheDocument();
  await waitFor(() => {
    for (const path of ['/mess/purchase-orders/received', '/mess/inventory-transactions', '/mess/items']) {
      const config = requests.find(request => request.url === path);
      expect(config?.headers.get('X-Admin-Workspace-Inventory')).toBe('20');
      expect(config?.headers.has('X-Admin-Workspace-Hostel')).toBe(false);
    }
  }, { timeout: 20000 });
}, 120000);

it.each([true, false])('opens the Security gate console and enforces scan access (%s)', async (allowScan) => {
  localStorage.setItem('token', 'security-token-fixture');
  localStorage.setItem('user', JSON.stringify({ userId: 82, userName: 'Gate Officer', role: 'security' }));
  window.history.replaceState({}, '', '/dashboard');
  const gateRequests = [];
  api.defaults.adapter = async config => {
    if (config.url.startsWith('/outpass/')) gateRequests.push(config);
    const data = config.url === '/permissions/mine' ? { role: 'security', grants: {
      security: { dashboard: ['view'], 'gate-activity': ['view'], 'gate-scan': allowScan ? ['view', 'create'] : ['view'] }
    } } : [];
    return { config, status: 200, headers: {}, data: {
      data, success: true, ...(config.url === '/outpass/scan' ? { message: 'Exit recorded' } : {})
    } };
  };
  render(<App />);
  await screen.findByRole('heading', { name: 'Security Gate Console' }, { timeout: 10000 });
  await waitFor(() => expect(gateRequests.map(request => request.url)).toEqual([
    '/outpass/today-activity', '/outpass/outside', '/outpass/recent-scans'
  ]), { timeout: 5000 });
  const submit = screen.getByRole('button', { name: 'Verify & Log' });
  if (allowScan) {
    fireEvent.change(screen.getByRole('textbox', { name: 'Outpass QR token' }), { target: { value: 'fixture-pass' } });
    fireEvent.click(submit);
    await screen.findByRole('heading', { name: 'Exit recorded' }, { timeout: 7000 });
    const scan = gateRequests.find(request => request.url === '/outpass/scan');
    expect(scan.method).toBe('post');
    expect(JSON.parse(scan.data)).toEqual({ qrToken: 'fixture-pass' });
  } else {
    expect(submit).toBeDisabled();
    expect(gateRequests.some(request => request.url === '/outpass/scan')).toBe(false);
  }
}, 120000);

it('opens the shared Warden exit queue from the old gate pass entry', async () => {
  localStorage.setItem('token', 'warden-approvals-token');
  localStorage.setItem('user', JSON.stringify({ userId: 42, role: 'warden', hostel_id: 7 }));
  window.history.replaceState({}, '', '/outpass-approval?workspace=warden');
  const requested = [];
  api.defaults.adapter = async config => {
    requested.push(config.url);
    const data = config.url === '/permissions/mine'
      ? { data: { role: 'warden', grants: { warden: { 'exit-approvals': ['view', 'approve'] } } } }
      : config.url === '/exit-approvals'
        ? { role: 'Warden', hostels: ['Test Hostel'], data: [] }
        : { data: [] };
    return { config, status: 200, headers: {}, data };
  };

  render(<App />);

  expect(await screen.findByRole('heading', { name: 'Exit approvals' }, { timeout: 15000 })).toBeVisible();
  expect(await screen.findByText('Warden / Test Hostel / IST')).toBeVisible();
  expect(window.location.pathname).toBe('/exit-approvals');
  expect(window.location.search).toBe('?workspace=warden');
  expect(requested).not.toContain('/outpass/warden');
}, 45000);
