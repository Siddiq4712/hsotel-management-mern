import { checkConversion } from '../../shared/exitConversion.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { sequelize, WorkflowSettingsChange, Enrollment } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import { getHostelWorkflowSettings, saveHostelWorkflowSettings } from './workflowSettingsService.js';
import { enabledFor } from './exitRollout.js';
import { queueExitNotice } from './exitNotices.js';
import { convertExit, validateSchedule } from '../../shared/exitWorkflowV2.js';
import { validateHostelExitPolicy } from '../../shared/hostelExitPolicy.js';
import { evaluateExit, items } from '../../shared/exitEvaluation.js';
import { epoch, gateClock, ist, slotAt } from '../../shared/exitGateSchedule.js';

const requireThat = (ok, message, status = 422) => {
  if (!ok) throw Object.assign(new Error(message), { status });
};
const general = [
  'start',
  'end',
  'saturday',
  'holidays',
  'limit',
  'notice',
  'monthly',
  'minimum',
  'reduction',
  'categories',
  'cap',
  'adjust',
  'events',
  'early',
  'grace',
  'campus',
  'expiry',
  'checkout',
  'checkin',
  'method',
  'extension',
];
const entryOf = (t) => t.configuration.hostel_exit?.hostel;
const shared = ['setGateStart', 'setCalendarDay', 'addException', 'convert'];
const changes = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !equal(a[k], b[k]));
const timing = (p) => [
  p.gate,
  p.exceptions.filter((e) => e.action === 'gateWindow'),
  ...(Object.values(p.gate).some((g) => g.mode === 'template')
    ? [p.slots, p.holidays, p.templates.map((t) => t.gateScan), p.start, p.end, p.saturday]
    : []),
];
export function describeTarget(t, now) {
  const p = entryOf(t)?.policy;
  const data = { id: t.hostel_id, name: t.hostel_name, revision: t.revision, policy: p };
  if (!p) return data;
  const current = p.schemaVersion === 2 ? p : convertExit(p);
  const slot = slotAt(current, ist(now));
  return {
    ...data,
    workflow: current.templates.find((v) => v.id === slot?.templateId)?.name,
    clock: gateClock(current, now),
    canRelax: enabledFor('RELAX', t.hostel_id),
  };
}
export function applyChange(p, op, { role, id, reason }) {
  const { type, checkpoint: key } = op;
  const gateKey = ['exit', 'entry'].includes(key);
  if (type === 'convert') {
    requireThat(!p.schemaVersion || p.schemaVersion === 1, 'This workflow is already converted.');
    const report = checkConversion(p);
    requireThat(!report.differences.length, 'Conversion changes requirements. Review the inventory report first.');
    return report.converted;
  }
  if (p.schemaVersion !== 2) {
    if (type === 'setWeekly') {
      requireThat(Array.isArray(op.rows) && op.rows.length <= 250, 'Check weekly periods.');
      p.weekly = op.rows.map(({ id, name, on, from, to, requirements, templateId }) => {
        requireThat(
          typeof templateId === 'string' && templateId.length > 0 && templateId.length <= 120,
          'Invalid template reference.',
        );
        return { id, name, on, from, to, requirements, templateId };
      });
      return p;
    }
    if (type === 'setLegacyDefaults') {
      const { matrix, mode, documents, exit, entry } = op;
      return { ...p, matrix, mode, documents, exit, entry };
    }
    requireThat(
      ['setCalendarDay', 'setGeneral', 'setRestrictions', 'setOfficers'].includes(type),
      'Convert this policy before using this operation.',
      409,
    );
  }
  switch (type) {
    case 'setCalendarDay':
      requireThat(role !== 'warden', 'Only Admin or Associate Wardens can change the calendar.', 403);
      p.holidays = p.holidays.filter((h) => h.date !== op.date);
      p.holidays.push({ date: op.date, type: op.value });
      break;
    case 'copyDay': {
      const { from, to } = op;
      requireThat(
        from !== to && p.slots.some((s) => s.days.includes(from)) && p.slots.some((s) => s.days.includes(to)),
        'Choose two different days.',
      );
      p.slots = p.slots
        .map((s) => ({ ...s, days: s.days.filter((d) => d !== to).concat(s.days.includes(from) ? [to] : []) }))
        .filter((s) => s.days.length);
      break;
    }
    case 'setGateStart':
      requireThat(gateKey && p.gate[key].mode === 'daily', 'Configure both daily boundaries first.');
      p.gate[key].start = op.start;
      break;
    case 'setGateRule':
      requireThat(gateKey, 'Choose a checkpoint.');
      p.gate[key] = op.rule;
      break;
    case 'addException': {
      if (op.exception) {
        requireThat(
          !op.exception.students?.length || op.hostelId === id,
          'Select a hostel for a student-specific change.',
        );
        requireThat(
          op.exception.action !== 'gateWindow' &&
            (role !== 'warden' || ['blockAll', 'blockItem'].includes(op.exception.action)),
          'Unavailable action.',
          403,
        );
        p.exceptions.push({ ...op.exception, enabled: true, reason });
        break;
      }
      requireThat(role !== 'warden', 'Special changes require an Associate Warden or Admin.', 403);
      requireThat(gateKey && p.gate[key].mode === 'daily', 'Choose a daily gate schedule.');
      requireThat(op.date >= ist(Date.now()).slice(0, 10), 'Choose today or a future date.');
      requireThat(
        op.start <= p.gate[key].start || enabledFor('RELAX', id),
        'Later starts require explicit authority.',
        403,
      );
      p.exceptions.push({
        action: 'gateWindow',
        enabled: true,
        id: op.id,
        date: op.date,
        start: op.start,
        checkpoint: key,
        reason,
      });
      break;
    }
    case 'endException': {
      const e = p.exceptions.find((e) => e.id === op.id && e.enabled);
      requireThat(
        e && (role !== 'warden' || ['blockAll', 'blockItem'].includes(e.action)),
        'Exception unavailable.',
        403,
      );
      if (e.action !== 'gateWindow') {
        e.enabled = false;
        break;
      }
      requireThat(
        e.start >= p.gate[e.checkpoint].start || enabledFor('RELAX', id),
        'Ending this change relaxes verification.',
        403,
      );
      e.enabled = false;
      break;
    }
    case 'setGeneral':
      requireThat(
        Object.keys(op.values).every((k) => general.includes(k) && !(role === 'warden' && k === 'holidays')),
        'Unavailable general setting.',
        403,
      );
      Object.assign(p, op.values);
      break;
    case 'setDefaultApproval':
      requireThat(items.includes(op.item), 'Choose an item.');
      p.defaults[op.item] = op.approval;
      break;
    case 'deleteTemplate':
      requireThat(
        !p.slots.some((s) => s.templateId === op.id) && !p.exceptions.some((e) => e.templateId === op.id),
        'Reassign every reference before removing this template.',
      );
      p.templates = p.templates.filter((t) => t.id !== op.id);
      break;
    case 'editTemplate':
      p.templates = p.templates.filter((t) => t.id !== op.template.id).concat(op.template);
      break;
    case 'assignSlot':
      p.slots = op.slots;
      break;
    case 'setOfficers':
      requireThat(role === 'admin', 'Only Admin can assign officers.', 403);
      p.officers = op.officers;
      break;
    case 'setRestrictions':
      requireThat(
        op.rules.every((r) => r.block === true),
        'Only restrictions are allowed.',
      );
      p.rules = [...p.rules.filter((r) => !r.block), ...op.rules];
      break;
    default:
      requireThat(false, 'Unsupported workflow operation.', 400);
  }
  return p;
}

export async function publishOperations(scope, body, user, preview, listSecurity) {
  const ids = [...(scope.hostelIds || [scope.id])].sort((a, b) => a - b);
  requireThat(scope.canEdit, 'Editing is unavailable for this scope.', 403);
  const { operations, operationId, revisions, reason } = body;
  requireThat(
    body.schemaVersion === 2 &&
      typeof reason === 'string' &&
      reason.trim() &&
      reason.length <= 500 &&
      typeof operationId === 'string' &&
      /^[a-zA-Z0-9_-]{8,100}$/.test(operationId) &&
      Array.isArray(operations) &&
      operations.length &&
      operations.length <= 250 &&
      operations.every((o) => o?.type),
    'Check the change, reason and operation ID.',
    400,
  );
  requireThat(
    !scope.hostelIds ||
      (revisions &&
        Object.keys(revisions).length === ids.length &&
        ids.every((id) => Number.isSafeInteger(revisions[id]))),
    'Assignments changed. Review the hostel list.',
    409,
  );
  requireThat(
    operations.every((o) => o.hostelId === undefined || ids.includes(o.hostelId)),
    'Choose an assigned hostel.',
    403,
  );
  const digest = createHash('sha256')
    .update(JSON.stringify([scope.id, body]))
    .digest('hex');
  return sequelize.transaction(async (transaction) => {
    const results = [];
    for (const id of ids) {
      const t = await getHostelWorkflowSettings(id, {
        transaction,
        lock: preview ? undefined : transaction.LOCK.UPDATE,
      });
      const previous = entryOf(t);
      const match = await WorkflowSettingsChange.findOne({
        where: {
          hostel_id: id,
          actor_id: user.userId,
          'configuration.hostel_exit.hostel.operation.id': operationId,
        },
        transaction,
        order: [['revision', 'ASC']],
      });
      if (match) {
        requireThat(
          entryOf(match).operation.digest === digest,
          'This operation ID was used for another change.',
          409,
        );
        results.push({ id, revision: match.revision, retry: true });
        continue;
      }
      requireThat(
        t.revision === (revisions?.[id] ?? body.revision),
        'Settings changed. Reload and review before publishing.',
        409,
      );
      const before = previous?.policy;
      requireThat(before, 'Publish a baseline workflow first.');
      let p = structuredClone(before);
      const ops = operations.filter((op) => op.hostelId === undefined || op.hostelId === id);
      if (!ops.length) continue;
      const enabled = enabledFor('EDITOR', id);
      requireThat(
        enabled ||
          (!previous.lastGatePolicy && before.schemaVersion !== 2 && !ops.some((op) => op.type === 'convert')),
        'Version 2 publishing is disabled for this hostel.',
        403,
      );
      requireThat(
        ids.length === 1 || ops.every((op) => op.hostelId === id || shared.includes(op.type)),
        'Choose a hostel for each local edit.',
      );
      requireThat(
        !ops.some((op) => op.type === 'convert') || ops.length === 1,
        'Review migration separately from policy changes.',
      );
      const restore = ops.find((o) => o.type === 'restoreVersion');
      if (restore) {
        requireThat(
          ops.length === 1 && scope.role !== 'warden',
          'Restore separately as Admin or Associate Warden.',
          403,
        );
        const old = await WorkflowSettingsChange.findOne({
          where: { hostel_id: id, revision: restore.revision },
          transaction,
        });
        requireThat(old && entryOf(old)?.policy, 'Revision unavailable.');
        requireThat(
          enabled || entryOf(old).policy.schemaVersion !== 2,
          'Version 2 publishing is disabled for this hostel.',
          403,
        );
        p = { ...entryOf(old).policy, officers: before.officers };
      } else {
        try {
          for (const op of ops)
            p = applyChange(p, structuredClone(op), { id, role: scope.role, reason: reason.trim() });
        } catch (e) {
          if (e.status) throw e;
          requireThat(false, 'Invalid operation fields.', 400);
        }
      }
      try {
        p = validateHostelExitPolicy(p);
        if (ops.some((op) => op.type === 'setWeekly')) {
          const model = convertExit(p);
          for (const row of p.weekly) {
            const t = model.templates.find((t) => t.id === row.templateId);
            requireThat(
              t && t.name === row.name && t.leave === row.requirements[0] && t.legacyGate === row.requirements[1],
              'Inconsistent shared template.',
            );
          }
          validateSchedule(model);
        }
      } catch (e) {
        requireThat(false, e.message);
      }
      if (p.schemaVersion === 2 && !enabledFor('RELAX', id)) {
        requireThat(
          !p.exceptions.some(
            (e) =>
              e.action === 'gateWindow' &&
              e.enabled &&
              e.start > p.gate[e.checkpoint].start &&
              !before.exceptions?.some(
                (old) => equal(old, e) && equal(before.gate[e.checkpoint], p.gate[e.checkpoint]),
              ),
          ),
          'Gate relaxation is disabled.',
          403,
        );
      }
      const exceptionStudents = (p.exceptions || [])
        .filter((e) => e.enabled && !before.exceptions?.some((old) => equal(old, e)))
        .flatMap((e) => e.students || [])
        .map(Number);
      const studentIds = [
        ...new Set([
          ...exceptionStudents,
          ...p.rules
            .filter(
              (r) =>
                r.student !== 'All' && !before.rules.some((old) => old.id === r.id && old.student === r.student),
            )
            .map((r) => Number(r.student)),
        ]),
      ];
      if (studentIds.length) {
        const eligible = await Enrollment.findAll({
          where: { hostel_id: id, student_id: studentIds, status: ['active', 'suspended'] },
          attributes: ['student_id'],
          transaction,
        });
        requireThat(
          studentIds.every((n) => eligible.some((row) => row.student_id === n)),
          'Choose students assigned to this hostel.',
          403,
        );
      }
      if (!equal(p.officers, before.officers)) {
        const officers = Object.keys(p.officers)
          .filter((k) => p.officers[k] !== 'Unassigned' && before.officers[k] !== p.officers[k])
          .map(Number);
        requireThat(
          !officers.length || (await listSecurity(officers)).length === officers.length,
          'Choose active security officers.',
        );
      }
      const open = await ExitRequest.findAll({
        where: {
          hostel_id: id,
          status: [
            'Draft',
            'Pending',
            'Correction required',
            'Ready for checkout',
            'Currently outside',
            'Overdue',
          ],
        },
        attributes: ['status', 'student_id', 'snapshot', 'trip', 'items'],
        transaction,
      });
      const summary = changes(before, p);
      const result = { id, name: t.hostel_name, summary, revision: t.revision, counts: {} };
      for (const row of open) result.counts[row.status] = (result.counts[row.status] || 0) + 1;
      const gateChanged = before.schemaVersion === 2 && p.schemaVersion === 2 && !equal(timing(p), timing(before));
      const affected = gateChanged
        ? open.filter(
            (row) =>
              row.snapshot?.liveGate &&
              (row.snapshot.resolved?.follow ||
                row.items?.some((item) => item.name === 'Gate pass' && item.status !== 'Rejected')) &&
              [row.trip.depart, row.trip.returnAt].some((when, i) => {
                const key = i ? 'entry' : 'exit',
                  at = epoch(when);
                return at >= Date.now() && gateClock(before, at)[key].mode !== gateClock(p, at)[key].mode;
              }),
          )
        : [];
      result.affected = affected.length;
      if (preview) {
        result.diff = summary.map((key) => ({ key, before: before[key], after: p[key] }));
        if (body.sample) {
          requireThat(
            typeof body.sample.depart === 'string' && typeof body.sample.returnAt === 'string',
            'Choose sample times.',
            400,
          );
          const { depart, returnAt, purpose } = body.sample;
          let student = { id: '', dept: '', batch: '' };
          if (body.sample.studentId) {
            const enrollment = await Enrollment.findOne({
              where: { hostel_id: id, student_id: body.sample.studentId, status: 'active' },
              transaction,
            });
            requireThat(enrollment, 'Choose an active resident of this hostel.', 403);
            student = {
              id: String(enrollment.student_id),
              dept: enrollment.department,
              batch: String(enrollment.erp_batch_year),
            };
          }
          result.sample = evaluateExit(p, { depart, returnAt, purpose, used: 0 }, student);
          if (body.sample.checkpoint && p.schemaVersion === 2) {
            const at = epoch(body.sample.checkpoint);
            requireThat(Number.isFinite(at), 'Choose a valid checkpoint time.');
            result.checkpoint = gateClock(p, at);
          }
        }
      } else {
        const entry = {
          policy: p,
          reason,
          operation: { id: operationId, digest, summary },
          ...(p.schemaVersion !== 2 &&
            (previous.lastGatePolicy || before.schemaVersion === 2) && {
              lastGatePolicy: previous.lastGatePolicy || before,
            }),
        };
        const saved = await saveHostelWorkflowSettings(
          id,
          null,
          user,
          t.revision,
          { scope: 'hostel', entry },
          transaction,
        );
        result.revision = saved.revision;
        if (gateChanged) {
          const officers = Object.keys(p.officers)
            .filter((k) => ['College Gate Security', 'Both'].includes(p.officers[k]))
            .map(Number);
          await queueExitNotice(
            {
              event_key: 'gate:' + id + ':' + saved.revision,
              category: 'general',
              subject: 'Gate schedule updated · ' + t.hostel_name,
              body: 'Review campus verification times before your next crossing.',
              priority: 'normal',
              scheduled_at: new Date(),
            },
            [...officers, ...affected.map((r) => r.student_id)],
            transaction,
          );
        }
      }
      results.push(result);
    }
    requireThat(results.length, 'Choose an assigned hostel.', 403);
    return results;
  });
}
