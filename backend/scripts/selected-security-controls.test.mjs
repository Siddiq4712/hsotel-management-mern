import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { GPSAttendance, GPSAttendanceClaim, GPSAttendanceSession, Hostel, HostelRoom, HostelWorkflowSettings, Outpass, OutpassParentDecision,
  ParentStudent, Role, RoomAllotment, Suspension, User, WorkflowApprovalStep } from '../models/index.js';
import { GoogleLoginGrant } from '../models/googleLoginGrant.js';
import { approveOutpass, decideParentOutpass, getWardenOutpasses, rejectOutpass, scanOutpassQR } from '../controllers/outpassController.js';
import { getStudentRoomOccupants } from '../controllers/studentController.js';
import { getRoomOccupants, updateSuspension } from '../controllers/wardenController.js';
import { markGpsAttendance } from '../controllers/gpsAttendanceController.js';
import { confirmGpsAttendance, getGpsSessionSummary } from '../controllers/gpsAttendanceSessionController.js';
import { auth } from '../middleware/auth.js';
import { issueSessionToken } from '../services/sessionTokens.js';
import { issueGoogleLoginCode, prepareGoogleLogin } from '../services/googleLogin.js';
import { googleCallback, googleExchange } from '../controllers/authController.js';
import { apiPermission } from '../../shared/permissionRoutes.js';

process.env.JWT_SECRET = 'selected-security-controls-test-only';

const transaction = { LOCK: { UPDATE: 'UPDATE' } };
const mockTransactions = t => t.mock.method(sequelize, 'transaction', async callback => callback(transaction));
const response = () => Object.assign(new EventEmitter(), { code: 200, status(code) { this.code = code; return this; },
  json(body) { this.body = body; return this; }, set() { return this; },
  redirect(url) { this.code = 302; this.url = url; return this; } });
const invoke = async (controller, request) => {
  const res = response();
  await controller(request, res);
  return res;
};
const row = values => ({ ...values, async update(data) { Object.assign(this, data); }, setDataValue(key, value) { this[key] = value; } });

test('gate pass detail and history respect hostel scope and stale decisions fail', async t => {
  mockTransactions(t);
  const pass = row({ id: 42, hostel_id: 2, student_id: 6, status: 'pending', updatedAt: new Date() });
  const request = { user: { hostel_id: 2 }, params: { id: '42' }, query: {}, body: { version: '2025-01-01' } };
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);
  t.mock.method(Outpass, 'findAll', async ({ where, attributes }) => {
    if (where.student_id) {
      assert.equal(where.hostel_id, 2);
      assert.equal(where.student_id, 6);
      return [];
    }
    assert.equal(where.id, '42');
    assert.ok(attributes.exclude.includes('qr_token'));
    return where.hostel_id === 2 ? [pass] : [];
  });
  t.mock.method(Outpass, 'count', async ({ where }) => {
    assert.equal(where.hostel_id, 2);
    assert.equal(where.student_id, 6);
    return 0;
  });
  t.mock.method(Outpass, 'findOne', async () => pass);
  assert.equal((await invoke(getWardenOutpasses, { ...request, user: { hostel_id: 3 } })).code, 404);
  assert.equal((await invoke(getWardenOutpasses, request)).body.data.id, 42);
  assert.equal((await invoke(approveOutpass, request)).code, 409);
  assert.equal((await invoke(rejectOutpass, request)).code, 409);
  assert.equal(pass.status, 'pending');
});

test('warden decisions stay in the effective hostel and cannot bypass required parent consent', async t => {
  mockTransactions(t);
  let consent;
  const pending = row({ id: 42, hostel_id: 2, student_id: 6, status: 'pending', qr_token: null });
  t.mock.method(Outpass, 'findOne', async ({ where, ...options }) => {
    assert.equal(options.lock, 'UPDATE');
    return Number(where.id) === pending.id && where.hostel_id === pending.hostel_id ? pending : null;
  });
  t.mock.method(Outpass, 'findByPk', async () => pending);
  t.mock.method(Hostel, 'findByPk', async () => ({ parent_approval_required: true }));
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => null);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);
  t.mock.method(ParentStudent, 'findOne', async ({ where }) => where.parent_id === 7 && where.student_id === 6 ? {} : null);
  t.mock.method(OutpassParentDecision, 'findByPk', async () => consent);
  t.mock.method(OutpassParentDecision, 'create', async data => { consent = data; });

  const warden = { user: { userId: 5, hostel_id: 2 }, params: { id: '42' }, body: {} };
  const otherWarden = { ...warden, user: { userId: 9, hostel_id: 3 } };
  for (const controller of [approveOutpass, rejectOutpass]) {
    assert.equal((await invoke(controller, otherWarden)).code, 404);
  }
  assert.equal((await invoke(approveOutpass, warden)).code, 409);
  assert.equal(pending.qr_token, null);
  const parent = { ...warden, user: { userId: 7 }, body: { decision: 'approved' } };
  assert.equal((await invoke(decideParentOutpass, { ...parent, user: { userId: 8 } })).code, 404);
  assert.equal((await invoke(decideParentOutpass, parent)).code, 200);
  assert.equal((await invoke(approveOutpass, warden)).code, 200);
  assert.equal((await invoke(rejectOutpass, warden)).code, 409);
  assert.equal(pending.status, 'approved');
});

test('an existing approved outpass cannot be used for exit while required consent is missing', async t => {
  mockTransactions(t);
  const pass = row({ id: 42, hostel_id: 2, student_id: 6, status: 'approved',
    from_date: new Date(Date.now() - 60_000), to_date: new Date(Date.now() + 60_000) });
  t.mock.method(Outpass, 'findOne', async () => pass);
  t.mock.method(Hostel, 'findByPk', async () => ({ parent_approval_required: true }));
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => null);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);
  t.mock.method(OutpassParentDecision, 'findByPk', async () => null);
  const res = await invoke(scanOutpassQR, { body: { qrToken: 'fixture' } });
  assert.equal(res.code, 409);
  assert.match(res.body.message, /linked parent/);
  assert.equal(pass.status, 'approved');
});

test('both occupant queries bind room and resident to the authenticated hostel', async t => {
  const scoped = t.mock.method(RoomAllotment, 'findAll', async query => {
    assert.equal(query.where.room_id, '20');
    assert.equal(query.include.find(item => item.model === HostelRoom).where.hostel_id, 3);
    assert.equal(query.include.find(item => item.model === User).where.hostel_id, 3);
    const student = { userId: 10, userName: 'Resident' };
    return [{ student_id: 10, AllotmentStudent: student }];
  });
  for (const controller of [getStudentRoomOccupants, getRoomOccupants]) {
    const res = await invoke(controller, { params: { id: '20' }, user: { hostel_id: 3 } });
    assert.equal(res.code, 200);
    assert.equal(res.body.data.length, 1);
  }
  assert.equal(scoped.mock.callCount(), 2);
});

test('suspension mutations load student display attributes only', async t => {
  t.mock.method(Suspension, 'findOne', async ({ include }) => {
    assert.deepEqual(include[0].where, { hostel_id: 3 });
    assert.deepEqual(include[0].attributes, ['userId', 'userName', 'roll_number']);
    return row({ Student: { userId: 12, userName: 'Resident' } });
  });
  const res = await invoke(updateSuspension, { params: { id: '4' }, user: { hostel_id: 3 }, body: { status: 'active' } });
  assert.equal(res.code, 200);
  assert.equal(Object.hasOwn(res.body.data.Student, 'password'), false);
});

test('GPS submissions stay advisory until a warden for the same hostel confirms them', async t => {
  mockTransactions(t);
  const session = { id: 3, hostel_id: 7, attendance_date: '2026-12-08', session: 'EVENING',
    start_time: new Date(Date.now() - 20_000), end_time: new Date(Date.now() + 60_000),
    geofence_lat: 11, geofence_lng: 12, is_active: true };
  let claim;
  let record;
  t.mock.method(GPSAttendanceSession, 'findOne', async ({ where }) => where.hostel_id === 7 ? session : null);
  t.mock.method(GPSAttendanceClaim, 'findOne', async () => claim);
  t.mock.method(GPSAttendanceClaim, 'upsert', async data => { claim = row(data); });
  t.mock.method(GPSAttendance, 'findOne', async () => record);
  t.mock.method(GPSAttendance, 'create', async data => { record = row(data); });
  t.mock.method(Role, 'findAll', async () => [{ roleId: 3 }]);
  t.mock.method(User, 'findOne', async ({ where }) => where.hostel_id === 7 && where.userId === 11 ? { userId: 11 } : null);

  const submitted = await invoke(markGpsAttendance, { user: { userId: 11, hostel_id: 7 },
    body: { latitude: 11, longitude: 12, status: 'P' } });
  assert.equal(submitted.code, 202);
  assert.equal(submitted.body.status, 'PENDING');
  assert.equal(record, undefined);
  const verify = hostel_id => invoke(confirmGpsAttendance, { user: { userId: 18, hostel_id }, params: { id: '3' }, body: { student_id: 11 } });
  assert.equal((await verify(8)).code, 409);
  assert.equal(record, undefined);
  assert.equal((await verify(7)).code, 200);
  assert.equal(record.status, 'P');
  assert.equal(claim.verified_by, 18);
  assert.equal(apiPermission('/api/attendance/gps/session/3/confirm', 'POST', 'warden').any[0].action, 'edit');
});

test('GPS session summary queries active boolean users and surfaces unverified check-ins to the warden', async t => {
  mockTransactions(t);
  const session = {
    id: 3, hostel_id: 7, attendance_date: '2026-12-08', session: 'EVENING',
    start_time: new Date(Date.now() - 20_000), end_time: new Date(Date.now() + 60_000),
    geofence_lat: 11, geofence_lng: 12, is_active: true
  };
  let claim;
  let record;
  t.mock.method(GPSAttendanceSession, 'findOne', async ({ where }) => where.hostel_id === 7 ? session : null);
  t.mock.method(Role, 'findAll', async () => [{ roleId: 3 }]);
  t.mock.method(User, 'findAll', async ({ where }) => {
    assert.equal(where.status, true);
    assert.equal(where.hostel_id, 7);
    return [{ userId: 11, userName: 'Arun', roll_number: '23CS01' }];
  });
  t.mock.method(User, 'findOne', async ({ where }) => where.hostel_id === 7 && where.userId === 11 ? { userId: 11 } : null);
  t.mock.method(GPSAttendanceClaim, 'findOne', async () => claim);
  t.mock.method(GPSAttendanceClaim, 'upsert', async data => { claim = row(data); });
  t.mock.method(GPSAttendanceClaim, 'findAll', async () => (claim && !claim.verified_by ? [claim] : []));
  t.mock.method(GPSAttendance, 'findAll', async () => (record ? [record] : []));
  t.mock.method(GPSAttendance, 'findOne', async () => record);
  t.mock.method(GPSAttendance, 'create', async data => { record = row(data); });

  const submitted = await invoke(markGpsAttendance, {
    user: { userId: 11, hostel_id: 7 },
    body: { latitude: 11, longitude: 12 }
  });
  assert.equal(submitted.code, 202);

  const beforeVerify = await invoke(getGpsSessionSummary, {
    user: { userId: 18, hostel_id: 7 },
    params: { id: '3' }
  });
  assert.equal(beforeVerify.code, 200);
  assert.equal(beforeVerify.body.summary.length, 1);
  assert.equal(beforeVerify.body.summary[0].status, 'CHECKED_IN');

  const verified = await invoke(confirmGpsAttendance, {
    user: { userId: 18, hostel_id: 7 },
    params: { id: '3' },
    body: { student_id: 11 }
  });
  assert.equal(verified.code, 200);

  const afterVerify = await invoke(getGpsSessionSummary, {
    user: { userId: 18, hostel_id: 7 },
    params: { id: '3' }
  });
  assert.equal(afterVerify.code, 200);
  assert.equal(afterVerify.body.summary[0].status, 'P');
});

test('User status hook normalizes Op.in and nested Op.or string filters to booleans', async () => {
  const where = { status: { [Op.in]: ['Active', 'active'] }, [Op.or]: [{ status: 'Inactive' }] };
  await User.runHooks('beforeFind', { where });
  assert.deepEqual(where.status[Op.in], [true, true]);
  assert.equal(where[Op.or][0].status, false);
});

test('Google handoff needs the original verifier and can be redeemed only once', async t => {
  mockTransactions(t);
  let record;
  const account = { userId: 1, password: 'current-test-hash', status: true, role: { roleName: 'student' } };
  t.mock.method(User, 'findByPk', async () => account);
  t.mock.method(GoogleLoginGrant, 'destroy', async () => {});
  t.mock.method(GoogleLoginGrant, 'create', async data => { record = { ...data, async destroy() { record = null; } }; });
  t.mock.method(GoogleLoginGrant, 'findOne', async ({ where, lock }) => {
    assert.equal(lock, 'UPDATE');
    return record?.code_hash === where.code_hash && record.challenge === where.challenge && record.expires_at > where.expires_at[Op.gt]
      ? record : null;
  });
  const flow = prepareGoogleLogin();
  assert.equal(flow.challenge, createHash('sha256').update(flow.verifier).digest('hex'));
  const code = await issueGoogleLoginCode(account, flow.challenge);
  assert.notEqual(record.code_hash, code);
  const exchange = verifier => invoke(googleExchange, { body: { code, verifier } });
  assert.equal((await exchange(prepareGoogleLogin().verifier)).code, 401);
  assert.equal((await exchange(flow.verifier)).code, 200);
  assert.equal((await exchange(flow.verifier)).code, 401);
  const missingState = await invoke(googleCallback, { session: {} });
  assert.match(missingState.url, /error=access_denied$/);
});

test('Google authorization state is single-use and bound to the initiating browser session', async () => {
  process.env.GOOGLE_CLIENT_ID ||= 'fixture-client';
  process.env.GOOGLE_CLIENT_SECRET ||= 'fixture-secret';
  process.env.GOOGLE_CALLBACK_URL ||= 'http://localhost/api/auth/google/callback';
  const { default: passport } = await import('../config/passport.js');
  const stateStore = passport._strategy('google')._stateStore;
  const browser = { session: {} };
  const state = await new Promise((resolve, reject) => stateStore.store(browser, (error, value) => error ? reject(error) : resolve(value)));
  assert.ok(state);
  const verify = (request, value) => new Promise((resolve, reject) => {
    stateStore.verify(request, value, (error, valid) => error ? reject(error) : resolve(valid));
  });
  assert.equal(await verify({ session: {} }, state), false);
  assert.equal(await verify(browser, state), true);
  assert.equal(await verify(browser, state), false);
});

test('a password change invalidates both previous and unbound sessions', async t => {
  const account = { userId: 5, role: { roleName: 'admin' }, password: 'old-test-hash', status: true,
    toJSON() { return { userId: this.userId, password: this.password }; } };
  t.mock.method(User, 'findByPk', async () => account);
  const old = issueSessionToken(account, 'admin');
  const beforeRollout = jwt.sign({ userId: 5, role: 'admin' }, process.env.JWT_SECRET);
  account.password = 'new-test-hash';
  const request = async token => {
    const res = response();
    const req = { header: () => `Bearer ${token}`, get: () => undefined, originalUrl: '/api/auth/profile', method: 'GET' };
    await auth(req, res, () => res.json(req.user));
    return res;
  };
  assert.equal((await request(old)).body.code, 'SESSION_EXPIRED');
  assert.equal((await request(beforeRollout)).body.code, 'SESSION_EXPIRED');
  const current = await request(issueSessionToken(account, 'admin'));
  assert.equal(current.code, 200);
  assert.equal(Object.hasOwn(current.body, 'password'), false);
});
