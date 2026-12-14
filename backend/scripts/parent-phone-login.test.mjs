import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { parentPhoneLogin } from '../controllers/authController.js';
import { Enrollment, ParentStudent, Role, User, sequelize } from '../models/index.js';
import { GuardianLoginOverride, ParentPhoneAccount } from '../models/parentPhoneAccount.js';
import { authenticateParentByPhone, decorateGuardianLoginOverrides, normalizeParentPhone, setGuardianLoginOverride } from '../services/parentPhoneLogin.js';
import { updateGuardianLoginOverride } from '../controllers/wardenController.js';
import { matchesCredentialBinding } from '../services/sessionTokens.js';
import { installAdminWorkspace } from '../middleware/adminWorkspace.js';

test('parent number formats share one normalized login identifier', () => {
  for (const phone of ['9876543210', '+91 98765-43210', '09876543210', '00919876543210']) {
    assert.equal(normalizeParentPhone(phone), '9876543210');
  }
  assert.equal(normalizeParentPhone('+1 9876543210'), null);
  assert.equal(normalizeParentPhone('98765,43210'), null);
});

test('parent sign-in explains missing and invalid input before looking up accounts', async t => {
  const query = t.mock.method(sequelize, 'query', async () => assert.fail('Invalid input must not query IMS'));
  const cases = [
    ['', '', /enter your registered mobile number/i],
    ['1234567890', '01022006', /valid 10-digit Indian mobile number/i],
    ['9876543210', '', /enter the student’s date of birth/i],
    ['9876543210', '31/02/2006', /valid student date of birth/i],
  ];
  for (const [parentPhone, studentDob, expected] of cases) {
    const res = { set() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await parentPhoneLogin({ path: '/login', body: { parentPhone, studentDob } }, res);
    assert.equal(res.code, 400);
    assert.match(res.body.message, expected);
  }
  assert.equal(query.mock.callCount(), 0);
});

test('phone login creates and reuses a child-specific account only after eligible enrollment', async context => {
  const { mock } = context;
  const secret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'parent-phone-test-only';
  context.after(() => {
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
  });
  const phone = '9876543210';
  const student = { userId: 42, userName: 'Student', roleId: 2, hostel_id: 7, roll_number: '24100042' };
  const row = { ims_user_id: 11, roll_number: student.roll_number, student_type: 'Hosteller',
    date_of_birth: '2006-02-01', pending: 1, tutor_approval_status: 0, parents_phone: phone };
  const guardian = { id: 10, ims_user_id: 11, phone: `+91 ${phone}`, relationship: 'Mother',
    name: 'Guardian', pending: 0, tutor_approval_status: 1 };
  let rows = [row];
  let relatives = [guardian];
  let students = [];
  let enrollments = [];
  let mapping = null;
  let parent = null;
  let links = [];
  let override = null;
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  mock.method(sequelize, 'transaction', async work => work(transaction));
  mock.method(sequelize, 'query', async (sql, { replacements }) => {
    if (sql.includes('.student_details')) {
      if (replacements.dob) {
        assert.doesNotMatch(sql, /s\.(pending|tutor_approval_status)\s*=/);
        return rows.filter(value => replacements.dob === value.date_of_birth);
      }
      return rows.filter(value => replacements.roll === value.roll_number);
    }
    if (sql.includes('.relation_details')) return relatives.filter(value => replacements.userIds.includes(value.ims_user_id));
    assert.fail('Unexpected IMS query');
  });
  mock.method(User, 'findAll', async ({ where }) => students.filter(value => where.roll_number[Op.in].includes(value.roll_number)));
  mock.method(User, 'findOne', async ({ where }) => students.find(value => value.userId === where.userId && value.hostel_id === where.hostel_id));
  mock.method(Role, 'findAll', async () => [{ roleId: 2, roleName: 'student' }]);
  mock.method(Enrollment, 'findAll', async ({ where }) => enrollments.filter(value => value.status === where.status));
  mock.method(Enrollment, 'findOne', async ({ where }) => enrollments.find(value => value.student_id === where.student_id && value.status === where.status));
  mock.method(Role, 'findOne', async () => ({ roleId: 8 }));
  mock.method(User, 'findByPk', async id => Number(id) === student.userId ? { get: key => student[key] } : parent);
  mock.method(User, 'update', async fields => Object.assign(parent, fields));
  const createParent = mock.method(User, 'create', async data => (parent = { ...data, userId: 90, status: true }));
  mock.method(ParentStudent, 'create', async data => links.push(data));
  mock.method(ParentStudent, 'findAll', async () => links);
  mock.method(ParentPhoneAccount, 'findOne', async () => mapping);
  mock.method(ParentPhoneAccount, 'create', async data => (mapping = data));
  mock.method(GuardianLoginOverride, 'findAll', async ({ where }) => override?.enabled && (where.phone == null || where.phone === override.phone) ? [override] : []);
  mock.method(GuardianLoginOverride, 'findOne', async ({ where }) => where.relation_id === override?.relation_id ? override : null);
  mock.method(GuardianLoginOverride, 'upsert', async data => (override = data));

  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);
  students = [student];
  enrollments = [{ student_id: 42, roll_number: student.roll_number, hostel_id: 7, status: 'inactive', college: null }];
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);
  enrollments[0].status = 'active';
  assert.equal(await authenticateParentByPhone(phone, '02022006'), null);
  assert.equal(await authenticateParentByPhone('9876543200', '01022006'), null);
  relatives = [];
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null, 'pending student’s unnamed parent number does not grant access');
  relatives = [guardian];
  guardian.pending = 1;
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);
  const decision = { studentId: 42, hostelId: 7, studentRoleIds: [2], relationId: '10', expectedPhone: phone, enabled: true, actorId: 78 };
  await assert.rejects(setGuardianLoginOverride({ ...decision, hostelId: 8 }), { status: 404 });
  await assert.rejects(setGuardianLoginOverride({ ...decision, expectedPhone: '9876543200' }), { status: 409 });
  assert.equal(await setGuardianLoginOverride(decision), true);
  assert.equal(override.updated_by, 78);
  override.hostel_id = 8;
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);
  override.hostel_id = 7;
  const profile = await decorateGuardianLoginOverrides({ admission: { approved: false, type: 'Hosteller' }, relatives: [guardian] },
    { studentId: 42, hostelId: 7, canEdit: true });
  assert.equal(profile.relatives[0].loginOverride, true);
  assert.equal(profile.relatives[0].canOverrideLogin, true);
  guardian.phone = '9876543200';
  assert.equal(await authenticateParentByPhone(guardian.phone, '01022006'), null);
  guardian.phone = phone;

  const first = await authenticateParentByPhone(phone, '01022006');
  assert.equal(first.roleId, 8);
  assert.equal(first.userName, 'Guardian');
  assert.notEqual(first.password, '01022006');
  assert.deepEqual(links, [{ parent_id: 90, student_id: 42 }]);
  assert.equal(await authenticateParentByPhone(`+91 ${phone}`, '01/02/2006'), first);
  assert.equal(createParent.mock.callCount(), 1);

  mock.method(Role, 'findByPk', async () => ({ roleName: 'parent' }));
  let claims;
  for (const path of ['/login', '/mobile/login']) {
    const res = {
      set: mock.fn(),
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; },
    };
    await parentPhoneLogin({ path, body: { parentPhone: phone, studentDob: '01022006' } }, res);
    assert.equal(res.body.success, true);
    assert.equal(res.body.user.role, 'parent');
    const token = jwt.verify(res.body.token, process.env.JWT_SECRET);
    assert.equal(token.userId, first.userId);
    assert.equal(Boolean(token.mobile), path === '/mobile/login');
    assert.equal(res.body.activationToken, undefined);
    claims = token;
  }
  assert.equal(matchesCredentialBinding(first, claims.credential), true);
  assert.equal(await setGuardianLoginOverride({ ...decision, enabled: false }), false);
  assert.equal(matchesCredentialBinding(first, claims.credential), false);
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);

  let adminOverrideRoute;
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'delete'].map(method => [method, (_path, handler) => {
    adminOverrideRoute = handler;
  }]));
  installAdminWorkspace(router, 'warden');
  router.put('/students/:student_id/guardians/:relation_id/login-override', updateGuardianLoginOverride);
  const adminDecision = async (hostelId, enabled) => {
    const req = {
      user: { role: 'admin', userId: 99 }, staffWorkspace: { role: 'warden', hostel: { id: hostelId } },
      params: { student_id: String(student.userId), relation_id: '10' }, query: {}, body: { enabled, phone }, get() {},
    };
    const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    await adminOverrideRoute(req, res);
    return res;
  };
  assert.equal((await adminDecision(8, true)).statusCode, 403);
  assert.equal((await adminDecision(7, true)).body.data.loginOverride, true);
  assert.equal(override.updated_by, 99);
  assert.equal(await authenticateParentByPhone(phone, '01022006'), first);
  assert.equal((await adminDecision(7, false)).body.data.loginOverride, false);
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);

  guardian.pending = 0;
  assert.equal(await authenticateParentByPhone(phone, '01022006'), first);

  const sibling = { ...student, userId: 43, roll_number: '24100043' };
  rows = [...rows, { ...row, ims_user_id: 12, roll_number: sibling.roll_number }];
  relatives = [...relatives, { ...guardian, id: 20, ims_user_id: 12 }];
  students = [...students, sibling];
  enrollments.push({ ...enrollments[0], student_id: 43, roll_number: sibling.roll_number });
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);
  enrollments[1].status = 'inactive';
  links = [];
  assert.equal(await authenticateParentByPhone(phone, '01022006'), null);
  assert.equal(createParent.mock.callCount(), 1);
});

test('guardian login override rejects the parent role', async () => {
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  await updateGuardianLoginOverride({ user: { role: 'parent' } }, res);
  assert.equal(res.statusCode, 403);
});
