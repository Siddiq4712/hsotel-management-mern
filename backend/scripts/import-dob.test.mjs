import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { User, Role, Enrollment, Session, Hostel, RoomAllotment, ParentStudent, sequelize } from '../models/index.js';
import { bulkEnrollStudents, enrollStudent, syncErpRecords } from '../controllers/wardenController.js';
import { login, completeStudentActivation } from '../controllers/authController.js';
import { GuardianLoginOverride } from '../models/parentPhoneAccount.js';
import { defaultPermissions } from '../../shared/permissions.js';

const patches = [];
const patch = (object, key, value) => { patches.push([object, key, object[key]]); object[key] = value; };
after(() => { for (const [object, key, value] of patches.reverse()) object[key] = value; });
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
const student = { userName: 'EXAMPLE STUDENT', roll_number: '24100001', erp_batch_year: 2024, gender: 'male', date_of_birth: '2006-02-01' };
function fixtures({ existing = false, dob = '2006-02-01', approved = true, fromIms = true, relatives = [] } = {}) {
  const created = [], updated = [], links = [];
  const transaction = { LOCK: { UPDATE: 'UPDATE', SHARE: 'SHARE' }, commit: async () => {}, rollback: async () => {} };
  const batch = { id: 3, hostel_id: 2, erp_batch_year: 2024, gender: 'male', name: '2024-2028', is_active: true };
  const row = { ...student, name: student.userName, id: 4, ims_user_id: 5, student_type: 'Hosteller',
    pending: approved ? 0 : 1, tutor_approval_status: approved ? 1 : 0, date_of_birth: dob };
  const enrollment = { roll_number: student.roll_number, student_id: 7, session_id: 3, hostel_id: 2, college: 'nec', status: 'active' };
  let stored = existing ? { userId: 7, userName: 'OLD NAME', roleId: 1, password: 'existing-hash',
    status: true, hostel_id: 2, resident_type: 'student', roll_number: student.roll_number } : null;
  const decorate = data => {
    data.update = async values => { updated.push(values); Object.assign(data, values); };
    return data;
  };
  patch(sequelize, 'transaction', async (options, fn) => (typeof options === 'function' ? options : fn)?.(transaction) ?? transaction);
  patch(sequelize, 'query', async (sql) => {
    if (sql.includes('relation_details')) return relatives;
    if (!fromIms || sql.includes(' IN (:rolls)')) return [];
    return [row];
  });
  patch(Role, 'findOne', async options => ({
    roleId: Reflect.ownKeys(options.where.roleName).some(key => options.where.roleName[key] === 'parent') ? 2 : 1
  }));
  patch(Role, 'findByPk', async () => ({ roleName: 'student' }));
  patch(Role, 'findAll', async () => [{ roleId: 1 }]);
  patch(Session, 'findAll', async () => [{ ...batch, toJSON: () => batch }]);
  patch(Hostel, 'findAll', async () => [{ id: 2, name: 'Hostel II', is_active: true }]);
  patch(Hostel, 'findByPk', async () => ({ id: 2, name: 'Hostel II', is_active: true }));
  patch(Enrollment, 'findAll', async () => stored ? [{ ...enrollment, Student: stored }] : []);
  patch(Enrollment, 'findOne', async () => existing ? { ...enrollment, update: async () => {} } : null);
  patch(Enrollment, 'create', async data => data);
  patch(RoomAllotment, 'findAll', async () => []);
  patch(User, 'findOne', async options => {
    if (options.where.userMail && stored?.userMail !== options.where.userMail) return null;
    if (options.where.google_id && stored?.google_id !== options.where.google_id) return null;
    return stored && decorate(stored);
  });
  patch(User, 'findByPk', async () => stored && decorate(stored));
  patch(User, 'create', async data => {
    created.push({ ...data });
    if (data.roleId === 2) return { userId: 8, ...data };
    stored = { userId: 7, status: true, resident_type: 'student', ...data };
    return decorate(stored);
  });
  patch(User, 'update', async (data, options) => {
    if (stored.password !== options.where.password) return [0];
    Object.assign(stored, data);
    return [1];
  });
  patch(ParentStudent, 'findOrCreate', async options => { links.push(options.where); });
  return { created, updated, links };
}
async function invoke(sync, dob = '2006-02-01', settings = { import_source: 'ims' }) {
  const res = response();
  const req = { user: { role: 'warden', hostel_id: 2 }, headers: {}, body: { students: [{ ...student, date_of_birth: dob }], ...settings } };
  await (sync ? syncErpRecords : bulkEnrollStudents)(req, res);
  return res;
}
for (const sync of [false, true]) {
  const label = sync ? 'IMS sync' : 'Selected IMS bulk import';
  test(`${label} hashes DDMMYYYY for a new student`, async () => {
    const f = fixtures();
    const res = await invoke(sync);
    assert.equal(res.code, 200);
    assert.equal(f.created.length, 1);
    assert.equal(f.created[0].must_change_password, true);
    assert.notEqual(f.created[0].password, '01022006');
    assert.equal(await bcrypt.compare('01022006', f.created[0].password), true);
    assert.equal(await bcrypt.compare('12345678', f.created[0].password), false);
  });
  test(`${label} reports missing DOB without creating credentials`, async () => {
    const f = fixtures({ dob: '' });
    const res = await invoke(sync, '');
    assert.equal(f.created.length, 0);
    if (!sync) assert.equal(res.body.data.errors.length, 1);
  });
  test(`${label} preserves existing passwords even when DOB is missing`, async () => {
    const f = fixtures({ existing: true, dob: '' });
    const res = await invoke(sync, '');
    assert.equal(res.body.data.errors.length, 0);
    assert.equal(f.created.length, 0);
    assert.equal(f.updated.length, 1);
    assert.equal(Object.hasOwn(f.updated[0], 'password'), false);
  });
}

test('IMS bulk import processes students in the order of their IMS names', async () => {
  const { created } = fixtures();
  const zoya = { ...student, id: 4, name: 'Zoya', student_type: 'Hosteller', pending: 0, tutor_approval_status: 1 };
  const amala = { ...zoya, id: 5, name: 'Amala', roll_number: '24100002' };
  patch(sequelize, 'query', async sql => sql.includes(' IN (:rolls)') ? [zoya, amala] : []);
  patch(User, 'findOne', async () => null);

  const res = await invoke(false, student.date_of_birth, {
    import_source: 'ims',
    student_order: 'name',
    students: [{ roll_number: zoya.roll_number, name: 'A' }, { roll_number: amala.roll_number, name: 'Z' }],
  });

  assert.equal(res.body.data.successful, 2);
  assert.deepEqual(created.map(row => row.roll_number), [amala.roll_number, zoya.roll_number]);
});

test('IMS bulk import applies department order before student roll order', async () => {
  const { created } = fixtures();
  const cse = { ...student, id: 4, name: 'Bala', department: 'CSE', student_type: 'Hosteller', pending: 0, tutor_approval_status: 1 };
  const civil1 = { ...cse, id: 5, name: 'Charu', department: 'Civil', roll_number: '24100002' };
  const civil2 = { ...civil1, id: 6, name: 'Devi', roll_number: '24100003' };
  patch(sequelize, 'query', async sql => sql.includes(' IN (:rolls)') ? [cse, civil2, civil1] : []);
  patch(User, 'findOne', async () => null);

  const res = await invoke(false, student.date_of_birth, {
    import_source: 'ims',
    department_order: 'alphabetical',
    student_order: 'roll_number',
    students: [cse, civil2, civil1].map(({ roll_number }) => ({ roll_number })),
  });

  assert.equal(res.body.data.successful, 3);
  assert.deepEqual(created.map(row => row.roll_number), [civil1.roll_number, civil2.roll_number, cse.roll_number]);
});

test('Excel imports hash the warden password without requiring DOB', async () => {
  const f = fixtures({ dob: '' });
  const res = await invoke(false, '', { import_source: 'excel', default_password: 'WardenTestPass' });
  assert.equal(res.code, 200);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].must_change_password, true);
  assert.equal(await bcrypt.compare('WardenTestPass', f.created[0].password), true);
  assert.notEqual(f.created[0].password, 'WardenTestPass');
});
test('Excel imports reject a missing or short default password', async () => {
  for (const password of [undefined, '', '12345']) {
    const f = fixtures();
    const res = await invoke(false, '', { import_source: 'excel', default_password: password });
    assert.equal(res.code, 400);
    assert.equal(f.created.length, 0);
  }
});
test('Excel reimports preserve existing passwords', async () => {
  const f = fixtures({ existing: true, dob: '' });
  const res = await invoke(false, '', { import_source: 'excel', default_password: 'WardenTestPass' });
  assert.equal(res.body.data.errors.length, 0);
  assert.equal(f.created.length, 0);
  assert.equal(Object.hasOwn(f.updated[0], 'password'), false);
});
test('an API import cannot substitute the Excel password for a missing DOB', async () => {
  const f = fixtures({ dob: '' });
  const res = await invoke(false, '', { import_source: 'api', default_password: 'WardenTestPass' });
  assert.equal(f.created.length, 0);
  assert.equal(res.body.data.errors.length, 1);
});

test('pending IMS tutor approval blocks staff import and first login', async () => {
  const f = fixtures({ approved: false });
  const imported = await invoke(false);
  assert.equal(imported.body.data.errors.length, 1);
  const res = response();
  await login({ body: { roll_number: student.roll_number, password: '01022006' } }, res);
  assert.equal(res.code, 400);
  assert.equal(f.created.length, 0);
});

test('IMS import saves only selected guardian overrides and preserves student approval rules', async () => {
  const relatives = [
    { id: 10, name: 'Guardian', relationship: 'Mother', phone: '9876543210', pending: 1 },
    { id: 11, name: 'Other guardian', relationship: 'Father', phone: '9876543211', pending: 1 },
  ];
  const f = fixtures({ approved: false, relatives });
  const overrides = [];
  patch(GuardianLoginOverride, 'findOne', async () => null);
  patch(GuardianLoginOverride, 'upsert', async (values, { transaction }) => {
    assert.ok(transaction.LOCK.UPDATE);
    overrides.push(values);
  });
  const body = { import_source: 'ims', override_tutor_approval: true, students: [{ ...student,
    guardian_login_overrides: [{ relation_id: '10', phone: '+91 9876543210' }],
  }] };
  const warden = { user: { role: 'warden', userId: 80, hostel_id: 2 }, screenPermissions: { grants: defaultPermissions() } };
  const pending = response();
  await bulkEnrollStudents({ ...warden, body }, pending);
  assert.match(pending.body.data.errors[0].error, /approved by their tutor/);
  assert.equal(f.created.length, 0);
  assert.equal(overrides.length, 0);

  const imported = response();
  await bulkEnrollStudents({ user: { role: 'admin', userId: 90 }, staffWorkspace: { hostel: { id: 2 } }, body }, imported);
  assert.equal(imported.body.data.successful, 1);
  assert.equal(f.created.length, 1);
  assert.deepEqual(overrides, [{ student_id: 7, relation_id: '10', hostel_id: 2, phone: '9876543210', enabled: true, updated_by: 90 }]);
  assert.deepEqual(imported.body.data.guardianOverrides, [{ roll_number: student.roll_number, relation_ids: ['10'] }]);
  assert.equal(f.links.length, 0);

  const existing = fixtures({ existing: true, approved: false, relatives });
  body.students[0].guardian_overrides_only = true;
  const denied = response();
  warden.screenPermissions.grants.warden.students = ['view', 'create'];
  await bulkEnrollStudents({ ...warden, body }, denied);
  assert.match(denied.body.data.errors[0].error, /Students edit permission/);
  const allowed = response();
  warden.screenPermissions.grants.warden.students.push('edit');
  await bulkEnrollStudents({ ...warden, body }, allowed);
  assert.equal(allowed.body.data.successful, 1);
  assert.equal(overrides.at(-1).updated_by, 80);
  assert.equal(existing.updated.length, 0);
  assert.equal(existing.created.length, 0);
});

test('first roll-number sign-in creates one student and approved parent, then requires password setup', async () => {
  process.env.JWT_SECRET ||= 'local-test-signing-secret';
  const f = fixtures({ relatives: [
    { name: 'Example Parent', relationship: 'Mother', email: 'parent@example.test', pending: 0, tutor_approval_status: 1 },
    { name: 'Pending Parent', relationship: 'Father', email: 'pending@example.test', pending: 1, tutor_approval_status: 0 }
  ] });
  const attempt = response();
  await login({ body: { roll_number: student.roll_number, password: '02022006' } }, attempt);
  assert.equal(attempt.code, 400);
  assert.equal(f.created.length, 0);
  const res = response();
  await login({ body: { roll_number: student.roll_number, password: '01022006' } }, res);
  assert.ok(res.body.activationToken);
  assert.equal(res.body.token, undefined);
  assert.equal(f.created[0].userMail, null);
  assert.equal(f.created[1].userMail, 'parent@example.test');
  assert.deepEqual(f.links, [{ parent_id: 8, student_id: 7 }]);
  const setup = { body: { activationToken: res.body.activationToken, newPassword: 'NewHostelPass123', confirmPassword: 'NewHostelPass123' } };
  const done = response();
  await completeStudentActivation(setup, done);
  assert.ok(done.body.token);
  const replay = response();
  await completeStudentActivation(setup, replay);
  assert.equal(replay.code, 401);
  const signedIn = response();
  await login({ body: { roll_number: student.roll_number, password: 'NewHostelPass123' } }, signedIn);
  assert.ok(signedIn.body.token);
  assert.equal(f.created.length, 2);
});

test('only a verified college Google identity can provision a student from IMS', async () => {
  patch(process.env, 'GOOGLE_CLIENT_ID', 'test-client');
  patch(process.env, 'GOOGLE_CLIENT_SECRET', 'test-secret');
  patch(process.env, 'IMS_GOOGLE_DOMAIN', 'college.test');
  const { default: passport } = await import('../config/passport.js');
  const verify = profile => new Promise((resolve, reject) => {
    passport._strategy('google')._verify('', '', profile, (error, user) => error ? reject(error) : resolve(user));
  });
  const profile = { id: 'test-google-subject', emails: [{ value: 'student@college.test' }],
    _json: { email_verified: true, hd: 'college.test' } };
  const f = fixtures();
  assert.equal(await verify({ ...profile, _json: { email_verified: true } }), false);
  assert.equal(await verify({ ...profile, _json: { email_verified: false, hd: 'college.test' } }), false);
  assert.equal(f.created.length, 0);
  const studentAccount = await verify(profile);
  assert.equal(studentAccount.roll_number, student.roll_number);
  assert.equal(studentAccount.google_id, profile.id);
  assert.equal(studentAccount.userMail, 'student@college.test');
  assert.equal(studentAccount.must_change_password, true);
  assert.equal((await verify(profile)).userId, studentAccount.userId);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].must_change_password, true);
});
test('manual student enrollment sets must_change_password=true by default', async () => {
  const f = fixtures({ fromIms: false });
  const res = response();
  await enrollStudent({ user: { role: 'warden', hostel_id: 2 }, body: { ...student } }, res);
  assert.equal(res.code, 201);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].must_change_password, true);
});
