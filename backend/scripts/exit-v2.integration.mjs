import { ExitRequest, ExitEvent } from '../models/exitRequest.js';
import { prepare, decide, indexRequest } from '../services/exitApprovals.js';
import { recordMovement } from '../services/exitMovement.js';
import { ist } from '../../shared/exitGateSchedule.js';
// Use a fresh, disposable MySQL schema. No production hostels are selected.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Hostel, HostelWorkflowSettings, sequelize, WorkflowSettingsChange } from '../models/index.js';
import { saveHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { publishOperations } from '../services/exitPublication.js';
import { defaults } from '../../frontend/src/components/workflow/simulation.js';
import { weeklyRows } from '../../shared/exitEvaluation.js';
import { convertExit } from '../../shared/exitWorkflowV2.js';

assert.equal(process.env.DB_NAME, 'test_exit');
const actor = { userId: 1, userName: 'Workflow fixture' };
const ids = [];
for (const end of ['05:15', '07:10']) {
  const hostel = await Hostel.create({ name: 'Test ' + randomUUID(), capacity: 5 });
  ids.push(hostel.id);
  const p = defaults();
  const policy = convertExit({ ...p, weekly: weeklyRows(p), officers: {} });
  policy.gate.exit = { mode: 'daily', start: '18:00', end, outside: 'Optional' };
  await saveHostelWorkflowSettings(hostel.id, null, actor, 0, {
    scope: 'hostel',
    entry: { reason: 'Fixture', policy },
  });
}
const [a, b] = ids;
process.env.HOSTEL_EXIT_V2_EDITOR_HOSTELS = ids.join(',');
const scope = { id: 'assigned', hostelIds: ids, canEdit: true, role: 'associate_warden' };
const body = {
  operationId: randomUUID(),
  schemaVersion: 2,
  revision: 1,
  revisions: { [a]: 1, [b]: 1 },
  reason: 'Evening verification',
  operations: [{ type: 'setGateStart', checkpoint: 'exit', start: '18:30' }],
};
const submit = (input, preview = false) => publishOperations(scope, input, actor, preview);
const load = (id) => HostelWorkflowSettings.findByPk(id);
try {
  const preview = await submit(body, true);
  assert.equal(preview.length, 2);
  assert.equal((await load(a)).revision, 1);
  await assert.rejects(submit({ ...body, revisions: { [a]: 1, [b]: 0 } }), (e) => e.status === 409);
  assert.equal((await load(a)).revision, 1);
  const writes = await Promise.allSettled([submit(body), submit({ ...body, operationId: randomUUID() })]);
  assert.equal(writes.filter((w) => w.status === 'fulfilled').length, 1, JSON.stringify(writes));
  const first = await WorkflowSettingsChange.findOne({ where: { hostel_id: a, revision: 2 } });
  const retry = { ...body, operationId: first.configuration.hostel_exit.hostel.operation.id };
  assert.ok((await submit(retry)).every((t) => t.retry));
  await assert.rejects(submit({ ...retry, reason: 'Different' }), (e) => e.status === 409);
  for (const [i, id] of ids.entries()) {
    const row = await load(id);
    assert.equal(row.revision, 2);
    const rule = row.configuration.hostel_exit.hostel.policy.gate.exit;
    assert.equal(rule.start, '18:30');
    assert.equal(rule.end, ['05:15', '07:10'][i]);
  }
  await submit({
    ...body,
    revisions: { [a]: 2, [b]: 2 },
    operationId: randomUUID(),
    operations: [{ type: 'restoreVersion', hostelId: a, revision: 1 }],
  });
  assert.equal((await load(a)).revision, 3);
  assert.equal((await load(a)).configuration.hostel_exit.hostel.policy.gate.exit.start, '18:00');
  assert.equal((await load(b)).revision, 2);
  console.log(
    'PASS: preview, two-hostel rollback, concurrent publication, retries, per-hostel boundaries, audited restore',
  );
  // Exercise the same locked aggregate and index writes used by the decision and movement routes.
  const policy = (await load(a)).configuration.hostel_exit.hostel.policy;
  const now = Date.now();
  const trip = { depart: ist(now - 60000), returnAt: ist(now + 3600000) };
  const snapshot = { policy, resolved: { follow: true, plans: { Checkout: policy.defaults.Checkout } } };
  const items = prepare(snapshot, [{ name: 'Checkout', requirement: 'Required', status: 'Pending' }]);
  const request = await ExitRequest.create({
    hostel_id: a,
    student_id: 1,
    status: 'Pending',
    items,
    trip,
    history: [],
    version: 3,
    snapshot,
  });
  const race = (fn) =>
    Promise.allSettled(
      [7, 8].map((id) =>
        sequelize.transaction(async (transaction) => {
          const row = await ExitRequest.findByPk(request.id, { transaction, lock: transaction.LOCK.UPDATE });
          const changes = fn(row, { id, name: 'Warden ' + id, role: 'Warden' });
          if (changes.duplicate) return 'duplicate';
          await row.update(
            { history: changes.history, status: changes.status, items: changes.items || row.items },
            { transaction },
          );
          await indexRequest(row, transaction);
          return 'written';
        }),
      ),
    );
  const decisions = await race((row, actor) =>
    decide(row, actor, { action: 'Approved', selected: ['Checkout'], revision: 0 }),
  );
  assert.equal(decisions.filter((r) => r.value === 'written').length, 1);
  assert.equal(decisions.filter((r) => r.reason?.status === 409).length, 1);
  for (const checkpoint of ['checkout', 'checkin']) {
    const scans = await race((row, actor) =>
      recordMovement(row, { ...actor, role: 'warden' }, { checkpoint, method: 'QR', kind: 'hostel' }),
    );
    assert.deepEqual(scans.map((r) => r.value).sort(), ['duplicate', 'written']);
  }
  await request.reload();
  assert.equal(request.status, 'Completed');
  assert.equal(request.history.length, 3);
  assert.equal(await ExitEvent.count({ where: { request_id: request.id } }), 4);
  console.log('PASS: concurrent Warden decisions, repeated scans and event index reconciliation');
  const { User, Enrollment, Role, Session } = await import('../models/index.js');
  const { ExitArchive } = await import('../models/exitRequest.js');
  const { previewExit, submitExit, saveExitDraft, addExitAction, listExits } =
    await import('../controllers/exitRequestController.js');
  const token = randomUUID();
  const role = await Role.create({ roleName: 'Test-' + token });
  const student = await User.create({
    userName: 'Exit fixture',
    userMail: token + '@invalid.test',
    roleId: role.roleId,
    password: 'test-only',
    hostel_id: b,
    roll_number: 'Test-' + token,
  });
  const session = await Session.create({
    name: 'Test ' + token,
    start_date: '2026-01-01',
    end_date: '2099-12-31',
  });
  await Enrollment.create({ hostel_id: b, student_id: student.userId, session_id: session.id, college: 'nec' });
  process.env.HOSTEL_EXIT_PILOT_HOSTELS = String(b);
  process.env.HOSTEL_EXIT_V2_INTAKE_HOSTELS = String(b);
  process.env.HOSTEL_EXIT_V2_LIVE_GATE_HOSTELS = String(b);
  process.env.JWT_SECRET = 'disposable-test';
  const user = { userId: student.userId, hostel_id: b };
  const live = (await load(b)).configuration.hostel_exit.hostel.policy;
  const updateB = (revision, ops) =>
    submit({
      ...body,
      operationId: randomUUID(),
      revisions: { [a]: 3, [b]: revision },
      operations: ops.map((op) => ({ ...op, hostelId: b })),
    });
  await updateB(2, [
    { type: 'setGeneral', values: { events: [] } },
    {
      type: 'setDefaultApproval',
      item: 'Checkout',
      approval: { ...live.defaults.Checkout, document: 'Parent consent' },
    },
    ...live.templates.map((t) => {
      const { legacyGate, ...template } = t;
      return {
        type: 'editTemplate',
        template: { ...template, leave: 'Disabled', gateApproval: 'FollowCheckout' },
      };
    }),
  ]);
  const travel = {
    depart: ist(Date.now() + 300000),
    returnAt: ist(Date.now() + 3600000),
    purpose: 'Medical',
    destination: 'Test',
    reason: 'Visit',
    contact: '9876543210',
  };
  const files = { Checkout: [{ originalname: 'fixture.pdf', buffer: Buffer.from('%PDF-1.4 fixture') }] };
  const invoke = async (fn, body = {}, files = {}, id) => {
    const res = {
      code: 200,
      status(code) {
        this.code = code;
        return this;
      },
      json(payload) {
        this.payload = payload;
      },
    };
    await fn({ user, body, files, params: { id } }, res);
    return res;
  };
  assert.equal((await invoke(saveExitDraft, travel)).code, 200);
  const travelPreview = (await invoke(previewExit, travel)).payload.data;
  assert.equal(travelPreview.version, 3);
  assert.equal(travelPreview.gateApproval, 'Follow checkout');
  const payload = JSON.stringify({ trip: travel, version: travelPreview.version, optional: [] });
  assert.equal((await invoke(submitExit, { payload })).code, 400);
  assert.equal((await invoke(listExits)).payload.data.draft.depart, travel.depart);
  const submitted = await invoke(submitExit, { payload }, files);
  assert.equal(submitted.code, 200);
  const id = submitted.payload.data.id;
  const get = async () => (await invoke(listExits)).payload.data.requests.find((r) => r.id === id);
  assert.equal((await get()).gatePassCode, undefined);
  await updateB(3, [
    { type: 'setGateStart', checkpoint: 'exit', start: '17:15' },
    { type: 'setDefaultApproval', item: 'Checkout', approval: live.defaults.Checkout },
  ]);
  async function review(action) {
    await sequelize.transaction(async (transaction) => {
      const row = await ExitRequest.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      assert.equal(row.snapshot.resolved.plans.Checkout.document, 'Parent consent');
      if (row.items.some(i=>i.name==='Checkout' && i.current.includes('Tutor'))) {
        await row.update(decide(row, {role:'Tutor',id:3}, {
          action:'Approved', selected:['Checkout'], revision:row.history.length
        }), {transaction});
      }
      const selected = row.items
        .filter((i) => i.status === 'Pending' && (action === 'Approved' || i.name === 'Checkout'))
        .map((i) => i.name);
      await row.update(
        decide(
          row,
          { role: 'Warden', id: 2, name: 'Reviewer' },
          { action, selected, note: 'New copy', revision: row.history.length },
        ),
        { transaction },
      );
      await indexRequest(row, transaction);
    });
  }
  await review('Correction');
  assert.equal(
    (await invoke(addExitAction, { action: 'Document resubmitted', item: 'Checkout' }, files, id)).code,
    200,
  );
  assert.equal(await ExitArchive.count({ where: { request_id: id } }), 1);
  await review('Approved');
  const approved = await get();
  assert.match(approved.gatePassCode, /^GX1/);
  assert.match(approved.tripCode, /^HX1/);
  assert.equal(approved.version, 3);
  assert.equal((await invoke(listExits)).payload.data.draft, undefined);
  console.log(
    'PASS: draft, failed upload rollback, submit, policy change, correction, archive, follow-checkout QR',
  );
} finally {
  await sequelize.close();
}
