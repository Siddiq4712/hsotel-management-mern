import { dayKeys, epoch, ist } from './exitGateSchedule.js';

const local = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) &&
  Number.isFinite(epoch(value)) &&
  ist(epoch(value)) === value;
const priority = (e) => (e.students?.length ? 3 : e.dept || e.batch ? 2 : 1);
const overlaps = (a, b) => !a?.length || !b?.length || a.some((v) => b.includes(v));
const paths = (e) =>
  e.action === 'overrideFields'
    ? Object.keys(e.values)
    : e.action === 'replaceTemplate'
      ? ['template', 'leave', 'reduction']
      : [];
const valid = (v) => typeof v === 'string' && v.trim() && v.length <= 120;
export function validateException(e, p, items) {
  const keys = [
    'id',
    'action',
    'reason',
    'enabled',
    'from',
    'until',
    'students',
    'dept',
    'batch',
    'purpose',
    'days',
    'minimumHours',
    'returnBy',
  ];
  const allowed = {
    blockAll: [],
    blockItem: ['item'],
    replaceTemplate: ['templateId'],
    overrideFields: ['values'],
  };
  if (
    !Object.hasOwn(allowed, e.action) ||
    !Object.keys(e).every((k) => keys.includes(k) || allowed[e.action].includes(k)) ||
    !valid(e.reason) ||
    typeof e.enabled !== 'boolean' ||
    !local(e.from) ||
    !local(e.until) ||
    e.from >= e.until ||
    (e.students !== undefined &&
      (!Array.isArray(e.students) ||
        e.students.length > 250 ||
        !e.students.every((n) => typeof n === 'string' && /^[1-9]\d*$/.test(n)))) ||
    (e.days !== undefined && (!Array.isArray(e.days) || !e.days.every((d) => dayKeys.includes(d)))) ||
    ![e.dept, e.batch, e.purpose].every((v) => v === undefined || valid(v)) ||
    (e.minimumHours !== undefined && (!Number.isFinite(e.minimumHours) || e.minimumHours < 0)) ||
    (e.returnBy !== undefined && !local(e.returnBy)) ||
    (e.action === 'blockItem' && !items.includes(e.item)) ||
    (e.action === 'replaceTemplate' && !p.templates.some((t) => t.id === e.templateId)) ||
    (e.action === 'overrideFields' &&
      (!e.values ||
        !Object.keys(e.values).length ||
        !Object.entries(e.values).every(([key, value]) =>
          key === 'leave'
            ? ['Required', 'Optional', 'Disabled'].includes(value)
            : key === 'reduction' && ['Automatic', 'Optional', 'Disabled', 'Inherit'].includes(value),
        )))
  )
    throw new Error('Check special change ' + e.id);
  if (
    e.enabled &&
    p.exceptions.some(
      (other) =>
        other !== e &&
        other.enabled &&
        other.action !== 'gateWindow' &&
        priority(e) === priority(other) &&
        e.from < other.until &&
        other.from < e.until &&
        overlaps(e.days, other.days) &&
        overlaps(e.students, other.students) &&
        ['dept', 'batch', 'purpose'].every((k) => !e[k] || !other[k] || e[k] === other[k]) &&
        paths(e).some((path) => paths(other).includes(path)),
    )
  )
    throw new Error('Conflicting changes for ' + e.reason);
}
export function resolveExceptions(p, slot, input, student) {
  const date = input.depart.slice(0, 10);
  const day = ['Holiday', 'Vacation'].includes(p.holidays.find((h) => h.date === date)?.type)
    ? dayKeys[7]
    : dayKeys[new Date(date).getUTCDay()];
  const matching = p.exceptions
    .filter(
      (e) =>
        e.action !== 'gateWindow' &&
        e.enabled &&
        e.from <= input.depart &&
        input.depart < e.until &&
        (!e.days?.length || e.days.includes(day)) &&
        (!e.students?.length || e.students.includes(String(student.id))) &&
        (!e.dept || student.dept === e.dept) &&
        (!e.batch || student.batch === e.batch) &&
        (!e.purpose || input.purpose === e.purpose) &&
        (!e.returnBy || input.returnAt <= e.returnBy) &&
        (!e.minimumHours || epoch(input.returnAt) - epoch(input.depart) >= e.minimumHours * 3600000),
    )
    .sort((a, b) => priority(a) - priority(b));
  let template = p.templates.find((t) => t.id === slot.templateId);
  const blocks = [];
  for (const e of matching) {
    if (e.action === 'replaceTemplate') template = p.templates.find((t) => t.id === e.templateId);
    else if (e.action === 'overrideFields') template = { ...template, ...e.values };
    else
      blocks.push({
        id: e.id,
        enabled: true,
        block: true,
        from: date,
        until: date,
        target: e.item || 'All requests',
        reason: e.reason,
      });
  }
  return { template, blocks, exceptionIds: matching.map((e) => e.id) };
}
