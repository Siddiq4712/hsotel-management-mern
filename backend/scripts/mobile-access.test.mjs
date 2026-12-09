import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import authRouter from '../routes/auth.js';
import attendanceRouter from '../routes/attendanceRoutes.js';
import { guestMobileRouter, mobileAccessRouter, staffMobileRouter } from '../routes/mobileAccess.js';
import { auth } from '../middleware/auth.js';
import { Attendance, Complaint, Enrollment, GPSAttendance, GPSAttendanceClaim, GPSAttendanceSession,
  Guest, GuestMobileAccount, Hostel, Role, StaffAttendanceGrant, User, sequelize } from '../models/index.js';
import { PermissionPolicy } from '../models/permissions.js';
import { issueSessionToken } from '../services/sessionTokens.js';
import { getTimeZoneDateString } from '../utils/dateUtils.js';
import { HistoricalBilling } from '../utils/historicalBilling.js';
import { defaultPermissions } from '../../shared/permissions.js';
import { canCallApi } from '../../shared/permissionRoutes.js';

test('mobile capabilities do not inherit student or warden permissions', () => {
  const grants = defaultPermissions();
  for (const path of ['/api/student/leave-requests', '/api/outpass/request', '/api/student/day-reduction-requests']) {
    assert.equal(canCallApi(grants, 'guest', path, 'POST'), false);
  }
  assert.equal(canCallApi(grants, 'staff', '/api/attendance/gps/session/start', 'POST'), false);
  assert.equal(canCallApi(grants, 'staff', '/api/warden/attendance/bulk', 'POST'), false);
  grants.warden.attendance = ['view'];
  assert.equal(canCallApi(grants, 'warden', '/api/mobile-access/staff/5', 'PUT'), false);
});

test('mobile routes apply assignments, hostel scope, expiry, and guest ownership to signed-in accounts', async t => {
  t.mock.method(console, 'log', () => {});
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'test-mobile-resident-session-secret';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const password = 'fixture-password';
  const hash = await bcrypt.hash(password, 4);
  const future = () => new Date(Date.now() + 3600000);
  const row = values => ({ ...values, toJSON() { return { ...this }; }, async update(data) { Object.assign(this, data); return this; } });
  const account = (userId, roleName, hostel_id) => row({ userId, userName: roleName + userId, status: true,
    hostel_id, roleId: userId, password: hash, role: { roleName }, Hostel: { id: hostel_id, name: `Hostel ${hostel_id}` } });
  const users = new Map([account(1, 'Warden', 1), account(2, 'Staff', 1), account(3, 'Guest', 1),
    account(4, 'Warden', 2), account(5, 'Student', 1)].map(user => [user.userId, user]));
  const stay = row({ id: 12, hostel_id: 1, name: 'Guest3', status: 'checked_in', check_in_date: new Date(0), check_out_date: future() });
  const stays = new Map([[stay.id, stay]]);
  const links = new Map([[stay.id, { guest_id: stay.id, user_id: 3 }]]);
  const session = row({ id: 15, hostel_id: 1, attendance_date: getTimeZoneDateString(), session: 'EVENING', is_active: true,
    start_time: new Date(Date.now() - 60000), end_time: future(), geofence_lat: 8, geofence_lng: 77 });
  let grant;
  let claim;
  let attendance;
  let complaint;
  t.mock.method(User, 'findByPk', async id => users.get(Number(id)));
  t.mock.method(User, 'findAll', async () => []);
  t.mock.method(User, 'findOne', async options => {
    if (options.where.roll_number === 'GUEST-TEST') return users.get(3);
    if (options.where.roll_number) return [...users.values()].find(user => user.roll_number === options.where.roll_number);
    const user = users.get(options.where.userId);
    if (user?.hostel_id === options.where.hostel_id) return user;
    return null;
  });
  t.mock.method(User, 'create', async values => {
    const user = row({ ...values, userId: 6, role: { roleName: 'Guest' } });
    users.set(user.userId, user);
    return user;
  });
  t.mock.method(Role, 'findByPk', async id => users.get(Number(id))?.role);
  t.mock.method(Role, 'findOne', async () => ({ roleId: 3, status: 'Active' }));
  t.mock.method(Role, 'findAll', async () => [{ roleId: 5 }]);
  t.mock.method(Hostel, 'findOne', async () => ({ is_active: true }));
  t.mock.method(Hostel, 'findByPk', async () => ({ is_active: true }));
  t.mock.method(GuestMobileAccount, 'findOne', async ({ where }) => [...links.values()].find(account => account.user_id === where.user_id));
  t.mock.method(GuestMobileAccount, 'findByPk', async id => links.get(id));
  t.mock.method(GuestMobileAccount, 'findAll', async ({ where }) => [...links.values()].filter(account => where.user_id.includes(account.user_id)));
  t.mock.method(GuestMobileAccount, 'create', async values => { links.set(values.guest_id, values); return values; });
  t.mock.method(Guest, 'findByPk', async id => stays.get(id));
  t.mock.method(Guest, 'findAll', async ({ where }) => [...stays.values()].filter(guest => where.id.includes(guest.id) && guest.hostel_id === where.hostel_id));
  t.mock.method(Guest, 'findOne', async ({ where }) => {
    const candidate = stays.get(where.id);
    return candidate?.hostel_id === where.hostel_id ? candidate : null;
  });
  t.mock.method(Guest, 'create', async values => {
    const guest = row({ ...values, id: 13 });
    stays.set(guest.id, guest);
    return guest;
  });
  t.mock.method(StaffAttendanceGrant, 'findByPk', async () => grant);
  t.mock.method(StaffAttendanceGrant, 'create', async values => { grant = row(values); return grant; });
  t.mock.method(PermissionPolicy, 'findByPk', async () => ({ revision: 1, grants: defaultPermissions() }));
  t.mock.method(sequelize, 'transaction', async fn => fn({ LOCK: { UPDATE: 'UPDATE' } }));
  t.mock.method(Enrollment, 'findAll', async ({ where }) => where.student_id?.includes(5) ? [{ student_id: 5 }] : []);
  t.mock.method(Attendance, 'findAll', async () => []);
  t.mock.method(Attendance, 'create', async values => { attendance = values; return values; });
  t.mock.method(HistoricalBilling, 'findOne', async () => null);
  t.mock.method(GPSAttendanceSession, 'findOne', async ({ where }) => where.hostel_id === 1 ? session : null);
  t.mock.method(GPSAttendanceSession, 'findAll', async ({ where }) => where.id.includes(15) && where.hostel_id === 1 ? [session] : []);
  t.mock.method(GPSAttendanceClaim, 'findOne', async ({ where }) => claim?.user_id === where.user_id ? claim : null);
  t.mock.method(GPSAttendanceClaim, 'findAll', async ({ where }) => {
    if (claim && where.user_id === claim.user_id && claim.verified_by) return [claim];
    if (claim && where.session_id === claim.session_id && Boolean(claim.verified_by) === Boolean(where.verified_by)) return [claim];
    return [];
  });
  t.mock.method(GPSAttendanceClaim, 'upsert', async values => { claim = row(values); return claim; });
  t.mock.method(GPSAttendance, 'findOne', async () => assert.fail('Guest verification must stay out of student GPS attendance'));
  t.mock.method(GPSAttendance, 'findAll', async () => []);
  t.mock.method(Complaint, 'create', async values => { complaint = row({ id: 17, ...values }); return complaint; });
  t.mock.method(Complaint, 'findByPk', async () => complaint);
  t.mock.method(Complaint, 'findAll', async ({ where }) => where.student_id === complaint?.student_id ? [complaint] : []);

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/attendance', attendanceRouter);
  app.use('/api/mobile-access', mobileAccessRouter);
  app.use('/api/staff', staffMobileRouter);
  app.use('/api/guest', guestMobileRouter);
  app.post('/api/outpass/request', auth, (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const request = (path, { method = 'GET', token, data, browser } = {}) => new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: server.address().port, path: `/api${path}`, method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(browser ? { Origin: 'https://hostel.example' } : {}) } }, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString();
        resolve({ status: response.statusCode, body: body && JSON.parse(body) });
      } catch (error) { reject(error); }
    });
    request.on('error', reject);
    request.end(data && JSON.stringify(data));
  });
  const warden = issueSessionToken(users.get(1), 'warden');
  const otherWarden = issueSessionToken(users.get(4), 'warden');
  const staff = issueSessionToken(users.get(2), 'staff', undefined, true);
  const access = () => request('/staff/attendance/access', { token: staff });
  const mark = () => request('/staff/attendance', { token: staff, method: 'POST', data: {
    date: getTimeZoneDateString(), attendanceData: [{ student_id: 5, status: 'P' }],
  } });
  assert.equal((await access()).body.data.active, false);
  const grantAccess = token => request('/mobile-access/staff/2', { token, method: 'PUT', data: { expires_at: future() } });
  assert.equal((await grantAccess(otherWarden)).status, 404);
  assert.equal((await grantAccess(warden)).status, 200);
  assert.equal((await access()).body.data.active, true);
  assert.equal((await mark()).status, 200);
  assert.equal(attendance.marked_by, 2);
  const originalExpiry = grant.expires_at;
  grant.expires_at = new Date(0);
  assert.equal((await mark()).status, 403);
  grant.expires_at = originalExpiry;
  assert.equal((await request('/mobile-access/staff/2', { token: warden, method: 'DELETE' })).status, 200);
  assert.equal((await mark()).status, 403);

  const data = { username: 'GUEST-TEST', password };
  assert.equal((await request('/auth/login', { method: 'POST', data })).status, 403);
  assert.equal((await request('/auth/mobile/login', { method: 'POST', data, browser: true })).status, 403);
  const invalidCredentials = { status: 400, body: { message: 'Incorrect username, roll number, or password.' } };
  assert.deepEqual(await request('/auth/mobile/login', { method: 'POST', data: { ...data, password: 'wrong-password' } }), invalidCredentials);
  assert.deepEqual(await request('/auth/mobile/login', { method: 'POST', data: { ...data, username: 'UNKNOWN-USER' } }), invalidCredentials);
  const login = await request('/auth/mobile/login', { method: 'POST', data });
  assert.equal(login.status, 200);
  const token = login.body.token;
  assert.equal((await request('/guest/complaints', { token, browser: true })).status, 403);
  assert.equal((await request('/outpass/request', { token, method: 'POST' })).status, 403);
  assert.equal((await request('/guest/complaints', { token, method: 'POST', data: {
    subject: 'Leaking tap', description: 'Tap outside the guest room is leaking', category: 'maintenance', student_id: 5,
  } })).status, 201);
  assert.equal(complaint.student_id, 3);
  assert.equal((await request('/guest/complaints', { token })).body.data.length, 1);
  const checkIn = () => request('/guest/attendance/check-in', { token, method: 'POST', data: { latitude: 8, longitude: 77 } });
  assert.equal((await checkIn()).status, 202);
  const summary = () => request('/attendance/gps/session/15/summary?includeGuests=true', { token: warden });
  assert.equal((await summary()).body.summary[0].status, 'CHECKED_IN');
  const confirm = token => request('/attendance/gps/session/15/confirm', { token, method: 'POST', data: { student_id: 3, resident_type: 'guest' } });
  assert.equal((await confirm(otherWarden)).status, 409);
  assert.equal((await confirm(warden)).status, 200);
  assert.equal((await summary()).body.summary[0].status, 'P');
  assert.equal((await request('/guest/attendance/history', { token })).body.data[0].id, 15);
  const checkout = stay.check_out_date;
  stay.check_out_date = new Date(Date.now() - 1000);
  assert.equal((await checkIn()).status, 401);
  stay.check_out_date = checkout;
  assert.equal((await request('/mobile-access/guests/12/checkout', { token: warden, method: 'POST' })).status, 200);
  assert.equal((await checkIn()).status, 401);
  assert.equal((await request('/guest/complaints', { token })).status, 401);
  assert.equal(claim.verified_by, 1);
  assert.equal(complaint.student_id, 3);
  assert.equal((await request('/mobile-access/guests/12/attendance', { token: warden })).body.data[0].id, 15);
  assert.equal((await request('/mobile-access/guests/12/attendance', { token: otherWarden })).status, 404);

  const provision = (wardenToken, data) => request('/mobile-access/guests/account', { token: wardenToken, method: 'POST', data });
  assert.equal((await provision(otherWarden, { guest_id: 12 })).status, 404);
  assert.equal((await provision(warden, { guest_id: 12 })).status, 404);
  const created = await provision(warden, { name: 'Another guest', check_out_date: future() });
  assert.equal(created.status, 200);
  const newLogin = await request('/auth/mobile/login', { method: 'POST', data: created.body.data });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.body.user.hostel_id, 1);
  const replacement = await provision(warden, { guest_id: 13 });
  assert.equal(replacement.status, 200);
  assert.equal(replacement.body.data.username, created.body.data.username);
  assert.notEqual(replacement.body.data.password, created.body.data.password);
  assert.equal((await request('/guest/complaints', { token: newLogin.body.token })).status, 401);
});
