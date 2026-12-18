import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchTutor, tutorAction, resendTutorMail, mailStatus } from '../services/exitTutorMail.js';
import { tutorMailEnabled } from '../services/exitMailConfig.js';
import { emailPage } from '../routes/checkoutEmail.js';
import { ExitEvent, ExitTask, ExitItem } from '../models/exitRequest.js';
import { ist } from '../../shared/exitGateSchedule.js';

Object.assign(process.env, {
  EXIT_TUTOR_EMAIL: 'true',
  SMTP_USER: 'fixture',
  SMTP_PASSWORD: 'fixture',
  BACKEND_URL: 'https://test.invalid',
});
function fixture(t) {
  const hour = 3600000,
    now = Date.now();
  const row = {
    id: 77,
    student_id: 10,
    status: 'Pending',
    history: [],
    createdAt: new Date(),
    trip: {
      depart: ist(now + 48 * hour),
      returnAt: ist(now + 72 * hour),
      reason: '<script>bad()</script>',
      destination: 'Test',
    },
    items: [
      {
        name: 'Checkout',
        status: 'Pending',
        requirement: 'Required',
        current: ['Tutor'],
        documentVersion: 1,
        tasks: [
          { role: 'Tutor', stage: 0, done: false },
          { role: 'Warden', stage: 1, done: false },
        ],
      },
    ],
    snapshot: {
      policy: { expiry: 12, events: [] },
      tutorDate: ist(now).slice(0, 10),
      resolved: { plans: { Checkout: { access: { Tutor: 'Approve', Warden: 'Approve' } } } },
    },
    async update(patch) {
      Object.assign(this, patch);
    },
  };
  const identity = {
    student: { roll_number: '001', userName: 'Sample' },
    tutor: { staffId: 33, name: 'Tutor A' },
    email: 'tutor@example.invalid',
  };
  const inbox = [];
  for (const model of [ExitTask, ExitItem]) t.mock.method(model, 'upsert', async () => {});
  t.mock.method(ExitEvent, 'count', async () => 0);
  t.mock.method(ExitEvent, 'bulkCreate', async () => {});
  let mutex = Promise.resolve();
  const deps = {
    lock: (id, fn) => {
      const result = mutex.then(() => fn(row.id === id ? row : null, {}));
      mutex = result.catch(() => {});
      return result;
    },
    resolve: async () => identity,
    send: async (message) => {
      inbox.push(message);
      return { success: true };
    },
  };
  const send = (at = now) => dispatchTutor(row.id, { ...deps, now: at });
  const token = () => inbox.at(-1).text.match(/token=([^&]+)/)[1];
  const act = (values) => tutorAction({ token: token(), action: 'Approve', ...values }, deps);
  return { hour, now, row, identity, inbox, send, token, act, deps };
}
test('only a configured HTTPS mail channel can replace the screen', () => {
  assert.ok(tutorMailEnabled());
  process.env.EXIT_TUTOR_EMAIL = 'false';
  assert.equal(tutorMailEnabled(), false);
  process.env.EXIT_TUTOR_EMAIL = 'true';
});
test('one message, read-only confirmation, one decision under concurrent submissions', async (t) => {
  const { send, inbox, row, token, act, deps } = fixture(t);
  await Promise.all([send(), send()]);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].to, 'tutor@example.invalid');
  assert.ok(!inbox[0].html.includes('<script>'));
  assert.ok(!JSON.stringify(row).includes(token()));
  const res = {
    set() {
      return this;
    },
    status(n) {
      this.code = n;
      return this;
    },
    type() {
      return this;
    },
    send(s) {
      this.page = s;
    },
  };
  await emailPage((args) => tutorAction(args, deps))(
    { method: 'GET', query: { token: token(), action: 'Approve', confirm: true } },
    res,
  );
  assert.match(res.page, /Confirm approval/);
  assert.doesNotMatch(res.page, /<script>/);
  assert.equal(row.history.length, 0);
  const results = await Promise.allSettled([act({ confirm: true }), act({ confirm: true })]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(row.history.length, 1);
  assert.equal(row.history[0].channel, 'email');
  assert.equal(row.history[0].imsStaffId, 33);
  assert.deepEqual(row.items[0].current, ['Warden']);
  assert.equal(row.status, 'Pending');
});
test('rejection needs a reason and closes checkout', async (t) => {
  const { send, row, act } = fixture(t);
  await send();
  await assert.rejects(act({ action: 'Reject', confirm: true, note: ' ' }), { status: 400 });
  await act({ action: 'Reject', confirm: true, note: 'Exam scheduled' });
  assert.equal(row.status, 'Rejected');
  assert.equal(row.history[0].note, 'Exam scheduled');
});
test('resend revokes old link, reminder is bounded, stale assignment or document is blocked', async (t) => {
  const { send, row, act, token, inbox, identity, hour, now } = fixture(t);
  await send(now - 2 * 60000);
  const old = token();
  await resendTutorMail(row, { id: 7 }, {});
  await assert.rejects(act({ token: old }), { status: 410 });
  await send();
  await send(now + 12 * hour);
  await send(now + 13 * hour);
  assert.equal(inbox.length, 3);
  assert.match(inbox.at(-1).subject, /Reminder/);
  await assert.rejects(act({ token: old }), { status: 410 });
  identity.tutor.staffId++;
  await assert.rejects(act({ confirm: true }), { status: 410 });
  identity.tutor.staffId--;
  row.items[0].documentVersion++;
  await assert.rejects(act({ confirm: true }), { status: 410 });
  row.items[0].documentVersion--;
  row.snapshot.tutorMail.expires = now;
  await assert.rejects(act({ confirm: true }), { status: 410 });
  assert.equal(row.history.length, 0);
});
test('failure is visible, cancelled and future-stage tasks cannot be emailed', async (t) => {
  const { row, send, deps, inbox, now } = fixture(t);
  row.items[0].current = ['Parent'];
  await send();
  row.items[0].current = ['Tutor'];
  row.status = 'Cancelled';
  await send();
  assert.equal(inbox.length, 0);
  row.status = 'Pending';
  deps.send = async () => ({ success: false });
  await send();
  assert.equal(mailStatus(row, now + 61000).canResend, true);
  assert.equal(mailStatus(row).label, 'Delivery failed');
});

test('IMS lookup, confirmation POST and permission revocation use the same assigned checkout', async (t) => {
  const { User, sequelize } = await import('../models/index.js');
  const { PermissionPolicy } = await import('../models/permissions.js');
  const { defaultPermissions } = await import('../../shared/permissions.js');
  const { row, identity, send, token, deps } = fixture(t);
  delete deps.resolve;
  row.hostel_id = 3;
  const grants = defaultPermissions();
  t.mock.method(PermissionPolicy, 'findByPk', async () => ({ grants }));
  t.mock.method(User, 'findByPk', async () => ({
    ...identity.student,
    hostel_id: 3,
    status: true,
    resident_type: 'student',
  }));
  t.mock.method(sequelize, 'query', async (sql) =>
    sql.includes('s.registerNumber') ? [{ staffId: 33 }] : [{ ...identity.tutor, email: identity.email }],
  );
  await send();
  assert.equal(row.snapshot.tutorMail.state, 'sent');
  const handler = emailPage((args) => tutorAction(args, deps));
  const res = {
    set() {
      return this;
    },
    status(n) {
      this.code = n;
      return this;
    },
    type() {
      return this;
    },
    send(s) {
      this.page = s;
    },
  };
  const body = { token: token(), action: 'Approve' };
  grants.tutor['tutor-portal'] = ['view'];
  await handler({ method: 'POST', body }, res);
  assert.equal(res.code, 403);
  assert.equal(row.history.length, 0);
  grants.tutor['tutor-portal'].push('approve');
  await handler({ method: 'POST', body }, res);
  assert.equal(res.code, 200);
  assert.match(res.page, /Approval recorded/);
  await handler({ method: 'POST', body }, res);
  assert.equal(res.code, 410);
  assert.equal(row.history.length, 1);
});

test('resend endpoint limits warden to visible requests in the assigned hostel', async (t) => {
  const { sequelize } = await import('../models/index.js');
  const { ExitRequest } = await import('../models/exitRequest.js');
  const { defaultPermissions } = await import('../../shared/permissions.js');
  const { default: router } = await import('../routes/exitApprovals.js');
  const { row, send, now } = fixture(t);
  await send(now - 120000);
  row.snapshot.resolved.plans.Checkout.access.Warden='Hidden';
  const grants = defaultPermissions();
  const handler = router.stack.find((l) => l.route?.path === '/:id/resend-tutor').route.stack[0].handle;
  const req = {
    user: { role: 'warden', userId: 23, hostel_id: 3 },
    params: { id: '77' },
    screenPermissions: { grants },
  };
  const res = {
    status(n) {
      this.code = n;
      return this;
    },
    sendStatus(n) {
      this.code = n;
    },
    json() {},
  };
  t.mock.method(sequelize, 'transaction', async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } }));
  t.mock.method(ExitRequest, 'findOne', async ({ where }) => {
    assert.deepEqual(where.hostel_id, [3]);
    assert.equal(where.id, 77);
    return row;
  });
  await handler(req, res);
  assert.equal(res.code, 404);
  row.snapshot.resolved.plans.Checkout.access.Warden = 'Approve';
  await handler(req, res);
  assert.equal(res.code, 202);
  assert.equal(row.snapshot.tutorMail.state, 'queued');
  await handler(req, res);
  assert.equal(res.code, 409);
  grants.warden['exit-approvals'] = ['view'];
  await handler(req, res);
  assert.equal(res.code, 403);
});
