import { resolveExceptions, validateException } from './exitExceptions.js';
import { bound, dayKeys, epoch, gateClock, scanModes, slotAt, validTime } from './exitGateSchedule.js';
import { items, roles, weeklyRows, access, options } from './exitEvaluation.js';

const check = (ok, message) => {
  if (!ok) throw Object.assign(new Error(message), { status: 422 });
};
const name = (v) => typeof v === 'string' && v.trim() && v.length <= 120;
const unique = (rows) =>
  Array.isArray(rows) &&
  rows.length <= 250 &&
  rows.every((r) => name(r.id)) &&
  new Set(rows.map((r) => r.id)).size === rows.length;
const fields = (obj, allowed) =>
  obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every((k) => allowed.includes(k));
export function legacyApproval(p, i) {
  const permissions = Object.fromEntries(roles.map((role, r) => [role, p.matrix[r][i]]));
  const active = roles.filter((role) => permissions[role] === 'Approve');
  const stages =
    p.mode === 'Parallel'
      ? [active]
      : p.mode === 'Mixed'
        ? [
            active.filter((r) => roles.indexOf(r) < 2),
            ...active.filter((r) => roles.indexOf(r) >= 2).map((r) => [r]),
          ]
        : active.map((r) => [r]);
  return { access: permissions, stages: stages.filter((s) => s.length), document: p.documents[i] || null };
}
export function convertExit(p) {
  const rows = weeklyRows(p);
  return {
    ...p,
    weekly: rows,
    schemaVersion: 2,
    timezone: 'Asia/Kolkata',
    defaults: Object.fromEntries(items.map((item, i) => [item, legacyApproval(p, i)])),
    templates: [...new Map(rows.map((r) => [r.templateId || r.id, r])).values()].map((r) => ({
      id: r.templateId || r.id,
      name: r.name,
      leave: r.requirements[0],
      legacyGate: r.requirements[1],
      gateApproval: 'Separate',
      reduction: 'Inherit',
      overrides: {},
      gateScan: { exit: p.exit, entry: p.entry },
    })),
    slots: rows.map(({ id, on, from, to, templateId }) => ({
      id,
      days: on,
      from,
      to,
      templateId: templateId || id,
    })),
    gate: { exit: { mode: 'fixed', value: p.exit }, entry: { mode: 'fixed', value: p.entry } },
    exceptions: [],
  };
}
export const approvalFor = (p, t, item) => ({ ...p.defaults[item], ...t.overrides[item] });
function validateApproval(a, item, required) {
  check(
    fields(a, ['stages', 'access', 'document']) &&
      fields(a.access, roles) &&
      roles.every((r) => access.includes(a.access[r])) &&
      (a.document === null || name(a.document)) &&
      Array.isArray(a.stages) &&
      a.stages.every((s) => Array.isArray(s) && s.length > 0 && s.every((r) => roles.includes(r))),
    item + ' · invalid approval settings',
  );
  const flat = a.stages.flat();
  check(
    (!required || flat.length) &&
      new Set(flat).size === flat.length &&
      roles.every((r) => flat.includes(r) === (a.access[r] === 'Approve')),
    item + ' · check approval stages and access',
  );
}
export function validateV2(p) {
  check(
    p.timezone === 'Asia/Kolkata' &&
      unique(p.templates) &&
      unique(p.slots) &&
      unique(p.exceptions) &&
      fields(p.defaults, items),
    'Check identifiers and time zone',
  );
  items.forEach((item) => validateApproval(p.defaults[item], item, item === 'Checkout'));
  for (const rule of p.rules.filter((r) => !r.block && r.enabled)) {
    for (const i of [0, 2])
      if (i !== 2 || rule.requirements[i] !== 'Disabled')
        validateApproval(legacyApproval(rule, i), items[i], true);
  }
  for (const t of p.templates) {
    check(
      fields(t, ['id', 'name', 'leave', 'legacyGate', 'gateApproval', 'reduction', 'overrides', 'gateScan']) &&
        name(t.name) &&
        options.includes(t.leave) &&
        (t.legacyGate === undefined || options.includes(t.legacyGate)) &&
        ['Separate', 'FollowCheckout'].includes(t.gateApproval) &&
        ['Automatic', 'Optional', 'Disabled', 'Inherit'].includes(t.reduction) &&
        fields(t.overrides, items),
      'Invalid workflow template',
    );
    items.forEach((item, i) => {
      if (i === 2 && t.gateApproval === 'FollowCheckout') {
        check(!t.overrides[item] && !t.legacyGate, 'Remove separate gate settings before linking checkout');
        return;
      }
      validateApproval(
        approvalFor(p, t, item),
        item,
        i === 0 || (i === 2 && t.legacyGate !== 'Disabled') || (i === 3 && t.reduction !== 'Disabled'),
      );
    });
  }
  validateSchedule(p);
  check(fields(p.gate, ['exit', 'entry']), 'Invalid gate fields');
  for (const key of ['exit', 'entry']) {
    const r = p.gate[key];
    if (key === 'entry' && r === 'SameAsExit') continue;
    check(
      fields(
        r,
        r?.mode === 'daily'
          ? ['mode', 'start', 'end', 'outside']
          : r?.mode === 'fixed'
            ? ['mode', 'value']
            : ['mode'],
      ),
      'Unexpected gate field',
    );
    check(
      (r?.mode === 'fixed' && scanModes.includes(r.value)) ||
        (r?.mode === 'daily' &&
          validTime(r.start) &&
          validTime(r.end) &&
          r.start !== r.end &&
          r.outside === 'Optional') ||
        (r?.mode === 'template' && p.templates.every((t) => scanModes.includes(t.gateScan?.[key]))),
      'Check gate ' + key + ' hours',
    );
  }
  for (const e of p.exceptions) {
    if (e.action !== 'gateWindow') {
      validateException(e, p, items);
      continue;
    }
    check(
      e.action === 'gateWindow' &&
        ['exit', 'entry'].includes(e.checkpoint) &&
        name(e.reason) &&
        typeof e.enabled === 'boolean' &&
        /^\d{4}-\d\d-\d\d$/.test(e.date) &&
        Number.isFinite(Date.parse(e.date)) &&
        new Date(e.date).toISOString().startsWith(e.date) &&
        validTime(e.start),
      'Invalid gate exception',
    );
    if (!e.enabled) continue;
    const r = p.gate[e.checkpoint];
    check(
      r.mode === 'daily' &&
        e.start !== r.end &&
        r.start > r.end === e.start > r.end &&
        !p.exceptions.some(
          (other) => other !== e && other.enabled && other.date === e.date && other.checkpoint === e.checkpoint,
        ),
      'Overlapping or invalid gate change',
    );
  }
  return p;
}

// Respect an existing Tutor stage. Otherwise insert before staff, after Parent.
function checkoutApproval(plan, required, mode) {
  const assigned = plan.access.Tutor === 'Approve';
  if (assigned === required) return plan;
  const access = { ...plan.access, Tutor: required ? 'Approve' : 'Hidden' };
  const stages = plan.stages.map(group => group.filter(role => role !== 'Tutor')).filter(group => group.length);
  if (required) {
    const parent = stages.findIndex(group => group.includes('Parent'));
    if (mode === 'Parallel' && stages.length === 1) stages[0].splice(parent === 0 ? 1 : 0, 0, 'Tutor');
    else if (mode === 'Mixed' && parent >= 0) stages[parent].push('Tutor');
    else stages.splice(parent + 1, 0, ['Tutor']);
  }
  return { ...plan, access, stages };
}

export function evaluateV2(p, input, student, now, evaluate) {
  if (!student || typeof input.depart !== 'string' || typeof input.returnAt !== 'string')
    return { error: 'Choose a student and travel dates.' };
  const slot = slotAt(p, input.depart);
  if (!slot) return { error: 'No period covers this departure.' };
  const { template: t, blocks, exceptionIds } = resolveExceptions(p, slot, input, student);
  const weekly = [{ ...slot, on: slot.days, name: t.name, requirements: [t.leave, t.legacyGate || 'Required'] }];
  const result = evaluate(
    {
      ...p,
      schemaVersion: 1,
      weekly,
      rules: [...p.rules, ...blocks],
      reduction: t.reduction === 'Inherit' ? p.reduction : t.reduction,
    },
    input,
    student,
    now,
  );
  if (result.error) return result;
  const rule = p.rules.find((r) => r.id === result.ruleId);
  const follow = t.gateApproval === 'FollowCheckout' && !rule;
  const plans = {};
  result.items.forEach((item, i) => {
    if (i === 1) return;
    const base = rule && i !== 3 ? legacyApproval(rule, i) : approvalFor(p, t, item.name);
    const plan = i === 0 ? checkoutApproval(base, !!result.tutorDate, (rule || p).mode) : base;
    if (i === 2 && follow) {
      item.approvers = 'Follows checkout';
      item.document = '';
      return;
    }
    plans[item.name] = plan;
    item.document = plan.document || '';
    item.approvers = plan.stages.map((stage) => stage.join(' + ')).join(' → ') || 'No approval stage';
  });
  const estimate = gateClock(p, epoch(input.depart));
  const required = result.items.filter((i) => ['Required', 'Automatic'].includes(i.status));
  Object.assign(result.details, {
    'Campus exit': estimate.exit.mode,
    'Campus return': gateClock(p, epoch(input.returnAt)).entry.mode,
    'Required documents':
      required
        .map((i) => i.document)
        .filter(Boolean)
        .join(', ') || 'None',
    'Departure approval': required
      .filter((i) => i.name !== items[3])
      .map((i) => i.name + ' · ' + i.approvers)
      .join(', '),
    'Reduction approval': result.result[3] === 'Ineligible' ? 'Not applicable' : result.items[3].approvers,
  });
  if (exceptionIds.length) result.reasons.push('A special change applies to this departure.');
  if (follow) result.items = result.items.filter((i) => i.name !== 'Gate pass');
  return {
    ...result,
    resolved: { plans, follow, exceptionIds, templateId: t.id, slotId: slot.id, requirements: result.result },
  };
}

export function validateSchedule(p) {
  for (const s of p.slots)
    check(
      fields(s, ['id', 'days', 'from', 'to', 'templateId']) &&
        Array.isArray(s.days) &&
        s.days.length &&
        new Set(s.days).size === s.days.length &&
        s.days.every((d) => dayKeys.includes(d)) &&
        p.templates.some((t) => t.id === s.templateId) &&
        validTime(bound(p, s.from)) &&
        (validTime(bound(p, s.to)) || s.to === '24:00') &&
        bound(p, s.from) < bound(p, s.to),
      'Check period ' + s.id,
    );
  for (const day of dayKeys) {
    let cursor = '00:00';
    for (const s of p.slots
      .filter((s) => s.days.includes(day))
      .sort((a, b) => bound(p, a.from).localeCompare(bound(p, b.from)))) {
      check(bound(p, s.from) === cursor, day + ' · gap or overlap at ' + cursor);
      cursor = bound(p, s.to);
    }
    check(cursor === '24:00', day + ' · uncovered after ' + cursor);
  }
}
