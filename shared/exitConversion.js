import { convertExit, validateV2 } from './exitWorkflowV2.js';
import { evaluateExit, weeklyRows, purposes } from './exitEvaluation.js';
import { bound, epoch, ist } from './exitGateSchedule.js';

export function checkConversion(policy) {
  const converted = validateV2(convertExit(policy));
  const dates = new Set([
    '2027-01-03',
    '2027-01-04',
    '2027-01-05',
    '2027-01-06',
    '2027-01-07',
    '2027-01-08',
    '2027-01-09',
    ...policy.holidays.map((h) => h.date),
    ...policy.rules.flatMap((r) => [r.from, r.until]),
  ]);
  const times = new Set(weeklyRows(policy).flatMap((s) => [bound(policy, s.from), bound(policy, s.to)]));
  const differences = [];
  let checked = 0;
  function compare(p, date, time, delta, minutes, purpose, student = {}) {
    const at = epoch(date + 'T' + time) + delta * 60000;
    const input = { depart: ist(at), returnAt: ist(at + minutes * 60000), used: 0, purpose };
    const run = (c) => evaluateExit(c, input, student, at - 366 * 86400000);
    const before = run(p),
      after = run(p === policy ? converted : convertExit(p));
    checked++;
    for (const key of ['blocked', 'result', 'items', 'ruleId', 'days', 'error']) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key]) && differences.length < 20)
        differences.push({ date: input.depart, field: key });
    }
  }
  for (const date of dates) {
    for (const time of times) for (const delta of [-1, 0, 1]) compare(policy, date, time, delta, 60, purposes[0]);
    const hours = policy.minimum * 24;
    for (const minutes of [1440, Math.max(1, hours * 60), hours * 60 + 1])
      compare(policy, date, policy.start, 0, minutes, policy.categories[0] || 'Medical');
  }
  for (const r of policy.rules) {
    compare(
      policy,
      r.from,
      r.start || policy.start,
      0,
      Math.max(60, (r.minimumHours || 0) * 60),
      r.purpose || purposes[0],
      { id: r.student, dept: r.dept, batch: r.batch },
    );
  }
  if (!policy.holidays.length)
    compare(
      { ...policy, holidays: [{ date: '2027-01-04', type: 'Holiday' }] },
      '2027-01-04',
      policy.end,
      0,
      90,
      purposes[0],
    );
  return { checked, differences, converted };
}
