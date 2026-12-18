import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../../frontend/src/components/workflow/simulation.js';
import { weeklyRows, evaluateExit } from '../../shared/exitEvaluation.js';
import { convertExit, validateV2 } from '../../shared/exitWorkflowV2.js';
import { gateAt, epoch, ist } from '../../shared/exitGateSchedule.js';
import { validateHostelExitPolicy } from '../../shared/hostelExitPolicy.js';
import { studentMovementCodes, recordMovement } from '../services/exitMovement.js';
import { prepare, decide } from '../services/exitApprovals.js';
import { applyChange } from '../services/exitPublication.js';
const config = defaults();
const legacy = validateHostelExitPolicy({ ...config, weekly: weeklyRows(config), officers: {} });
const student = { id: '9', dept: 'CSE', batch: '2024' };
const trip = { depart: '2027-01-04T17:30', returnAt: '2027-01-05T10:00', purpose: 'Medical' };
const daily = () => ({
  ...convertExit(structuredClone(legacy)),
  gate: { exit: { mode: 'daily', start: '18:30', end: '05:45', outside: 'Optional' }, entry: 'SameAsExit' },
});
const now = epoch('2027-01-01T10:00');
test('all weekly boundaries ± one minute, all legacy modes and strict reduction threshold', () => {
  for (const mode of ['Parallel', 'Mixed', 'Sequential']) {
    const v1 = { ...legacy, mode },
      v2 = validateV2(convertExit(v1));
    for (let d = 0; d < 7; d++)
      for (const time of ['00:00', v1.start, v1.end, v1.saturday])
        for (const delta of [-1, 0, 1]) {
          const at = epoch('2027-01-03T' + time) + d * 86400000 + delta * 60000;
          for (const length of [60, 4320, 4321]) {
            const input = { ...trip, depart: ist(at), returnAt: ist(at + length * 60000) };
            const a = evaluateExit(v1, input, student, now),
              b = evaluateExit(v2, input, student, now);
            assert.deepEqual(b.items, a.items);
            assert.deepEqual(b.result, a.result);
            assert.equal(b.blocked, a.blocked);
          }
        }
  }
});
test('overnight gate starts inclusive, holiday independent, override expires at anchored end', () => {
  const p = daily();
  p.holidays.push({ date: '2027-01-03', type: 'Holiday' });
  const mode = (value) => gateAt(p, 'entry', epoch(value)).mode;
  assert.equal(mode('2027-01-03T18:29:59'), 'Optional');
  assert.equal(mode('2027-01-03T18:30:00'), 'Mandatory');
  p.exceptions.push({
    id: 'evening',
    action: 'gateWindow',
    checkpoint: 'exit',
    date: '2027-01-03',
    enabled: true,
    start: '21:00',
    reason: 'Event',
  });
  validateV2(p);
  assert.equal(mode('2027-01-03T18:30'), 'Optional');
  assert.equal(mode('2027-01-04T00:00'), 'Mandatory');
  assert.equal(mode('2027-01-04T05:45'), 'Optional');
  assert.equal(mode('2027-01-04T18:30'), 'Mandatory');
});
test('missing coverage, duplicate roles and unauthorized relaxations fail closed', () => {
  const p = daily();
  p.slots[0].from = '00:01';
  assert.throws(() => validateV2(p), /gap/);
  const other = daily();
  other.defaults.Checkout.stages.push(['Warden']);
  assert.throws(() => validateV2(other), /stages/);
  assert.throws(
    () =>
      applyChange(
        daily(),
        { type: 'addException', date: '2099-01-04', start: '21:00', checkpoint: 'exit' },
        { role: 'associate_warden', id: 'fixture' },
      ),
    (e) => e.status === 403,
  );
});
test('linked approval issues no early QR, requires checkout, permits late return without campus exit', () => {
  process.env.JWT_SECRET = 'test-fixture';
  const p = daily();
  for (const t of p.templates) {
    delete t.legacyGate;
    t.gateApproval = 'FollowCheckout';
  }
  const { items, resolved } = evaluateExit(validateV2(p), trip, student, now);
  const snapshot = { policy: p, resolved };
  const row = {
    id: 77,
    student_id: 9,
    hostel_id: 3,
    createdAt: new Date(now),
    trip,
    history: [],
    snapshot,
    status: 'Pending',
    items: prepare(
      snapshot,
      items
        .filter((i) => i.status === 'Required')
        .map((i) => ({ ...i, status: 'Pending', requirement: 'Required' })),
    ),
  };
  assert.deepEqual(studentMovementCodes(row, row.status), {});
  assert.deepEqual(row.items.map(i => i.name), ['Checkout']);
  assert.deepEqual(row.items[0].current, ['Tutor']);
  Object.assign(row, decide(row, { role: 'Tutor', id: 4 }, { revision: 0, selected: ['Checkout'], action: 'Approved' }));
  assert.deepEqual(studentMovementCodes(row, row.status), {});
  Object.assign(
    row,
    decide(
      row,
      { role: 'Warden', id: 3 },
      { revision: 1, selected: ['Checkout'], action: 'Approved' },
    ),
  );
  assert.match(studentMovementCodes(row, row.status).gatePassCode, /^GX1/);
  const actor = { role: 'security', id: 4, name: 'Fixture', assignment: 'Both' };
  const scan = (checkpoint, kind = 'gate', at = trip.depart) =>
    recordMovement(row, actor, { method: 'QR', kind, checkpoint }, epoch(at));
  assert.throws(() => scan('campusExit'));
  Object.assign(row, scan('checkout', 'hostel'));
  Object.assign(row, scan('campusReturn', 'gate', '2027-01-06T00:01'));
  assert.equal(row.event.requirement, 'Mandatory');
  assert.throws(() => scan('campusExit'));
  Object.assign(row, scan('checkin', 'hostel', '2027-01-06T00:05'));
  assert.deepEqual(row.event.unrecorded, ['Campus exit']);
  assert.deepEqual(studentMovementCodes(row, row.status), {});
});

test('student restrictions survive holidays, replacement templates and overlapping exceptions', () => {
  const p = daily();
  p.holidays.push({ date: '2027-01-04', type: 'Holiday' });
  const base = { enabled: true, from: '2027-01-04T00:00', until: '2027-01-05T00:00', reason: 'Closed' };
  p.exceptions.push(
    { ...base, id: 'normal', action: 'replaceTemplate', templateId: p.templates[0].id },
    { ...base, id: 'block', action: 'blockItem', item: 'Checkout', students: ['9'] },
  );
  validateV2(p);
  assert.match(evaluateExit(p, trip, student, now).blocked, /Checkout/);
  assert.equal(evaluateExit(p, trip, { ...student, id: '10' }, now).blocked, '');
  p.exceptions.push({ ...base, id: 'conflict', action: 'overrideFields', values: { leave: 'Optional' } });
  assert.throws(() => validateV2(p), /Conflicting/);
});

test('an appointment reviewed one second before cutoff must be confirmed with the new requirement', async (t) => {
  const { default: router } = await import('../routes/exitMovement.js');
  const { HostelWorkflowSettings, User, RoomAllotment, sequelize } = await import('../models/index.js');
  const { ExitRequest, ExitItem, ExitTask, ExitEvent } = await import('../models/exitRequest.js');
  const { tripCode } = await import('../services/exitMovement.js');
  const policy = daily();
  policy.officers = { 4: 'College Gate Security' };
  const row = {
    id: 11,
    hostel_id: 7,
    student_id: 9,
    createdAt: new Date(now),
    version: 5,
    trip,
    status: 'Currently outside',
    history: [{ checkpoint: 'checkout' }],
    snapshot: { policy, liveGate: true, resolved: { follow: true } },
    items: [{ name: 'Checkout', status: 'Approved', tasks: [] }],
    get() {
      return { ...this };
    },
    async update(patch) {
      Object.assign(this, patch);
    },
  };
  const settings = { hostel_id: 7, configuration: { hostel_exit: { hostel: { policy } } }, revision: 6 };
  t.mock.method(HostelWorkflowSettings, 'findAll', async () => [settings]);
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => settings);
  t.mock.method(ExitRequest, 'findOne', async () => row);
  t.mock.method(User, 'findByPk', async () => ({ userName: 'Student' }));
  t.mock.method(RoomAllotment, 'findOne', async () => null);
  t.mock.method(ExitItem, 'upsert', async () => {});
  t.mock.method(ExitTask, 'upsert', async () => {});
  t.mock.method(ExitEvent, 'count', async () => 0);
  t.mock.method(ExitEvent, 'bulkCreate', async () => {});
  t.mock.method(sequelize, 'transaction', async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } }));
  process.env.JWT_SECRET = 'test-fixture';
  const code = tripCode(row, 'gate');
  let current = epoch('2027-01-04T18:29:59');
  t.mock.method(Date, 'now', () => current);
  async function call(path, gateDecision) {
    const handler = router.stack.find((l) => l.route?.path === path).route.stack[0].handle;
    const res = {
      code: 200,
      set() {},
      status(n) {
        this.code = n;
        return this;
      },
      json(body) {
        this.body = body;
      },
    };
    await handler(
      {
        user: { role: 'security', userId: 4, userName: 'Security' },
        body: { checkpoint: 'campusExit', code, gateDecision },
      },
      res,
    );
    return res;
  }
  const first = (await call('/lookup')).body.data;
  assert.equal(first.clock.exit.mode, 'Optional');
  current += 1000;
  assert.equal((await call('/verify', first.gateDecision)).code, 409);
  assert.equal(row.history.length, 1);
  const second = (await call('/lookup')).body.data;
  const verified = await call('/verify', second.gateDecision);
  assert.equal(verified.body.data.event.requirement, 'Mandatory');
  assert.equal(verified.body.data.event.revision, 6);
  assert.equal((await call('/verify', second.gateDecision)).body.data.duplicate, true);
  assert.equal(row.history.length, 2);
  settings.configuration.hostel_exit.hostel.policy.officers = {};
  assert.equal((await call('/verify', second.gateDecision)).code, 403);
});

test('dry run preserves optional gate requests, documents, restrictions and holiday slots', async () => {
  const { checkConversion } = await import('../../shared/exitConversion.js');
  const p = structuredClone(legacy);
  p.weekly[1].requirements[1] = 'Optional';
  p.documents[2] = 'Medical certificate';
  p.holidays.push({ type: 'Vacation', date: '2027-01-07' });
  p.rules.push({
    block: true,
    id: 'student',
    student: '9',
    dept: 'All',
    batch: 'All',
    enabled: true,
    from: '2027-01-04',
    until: '2027-01-06',
    target: 'Gate pass',
    name: 'Restriction',
  });
  const report = checkConversion(p);
  assert.equal(report.converted.templates[1].legacyGate, 'Optional');
  assert.equal(report.converted.defaults['Gate pass'].document, 'Medical certificate');
  assert.ok(report.checked > 100);
  assert.deepEqual(report.differences, []);
});

test('parallel stages and correction preserve saved role order after a policy change', () => {
  const p = daily();
  const a = p.defaults.Checkout;
  a.stages = [['Parent', 'Tutor'], ['Warden']];
  a.access.Parent = 'Approve';
  a.access.Tutor = 'Approve';
  const result = evaluateExit(validateV2(p), trip, student, now);
  const snapshot = structuredClone({ policy: p, resolved: result.resolved });
  const row = {
    status: 'Pending',
    snapshot,
    history: [],
    items: prepare(snapshot, [{ name: 'Checkout', status: 'Pending', requirement: 'Required' }]),
  };
  a.stages = [['Admin']];
  const act = (role, action = 'Approved') =>
    Object.assign(
      row,
      decide(
        row,
        { role, id: 5 },
        { selected: ['Checkout'], action, revision: row.history.length, note: 'Provide a clear document' },
      ),
    );
  act('Tutor');
  assert.deepEqual(row.items[0].current, ['Parent']);
  assert.throws(() => act('Warden'));
  act('Parent');
  assert.deepEqual(row.items[0].current, ['Warden']);
  act('Warden', 'Correction');
  assert.equal(row.status, 'Correction required');
  assert.equal(row.items[0].tasks.filter((t) => t.done).length, 2);
});

test('weekly editor retains template links and gate behaviour without activating v2',()=>{
  const rows=structuredClone(legacy.weekly).map(r=>({...r,templateId:r.id}));
  rows[0].to='08:15';
  rows[1].from='08:15';
  rows[2].templateId=rows[0].id;
  rows[2].name=rows[0].name;
  const changed=validateHostelExitPolicy(applyChange(structuredClone(legacy),{type:'setWeekly',rows},{role:'associate_warden'}));
  assert.equal(changed.schemaVersion,undefined);
  assert.equal(changed.exit,legacy.exit);
  assert.deepEqual(changed.matrix,legacy.matrix);
  assert.equal(changed.weekly[1].from,'08:15');
  const view=convertExit(changed);
  assert.equal(view.slots[0].templateId,view.slots[2].templateId);
  assert.equal(view.templates.length,6);
  assert.throws(()=>applyChange(changed,{type:'setGateStart',start:'18:30',checkpoint:'exit'},{role:'associate_warden'}),e=>e.status===409);
});

test('checkout checks the whole trip against college hours, including working Sundays and holidays', () => {
  for (const policy of [structuredClone(legacy), daily()]) {
    policy.holidays = [
      {date:'2027-01-05', type:'Holiday'}, {date:'2027-01-06', type:'Vacation'},
      {date:'2027-01-10', type:'Working day'}
    ];
    for (const [depart, returnAt, expected] of [
      ['03T10:00','04T08:30',null], ['03T10:00','04T08:31','04'],
      ['04T08:30','04T09:00','04'], ['04T16:29','04T17:00','04'],
      ['04T16:30','07T08:30',null], ['04T16:30','07T09:00','07'],
      ['09T06:00','09T08:15',null], ['09T15:59','09T16:30','09'],
      ['09T16:00','09T18:00',null], ['10T09:00','10T11:00','10']
    ]) {
      const result=evaluateExit(policy,{...trip,depart:'2027-01-'+depart,returnAt:'2027-01-'+returnAt},student,now);
      assert.equal(result.tutorDate,expected && '2027-01-'+expected);
      assert.deepEqual(result.items.map(i=>i.name),['Checkout','Gate pass','Mess reduction']);
      assert.equal(result.items[0].approvers,expected?'Tutor → Warden':'Warden');
      const snapshot={policy,resolved:result.resolved,tutorRequired:!!result.tutorDate};
      const [item]=prepare(snapshot,[{name:'Checkout',status:'Pending'}]);
      assert.deepEqual(item.tasks.map(t=>t.role),expected?['Tutor','Warden']:['Warden']);
    }
  }
});

test('Saturday 17:15 departure and Monday 10:00 working-day return produce one tutor checkout task', () => {
  for (const policy of [structuredClone(legacy), daily()]) {
    const input={...trip,depart:'2027-01-02T17:15',returnAt:'2027-01-04T10:00'};
    const result=evaluateExit(policy,input,student,now);
    assert.equal(result.items[0].approvers,'Tutor → Warden');
    const snapshot={policy,resolved:result.resolved,tutorRequired:!!result.tutorDate};
    const [checkout]=prepare(snapshot,[{name:'Checkout',status:'Pending'}]);
    assert.deepEqual(checkout.current,['Tutor']);
    assert.equal(checkout.tasks.filter(t=>t.role==='Tutor').length,1);
    assert.equal(result.tutorDate,'2027-01-04');
    const early=evaluateExit(policy,{...input,returnAt:'2027-01-04T07:00'},student,now);
    assert.equal(early.tutorDate,null);
    assert.equal(early.items[0].approvers,'Warden');
    policy.holidays.push({date:'2027-01-04',type:'Holiday'});
    assert.equal(evaluateExit(policy,input,student,now).items[0].approvers,'Warden');
  }
});
