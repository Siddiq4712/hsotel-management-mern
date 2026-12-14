import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import { Op } from 'sequelize';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  initialLeaveStatus,
  isDocumentRequiredForLeave,
  normalizeWorkflowSettings,
  orderedPreApprovalStages,
  requiredPreApprovals,
  validateWorkflowSettings,
} from '../../shared/workflowSettings.js';
import { defaultPermissions, can } from '../../shared/permissions.js';
import { canCallApi } from '../../shared/permissionRoutes.js';
import { createTutorActionToken, verifyTutorActionToken } from '../services/workflowEmailService.js';
import { assertPreApprovalsSatisfied, createWorkflowSteps, recordPreApprovalDecision } from '../services/workflowEngine.js';
import { getHostelWorkflowSettings, saveHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { getExitPolicy, listExitPolicyScopes, publishExitPolicy } from '../controllers/workflowSettingsController.js';
import { resolvePushPolicy } from '../services/notificationService.js';
import {
  Attendance, Complaint, DailyRateLog, DayReductionRequest, Enrollment, Hostel, HostelWorkflowSettings, Leave, MessBill, Outpass,
  ReductionDay, ReductionDecision, Role, RoomAllotment, Session, Suspension, User, WorkflowApprovalStep, WorkflowSettingsChange, sequelize,
} from '../models/index.js';
import { updateLeave } from '../controllers/studentController.js';
import { approveLeave, getStudentSummaryForWarden } from '../controllers/wardenController.js';
import { decideReduction } from '../controllers/reductionController.js';
import { decideTutorRequest } from '../controllers/tutorController.js';
import { approveOutpass, clearLateReturn, createOutpass, scanOutpassQR } from '../controllers/outpassController.js';
import { up as upgradeWorkflow } from '../migrations/20261208000000-add-workflow-settings-and-tutor.js';

process.env.JWT_SECRET = 'workflow-settings-test-secret';

test('associate warden publishes one policy for the assigned hostel across colleges', async t => {
  const hostel = { id: 14, name: 'North Hostel', parent_approval_required: true };
  const history = [];
  const config = { outpass: { require_parent_approval: true, max_monthly_passes: 8 } };
  const entry = { revision: 4, configuration: config, async update(values) { Object.assign(this, values); } };
  t.mock.method(Hostel, 'findByPk', async () => hostel);
  t.mock.method(Hostel, 'findAll', async () => [hostel]);
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => entry);
  t.mock.method(WorkflowSettingsChange, 'create', async row => history.unshift({ ...row, createdAt: new Date() }));
  t.mock.method(WorkflowSettingsChange, 'findAll', async () => history);
  t.mock.method(sequelize, 'transaction', async callback => callback({ LOCK: { UPDATE: 'UPDATE' } }));
  t.mock.method(Session, 'findAll', async () => [{ hostel_id: 14, college: 'nec' }, { hostel_id: 14, college: 'lapc' }]);
  t.mock.method(Enrollment, 'findAll', async () => []);
  t.mock.method(User, 'findAll', async () => []);
  const send = async (handler, request) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await handler(request, res);
    return res;
  };
  const user = { role: 'associate_warden', userId: 6, userName: 'Meena', oversight_scope: { hostelIds: [14], colleges: ['nec'] } };
  const policy = {
    start: '08:30', end: '16:30', saturday: '16:00', holidays: [], rules: [],
    weekly: [{ id: '1', name: 'Sunday outing', on: ['Sunday'], from: '00:00', to: '24:00',
      requirements: ['Disabled', 'Required'] }],
    matrix: Array.from({ length: 6 }, () => Array(4).fill('View')),
    mode: 'Sequential', checkout: 'Either', checkin: 'Either', exit: 'Disabled', entry: 'Disabled',
    method: 'Both', early: 30, grace: 15, expiry: 12, extension: false, officers: {},
    limit: 7, notice: 0, monthly: 5, categories: ['Family visit'], minimum: 4, reduction: 'Optional',
    cap: 10, adjust: true, documents: ['', '', '', ''], events: [],
  };
  const request = {
    user, screenPermissions: { grants: defaultPermissions() },
    params: { id: '14', scope: 'hostel' },
    body: { policy, reason: 'Scheduled workflow', expectedRevision: 4 },
  };
  const scopes = await send(listExitPolicyScopes, request);
  assert.deepEqual(scopes.body.data.map(row => [row.id,row.scope]), [[14,'hostel']]);
  const other = { ...request, params: { id:'15',scope:'hostel' } };
  assert.equal((await send(getExitPolicy,other)).code,404);
  assert.equal((await send(publishExitPolicy,other)).code,404);
  assert.equal((await send(publishExitPolicy,{...request,params:{id:'14',scope:'nec'}})).code,404);
  assert.equal((await send(publishExitPolicy, { ...request, params: { ...request.params, scope: 'lapc' } })).code, 404);
  assert.equal((await send(publishExitPolicy, request)).code, 200);
  assert.equal(entry.revision, 5);
  assert.equal(entry.configuration.outpass.max_monthly_passes, 8);
  assert.equal((await send(publishExitPolicy, request)).code, 409);
  const loaded = await send(getExitPolicy, request);
  assert.equal(loaded.body.data.entry.policy.minimum, 4);
  assert.equal(loaded.body.data.versions[0].reason, 'Scheduled workflow');
  assert.equal(loaded.body.data.versions[0].by, 'Meena');
  hostel.update = async () => {};
  await saveHostelWorkflowSettings(14, config, { userId: 1 }, 5);
  assert.deepEqual(entry.configuration.hostel_exit.hostel.policy.categories, ['Family visit']);

  const second = {id:15,name:'South Hostel'};
  const otherEntry = { revision:1, configuration:config, update:entry.update };
  Hostel.findAll.mock.mockImplementation(async()=>[hostel,second]);
  Hostel.findByPk.mock.mockImplementation(async id=>id===14?hostel:second);
  HostelWorkflowSettings.findByPk.mock.mockImplementation(async id=>id===14?entry:otherEntry);
  user.oversight_scope.hostelIds.push(15);
  const combined = (await send(listExitPolicyScopes,request)).body.data;
  assert.equal(combined.length,1);
  assert.equal(combined[0].name,'North Hostel, South Hostel');
  assert.equal((await send(publishExitPolicy,request)).code,404);
  const group = {...request,params:{id:'assigned',scope:'hostel'}};
  const shared = (await send(getExitPolicy,group)).body.data;
  assert.deepEqual(shared.differingHostels,['South Hostel']);
  group.body={...request.body,expectedRevision:shared.revision,expectedRevisions:{...shared.revisions,15:0}};
  assert.equal((await send(publishExitPolicy,group)).code,409);
  assert.equal(entry.revision,shared.revision);
  group.body.expectedRevisions=shared.revisions;
  const response=await send(publishExitPolicy,group);
  assert.equal(response.code,200);
  assert.equal(otherEntry.revision,2);
  assert.deepEqual(entry.configuration.hostel_exit.hostel,otherEntry.configuration.hostel_exit.hostel);
  assert.equal((await send(publishExitPolicy,group)).code,409);
});

test('normalizeWorkflowSettings falls back to legacy parent_approval_required and validates bounds', () => {
  const legacy = normalizeWorkflowSettings({}, true);
  assert.equal(legacy.outpass.require_parent_approval, true);
  assert.equal(legacy.leave.require_parent_approval, false);

  const valid = validateWorkflowSettings({
    outpass: { require_tutor_approval: true, allowed_exit_from: '07:00', late_return_grace_minutes: 20 },
    leave: { require_parent_approval: true, approval_sequence: 'parent_then_tutor' },
    reduction: { min_consecutive_days: 3, staff_approval_mode: 'warden_then_admin' },
  });
  assert.equal(valid.outpass.require_tutor_approval, true);
  assert.equal(valid.outpass.late_return_grace_minutes, 20);
  assert.equal(valid.leave.approval_sequence, 'parent_then_tutor');
  assert.equal(valid.reduction.min_consecutive_days, 3);
  assert.equal(valid.reduction.staff_approval_mode, 'warden_then_admin');

  assert.throws(() => validateWorkflowSettings({ outpass: { allowed_exit_from: '25:99' } }), /HH:mm/);
  assert.throws(() => validateWorkflowSettings({ reduction: { min_consecutive_days: 0 } }), /between 1 and 366/);
});

test('requiredPreApprovals and orderedPreApprovalStages respect thresholds, types, categories, and staff residents', () => {
  const settings = validateWorkflowSettings({
    outpass: { require_parent_approval: true, require_tutor_approval: true, tutor_required_only_above_hours: 12, approval_sequence: 'parent_then_tutor' },
    leave: { require_parent_approval: true, require_tutor_approval: true, tutor_required_types: ['casual', 'vacation'], tutor_required_only_above_days: 2, approval_sequence: 'tutor_then_parent' },
    reduction: { require_parent_approval: true, parent_required_categories: ['medical'], require_tutor_approval: true, tutor_required_categories: ['study_holiday'] },
  });

  // Short outpass (<=12h) skips tutor; >12h requires parent then tutor
  assert.deepEqual(requiredPreApprovals(settings, 'outpass', { durationHours: 8 }), { parent: true, tutor: false });
  const longOutpassPre = requiredPreApprovals(settings, 'outpass', { durationHours: 24 });
  assert.deepEqual(longOutpassPre, { parent: true, tutor: true });
  assert.deepEqual(
    orderedPreApprovalStages({ ...longOutpassPre, sequence: settings.outpass.approval_sequence }),
    [{ stage: 'parent', stage_order: 1 }, { stage: 'tutor', stage_order: 2 }]
  );

  // Leave: emergency doesn't need tutor; 4-day casual needs tutor then parent -> initial status pending_tutor
  const emergencyPre = requiredPreApprovals(settings, 'leave', { leaveType: 'emergency', durationDays: 5 });
  assert.deepEqual(emergencyPre, { parent: true, tutor: false });
  assert.equal(initialLeaveStatus(orderedPreApprovalStages({ ...emergencyPre, sequence: 'tutor_then_parent' })), 'pending_parent');

  const casualPre = requiredPreApprovals(settings, 'leave', { leaveType: 'casual', durationDays: 4 });
  const casualStages = orderedPreApprovalStages({ ...casualPre, sequence: settings.leave.approval_sequence });
  assert.equal(initialLeaveStatus(casualStages), 'pending_tutor');

  // Staff resident skips pre-approvals
  assert.deepEqual(requiredPreApprovals(settings, 'leave', { residentType: 'staff', leaveType: 'casual', durationDays: 5 }), { parent: false, tutor: false });
  assert.equal(initialLeaveStatus([]), 'pending_warden');

  // Leave document policy
  assert.equal(isDocumentRequiredForLeave({ require_document_types: ['sick'], require_document_above_days: 3 }, 'sick', 1), true);
  assert.equal(isDocumentRequiredForLeave({ require_document_types: ['sick'], require_document_above_days: 3 }, 'casual', 4), true);
  assert.equal(isDocumentRequiredForLeave({ require_document_types: ['sick'], require_document_above_days: 3 }, 'casual', 2), false);

  // Reduction per-category gates
  assert.deepEqual(requiredPreApprovals(settings, 'reduction', { category: 'study_holiday' }), { parent: false, tutor: true });
  assert.deepEqual(requiredPreApprovals(settings, 'reduction', { category: 'medical' }), { parent: true, tutor: false });
});

test('tutor signed email action tokens verify claims and reject tampering', () => {
  const token = createTutorActionToken({
    stepId: 15,
    entityType: 'leave',
    entityId: 9,
    tutorEmail: 'Tutor@NEC.edu.in',
    jti: 'jti-123',
  });
  const decoded = verifyTutorActionToken(token);
  assert.equal(decoded.stepId, 15);
  assert.equal(decoded.entityType, 'leave');
  assert.equal(decoded.entityId, 9);
  assert.equal(decoded.tutorEmail, 'tutor@nec.edu.in');
  assert.equal(decoded.jti, 'jti-123');
  assert.equal(verifyTutorActionToken(`${token}tampered`), null);
});

test('sequential pre-approval blocks out-of-order tutor approval and supports warden emergency override', async t => {
  const stepRow = (values) => ({
    ...values,
    async update(patch) { Object.assign(this, patch); },
  });
  const steps = [
    stepRow({ id: 1, entity_type: 'leave', entity_id: 50, stage: 'parent', stage_order: 1, status: 'pending', token_jti: null }),
    stepRow({ id: 2, entity_type: 'leave', entity_id: 50, stage: 'tutor', stage_order: 2, status: 'pending', token_jti: 'abc' }),
  ];

  t.mock.method(WorkflowApprovalStep, 'findAll', async () => steps);

  // Tutor cannot decide before Parent in parent_then_tutor sequence
  await assert.rejects(
    () => recordPreApprovalDecision({
      entityType: 'leave',
      entityId: 50,
      stage: 'tutor',
      decision: 'approved',
      actor: { userId: 77, userName: 'Dr. Tutor' },
      channel: 'portal',
      tokenJti: 'abc',
    }),
    /Waiting for parent approval first/
  );

  // Parent approves -> unlocks Tutor (nextLeaveStatus becomes pending_tutor)
  const parentResult = await recordPreApprovalDecision({
    entityType: 'leave',
    entityId: 50,
    stage: 'parent',
    decision: 'approved',
    actor: { userId: 88, userName: 'Parent' },
    channel: 'portal',
  });
  assert.equal(parentResult.nextLeaveStatus, 'pending_tutor');
  assert.equal(parentResult.allPreApproved, false);

  // Warden cannot approve without override when Tutor is still pending
  await assert.rejects(
    () => assertPreApprovalsSatisfied({
      entityType: 'leave',
      entityId: 50,
      settings: { leave: { ...DEFAULT_WORKFLOW_SETTINGS.leave, allow_warden_override: false } },
      reqBody: { override: true, override_reason: 'Medical emergency approved by dean' },
      actor: { userId: 5, userName: 'Warden' },
    }),
    /Staff override is disabled/
  );

  // With allow_warden_override=true and >=10 char reason, Warden overrides pending Tutor step
  const overrideResult = await assertPreApprovalsSatisfied({
    entityType: 'leave',
    entityId: 50,
    settings: { leave: { ...DEFAULT_WORKFLOW_SETTINGS.leave, allow_warden_override: true } },
    reqBody: { override: true, override_reason: 'Medical emergency confirmed by parent phone call' },
    actor: { userId: 5, userName: 'Warden' },
  });
  assert.equal(overrideResult.overridden, true);
  assert.deepEqual(overrideResult.overriddenStages, ['tutor']);
  assert.equal(steps[1].status, 'skipped_override');
});

test('tutor and workflow-settings permissions and notification policies work cleanly', () => {
  const grants = defaultPermissions();
  assert.equal(can(grants, 'tutor', 'tutor-portal', 'approve'), true);
  assert.equal(can(grants, 'student', 'tutor-portal', 'approve'), false);
  assert.equal(canCallApi(grants, 'tutor', '/api/tutor/dashboard', 'GET'), true);
  assert.equal(canCallApi(grants, 'tutor', '/api/tutor/requests/leave/1/decision', 'PUT'), true);
  assert.equal(canCallApi(grants, 'student', '/api/tutor/dashboard', 'GET'), false);
  assert.equal(canCallApi(grants, 'student', '/api/workflow-settings/my-hostel', 'GET'), true);
  assert.equal(canCallApi(grants, 'parent', '/api/parent/leaves/1/decision', 'PUT'), true);
  assert.equal(canCallApi(grants, 'parent', '/api/parent/day-reduction-requests/1/decision', 'PUT'), true);

  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Leave', row: { status: 'pending_warden' }, old: { status: 'pending_tutor' }, removed: false }),
    { ownPush: false, staffPush: true, ownSubset: 'all' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Leave', row: { status: 'approved' }, old: { status: 'pending_warden' }, removed: false }),
    { ownPush: true, staffPush: false, ownSubset: 'all' }
  );
});

const resident = { userId: 12, hostel_id: 3, userName: 'Resident', roll_number: 'TEST-12' };
const warden = { userId: 9, hostel_id: 3, role: 'warden', userName: 'Warden' };
const administrator = { userId: 10, role: 'admin', userName: 'Admin' };
const txn = { LOCK: { UPDATE: 'UPDATE' }, sequelize };
const dayAhead = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const fixtureRow = values => ({
  ...values,
  get() { return { ...this }; },
  setDataValue(key, value) { this[key] = value; },
  async update(values) { Object.assign(this, values); },
});
async function callController(handler, user, body) {
  const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await handler({ user, params: { id: '42' }, body }, res);
  return res;
}

function mockWorkflowPolicy(t, configuration) {
  t.mock.method(sequelize, 'transaction', async callback => callback(txn));
  t.mock.method(Hostel, 'findByPk', async () => ({ name: 'Test hostel', parent_approval_required: false }));
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => ({ configuration }));
}

test('editing leave reapplies its document rule and restarts consent for changed request details', async t => {
  mockWorkflowPolicy(t, { leave: {
    require_parent_approval: true, require_document_above_days: 1, notify_parent_on_submit: false,
  } });
  const leave = fixtureRow({ id: 42, student_id: resident.userId, hostel_id: 3,
    status: 'pending_warden', leave_type: 'casual', from_date: dayAhead(2), to_date: dayAhead(2), reason: 'Original reason' });
  let steps = [fixtureRow({ id: 1, entity_id: 42, stage: 'parent', status: 'approved' })];
  t.mock.method(Leave, 'findOne', async options => {
    assert.equal(options.lock, 'UPDATE');
    return leave;
  });
  t.mock.method(Leave, 'findByPk', async () => leave);
  t.mock.method(User, 'findByPk', async () => resident);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => steps);
  const reset = t.mock.method(WorkflowApprovalStep, 'destroy', async options => {
    assert.equal(options.transaction, txn);
    steps = [];
  });
  t.mock.method(WorkflowApprovalStep, 'create', async values => {
    const step = fixtureRow({ id: 2, ...values });
    steps.push(step);
    return step;
  });

  const rejected = await callController(updateLeave, resident, { to_date: dayAhead(6) });
  assert.equal(rejected.code, 400);
  assert.match(rejected.body.message, /supporting document/);
  assert.equal(leave.to_date, dayAhead(2));
  assert.equal(reset.mock.callCount(), 0);

  const saved = await callController(updateLeave, resident, { reason: 'Updated reason' });
  assert.equal(saved.code, 200);
  assert.equal(leave.status, 'pending_parent');
  assert.deepEqual(steps.map(step => [step.id, step.stage, step.status]), [[2, 'parent', 'pending']]);
});

test('Admin alone finalizes a two-stage reduction after Warden verification', async t => {
  const configuration = { reduction: { staff_approval_mode: 'warden_then_admin' } };
  mockWorkflowPolicy(t, configuration);
  const request = fixtureRow({ id: 42, student_id: resident.userId, hostel_id: 3, category: 'medical',
    status: 'pending_admin', workflow_version: 2, reason: 'Test reason',
    document: { key: 'fixture.pdf' }, from_date: '2026-12-15', to_date: '2026-12-15' });
  let step = null;
  t.mock.method(fs, 'access', async () => {});
  t.mock.method(User, 'findByPk', async () => resident);
  t.mock.method(Enrollment, 'count', async () => 1);
  t.mock.method(MessBill, 'count', async () => 0);
  t.mock.method(DayReductionRequest, 'findByPk', async () => request);
  t.mock.method(DayReductionRequest, 'findOne', async () => null);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => step ? [step] : []);
  t.mock.method(WorkflowApprovalStep, 'findOne', async () => step);
  t.mock.method(WorkflowApprovalStep, 'create', async values => { step = fixtureRow({ id: 1, ...values }); return step; });
  t.mock.method(ReductionDecision, 'create', async () => {});
  t.mock.method(Attendance, 'findAll', async () => []);
  const attendance = t.mock.method(Attendance, 'create', async () => ({ id: 1 }));
  t.mock.method(ReductionDay, 'create', async () => {});
  t.mock.method(DailyRateLog, 'destroy', async () => {});

  assert.equal((await callController(decideReduction, administrator, { action: 'approve' })).code, 409);
  const verified = await callController(decideReduction, warden, { action: 'approve' });
  assert.equal(verified.code, 200);
  assert.equal(request.status, 'pending_admin');
  assert.equal(step.status, 'approved');
  configuration.reduction.staff_approval_mode = 'warden_or_admin';
  assert.equal((await callController(decideReduction, warden, { action: 'approve' })).code, 409);
  assert.equal(attendance.mock.callCount(), 0);
  assert.equal((await callController(decideReduction, administrator, { action: 'approve' })).code, 200);
  assert.equal(request.status, 'approved_by_admin');
  assert.equal(attendance.mock.callCount(), 1);
});

test('linked Gate Pass applies submission rules and waits for its own approval steps', async t => {
  mockWorkflowPolicy(t, { leave: { auto_create_outpass_on_approve: true },
    outpass: { require_parent_approval: true, require_tutor_approval: true,
      approval_sequence: 'parent_then_tutor', notify_parent_on_submit: false } });
  const makeLeave = () => fixtureRow({ id: 42, student_id: resident.userId, Student: resident,
    hostel_id: 3, status: 'pending_warden', from_date: dayAhead(2), to_date: dayAhead(2), leave_type: 'casual' });
  let leave = makeLeave();
  let suspended = true;
  t.mock.method(Leave, 'findOne', async () => leave);
  t.mock.method(Leave, 'findByPk', async () => leave);
  t.mock.method(Outpass, 'findOne', async () => null);
  t.mock.method(Suspension, 'count', async () => suspended ? 1 : 0);
  t.mock.method(sequelize, 'query', async (_sql, options) => options.replacements.roll
    ? [{ staffId: 50 }] : [{ email: 'tutor@example.invalid' }]);
  const create = t.mock.method(Outpass, 'create', async values => fixtureRow({ id: 17, ...values }));
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);
  const steps = t.mock.method(WorkflowApprovalStep, 'create', async values => fixtureRow({ id: values.stage_order, ...values }));

  const blocked = await callController(approveLeave, warden, { status: 'approved' });
  assert.equal(blocked.code, 200);
  assert.match(blocked.body.gate_pass_message, /suspension/);
  assert.equal(leave.status, 'approved');
  assert.equal(create.mock.callCount(), 0);

  suspended = false;
  leave = makeLeave();
  const approved = await callController(approveLeave, warden, { status: 'approved' });
  assert.equal(approved.code, 200);
  assert.equal(leave.linked_outpass_id, 17);
  assert.match(approved.body.gate_pass_message, /awaiting/);
  const [pass] = create.mock.calls[0].arguments;
  assert.equal(pass.status, 'pending');
  assert.ok(pass.to_date > pass.from_date);
  assert.deepEqual(steps.mock.calls.map(call => call.arguments[0].stage), ['parent', 'tutor']);
});

test('gate scans enforce the exit window and close overdue exits', async t => {
  mockWorkflowPolicy(t, { outpass: { auto_expire_hours_after_to: 1, late_return_grace_minutes: 10 } });
  const now = Date.now();
  const pass = fixtureRow({ id: 42, hostel_id: 3, status: 'approved', from_date: new Date(now + 60000), to_date: new Date(now + 120000) });
  t.mock.method(Outpass, 'findOne', async () => pass);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);
  const scan = () => callController(scanOutpassQR, { role: 'security' }, { qrToken: 'fixture' });

  assert.match((await scan()).body.message, /exit time has not started/);
  assert.equal(pass.status, 'approved');
  pass.from_date = new Date(now - 120000);
  pass.to_date = new Date(now - 60000);
  assert.match((await scan()).body.message, /return time has passed/);
  assert.equal(pass.status, 'approved');
  pass.to_date = new Date(now + 60000);
  assert.equal((await scan()).code, 200);
  assert.equal(pass.status, 'outside');
  pass.to_date = new Date(now - 7200000);
  assert.equal((await scan()).code, 200);
  assert.equal(pass.status, 'late_return');
  const returnedAt = pass.return_time;
  assert.equal((await scan()).code, 400);
  assert.equal(pass.return_time, returnedAt);

  pass.status = 'expired';
  pass.return_time = null;
  assert.equal((await scan()).code, 200);
  assert.equal(pass.status, 'late_return');
  assert.ok(pass.return_time instanceof Date);

  pass.status = 'outside';
  pass.return_time = null;
  pass.to_date = new Date(now - 5 * 60000);
  assert.equal((await scan()).code, 200);
  assert.equal(pass.status, 'completed');
});

test('hostel Warden clears a late return and the resident can submit another pass', async t => {
  mockWorkflowPolicy(t, { outpass: { block_if_pending_late_return: true, block_if_suspended: false } });
  const latePass = fixtureRow({ id: 42, student_id: resident.userId, hostel_id: 3,
    status: 'late_return', return_time: new Date() });
  t.mock.method(User, 'findByPk', async () => resident);
  t.mock.method(Outpass, 'findOne', async ({ where, lock }) => {
    if (where.id) {
      assert.equal(lock, 'UPDATE');
      return where.hostel_id === latePass.hostel_id ? latePass : null;
    }
    if (where.status[Op.in].includes('late_return')) {
      assert.equal(where.hostel_id, latePass.hostel_id);
      return latePass;
    }
    return null;
  });
  t.mock.method(Outpass, 'create', async values => fixtureRow({ id: 43, ...values }));
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);
  const request = { purpose: 'Family visit', destination: 'Home',
    from_date: `${dayAhead(2)}T09:00:00+05:30`, to_date: `${dayAhead(2)}T12:00:00+05:30` };
  assert.equal((await callController(createOutpass, resident, request)).code, 403);
  const clearance = { reason: 'Return delay discussed and verified' };
  assert.equal((await callController(clearLateReturn, { ...warden, hostel_id: 7 }, clearance)).code, 404);
  assert.equal((await callController(clearLateReturn, warden, { reason: '' })).code, 400);
  assert.equal((await callController(clearLateReturn, warden, clearance)).code, 200);
  assert.equal(latePass.status, 'late_return');
  assert.equal(latePass.late_return_cleared_by, warden.userId);
  assert.equal(latePass.late_return_clearance_reason, clearance.reason);
  assert.equal((await callController(clearLateReturn, warden, clearance)).code, 409);
  assert.equal((await callController(createOutpass, resident, request)).code, 201);
  assert.equal(canCallApi(defaultPermissions(), 'warden', '/api/outpass/clear-late-return/42', 'PUT'), true);
  assert.equal(canCallApi(defaultPermissions(), 'student', '/api/outpass/clear-late-return/42', 'PUT'), false);
});

test('Warden summary counts legacy and all current pending leave stages', async t => {
  t.mock.method(Role, 'findAll', async () => [{ roleId: 4 }]);
  t.mock.method(User, 'findOne', async () => resident);
  t.mock.method(Attendance, 'count', async () => 0);
  t.mock.method(Complaint, 'count', async () => 0);
  t.mock.method(RoomAllotment, 'findOne', async () => null);
  t.mock.method(Leave, 'count', async ({ where }) => {
    assert.deepEqual(where[Op.or], [{ hostel_id: 3 }, { hostel_id: null }]);
    return where.status ? where.status[Op.in].length : 6;
  });
  const summary = { status() { return this; }, json(data) { this.body = data; } };
  await getStudentSummaryForWarden({ user: warden, params: { student_id: resident.userId } }, summary);
  assert.deepEqual(summary.body.data?.leaves, { totalLeaves: 6, pendingLeaves: 4 });
});

test('standalone workflow upgrade installs both status updates and late-return clearance once', async t => {
  const columns = {
    tbl_leaves: { status: { type: "ENUM('pending','approved','rejected')" } },
    tbl_dayreductionrequests: { status: { type: "ENUM('pending_admin','needs_correction')" } },
    tbl_outpass: {},
  };
  t.mock.method(sequelize, 'transaction', async () => ({ commit: async () => {}, rollback: async () => {} }));
  t.mock.method(sequelize, 'query', async () => []);
  const changes = [];
  t.mock.method(sequelize, 'getQueryInterface', () => ({
    showAllTables: async () => Object.keys(columns),
    describeTable: async table => columns[table],
    addColumn: async (table, name, definition) => { columns[table][name] = definition; changes.push(name); },
    changeColumn: async (table, name, definition) => {
      columns[table][name] = { type: definition.type.values.join(',') };
      changes.push(`${table}.${name}`);
    },
  }));
  await upgradeWorkflow();
  assert.match(columns.tbl_leaves.status.type, /pending_tutor/);
  assert.match(columns.tbl_dayreductionrequests.status.type, /rejected_by_parent/);
  assert.match(columns.tbl_dayreductionrequests.status.type, /rejected_by_tutor/);
  assert.deepEqual(Object.keys(columns.tbl_outpass), ['late_return_cleared_at', 'late_return_cleared_by', 'late_return_clearance_reason']);
  const firstRun = changes.length;
  await upgradeWorkflow();
  assert.equal(changes.length, firstRun);
});

test('workflow defaults apply after a successful settings lookup with no saved row', async t => {
  let hostelUnavailable = false;
  let settingsUnavailable = false;
  t.mock.method(Hostel, 'findByPk', async () => {
    if (hostelUnavailable) throw new Error('Connection lost while reading hostel');
    return { name: 'Test hostel', parent_approval_required: true };
  });
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => {
    if (settingsUnavailable) throw new Error('Connection lost while reading workflow policy');
    return null;
  });
  assert.equal((await getHostelWorkflowSettings(3)).configuration.outpass.require_parent_approval, true);
  settingsUnavailable = true;
  await assert.rejects(getHostelWorkflowSettings(3), { code: 'WORKFLOW_SETTINGS_UNAVAILABLE', status: 503 });
  settingsUnavailable = false;
  hostelUnavailable = true;
  await assert.rejects(getHostelWorkflowSettings(3), { code: 'WORKFLOW_SETTINGS_UNAVAILABLE', status: 503 });
});

test('an unavailable IMS lookup can be retried and records a Tutor skip only for a confirmed absence', async t => {
  let imsUnavailable = true;
  let hasTutor = false;
  t.mock.method(sequelize, 'query', async (_sql, { replacements }) => {
    if (imsUnavailable) throw new Error('IMS is offline');
    return hasTutor ? replacements.roll ? [{ staffId: 50 }] : [{ email: 'tutor@example.invalid' }] : [];
  });
  const create = t.mock.method(WorkflowApprovalStep, 'create', async values => fixtureRow(values));
  const options = {
    entityType: 'leave', entityId: 42, hostelId: 3, student: resident,
    settings: normalizeWorkflowSettings({ leave: { require_tutor_approval: true } }),
    context: { leaveType: 'casual', durationDays: 2 },
    transaction: txn,
  };
  await assert.rejects(createWorkflowSteps(options), { code: 'IMS_TUTOR_LOOKUP_UNAVAILABLE', status: 503 });
  assert.equal(create.mock.callCount(), 0);

  imsUnavailable = false;
  hasTutor = true;
  const retry = await createWorkflowSteps(options);
  assert.equal(retry.initialLeaveStatus, 'pending_tutor');
  assert.equal(retry.steps[0].status, 'pending');

  hasTutor = false;
  const unmapped = await createWorkflowSteps(options);
  assert.equal(unmapped.steps[0].status, 'skipped_override');
  assert.equal(unmapped.steps[0].decision_channel, 'system');
});

test('an unavailable workflow policy leaves an outpass pending until a successful retry', async t => {
  let unavailable = true;
  t.mock.method(sequelize, 'transaction', async callback => callback(txn));
  t.mock.method(Hostel, 'findByPk', async () => ({ name: 'Test hostel' }));
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => {
    if (unavailable) throw new Error('Workflow settings are offline');
    return { configuration: {} };
  });
  const pass = fixtureRow({ id: 42, hostel_id: 3, status: 'pending', qr_token: null });
  t.mock.method(Outpass, 'findOne', async () => pass);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => []);

  const blocked = await callController(approveOutpass, warden, {});
  assert.equal(blocked.code, 503);
  assert.match(blocked.body.message, /temporarily unavailable/);
  assert.equal(pass.status, 'pending');
  assert.equal(pass.qr_token, null);

  unavailable = false;
  assert.equal((await callController(approveOutpass, warden, {})).code, 200);
  assert.equal(pass.status, 'approved');
});

test('Tutor approval stays pending during an IMS outage and succeeds after recovery', async t => {
  mockWorkflowPolicy(t, {});
  const tutor = { userId: 51, userMail: 'tutor@example.invalid', role: 'tutor' };
  const leave = fixtureRow({ id: 42, student_id: resident.userId, hostel_id: 3, status: 'pending_tutor' });
  const step = fixtureRow({ id: 61, stage: 'tutor', stage_order: 1, status: 'pending' });
  let unavailable = true;
  t.mock.method(Leave, 'findByPk', async () => leave);
  t.mock.method(User, 'findByPk', async () => resident);
  t.mock.method(WorkflowApprovalStep, 'findAll', async () => [step]);
  t.mock.method(sequelize, 'query', async (_sql, { replacements }) => {
    if (unavailable) throw new Error('IMS is offline');
    return replacements.roll ? [{ staffId: 50 }] : [{ email: tutor.userMail }];
  });
  const decide = () => callController((req, res) => {
    req.params.entityType = 'leave';
    return decideTutorRequest(req, res);
  }, tutor, { decision: 'approved' });
  assert.equal((await decide()).code, 503);
  assert.equal(leave.status, 'pending_tutor');
  assert.equal(step.status, 'pending');

  unavailable = false;
  assert.equal((await decide()).code, 200);
  assert.equal(leave.status, 'pending_warden');
  assert.equal(step.status, 'approved');
});

test('a settings outage blocks exit but the gate can still record a return', async t => {
  t.mock.method(sequelize, 'transaction', async callback => callback(txn));
  t.mock.method(Hostel, 'findByPk', async () => ({ name: 'Test hostel' }));
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => { throw new Error('Settings are offline'); });
  const now = Date.now();
  const pass = fixtureRow({ id: 42, hostel_id: 3, status: 'approved',
    from_date: new Date(now - 120000), to_date: new Date(now + 60000) });
  t.mock.method(Outpass, 'findOne', async () => pass);
  const scan = () => callController(scanOutpassQR, { role: 'security' }, { qrToken: 'fixture' });

  assert.equal((await scan()).code, 503);
  assert.equal(pass.status, 'approved');
  assert.equal(pass.exit_time, undefined);

  pass.status = 'outside';
  pass.exit_time = new Date(now - 120000);
  pass.to_date = new Date(now - 60000);
  const returned = await scan();
  assert.equal(returned.code, 200);
  assert.match(returned.body.message, /grace period was unavailable/);
  assert.equal(pass.status, 'late_return');
  assert.ok(pass.return_time instanceof Date);
});
