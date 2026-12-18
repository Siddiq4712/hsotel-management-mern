// Return student-facing explanations only. Never send the matrix, rule targets or roster.
import { evaluateExit, weeklyRows, boundary, days, holiday } from './exitEvaluation.js';
import { slotAt, bound } from './exitGateSchedule.js';

const clock = (time) => {
  const [h, m] = time.split(':').map(Number);
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h % 24 < 12 ? ' am' : ' pm');
};
const range = (from, to) => clock(from) + ' – ' + clock(to);
const dateLabel = (date) =>
  new Date(date + 'T00:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
export function collegeGuide(p) {
  return {
    weekdays: range(p.start, p.end),
    saturday: p.start < p.saturday ? range(p.start, p.saturday) : 'No classes',
    rule: 'Tutor approval is needed if any part of your trip overlaps college hours, including your return day.',
    exceptions: 'Holidays and vacations are excluded. Sundays count only when marked as working days.',
  };
}
export function approvalGuide(p, input, student, evaluation = evaluateExit(p, input, student)) {
  if (evaluation.error) return { error: evaluation.error };
  const { tutorDate, items, resolved, ruleId } = evaluation;
  const [day, time] = input.depart.split('T');
  const dayKey = ['Holiday', 'Vacation'].includes(p.holidays.find((h) => h.date === day)?.type)
    ? holiday
    : days[new Date(day + 'T00:00Z').getUTCDay()];
  const slot =
    p.schemaVersion === 2
      ? slotAt(p, input.depart)
      : weeklyRows(p).find(
          (s) => s.on.includes(dayKey) && boundary(p, s.from) <= time && time < boundary(p, s.to),
        );
  const rule = p.rules.find((r) => r.id === ruleId);
  const exception = p.exceptions?.find(
    (e) => resolved?.exceptionIds?.includes(e.id) && e.action === 'replaceTemplate',
  );
  const special = rule || exception;
  const template = p.templates?.find((t) => t.id === resolved?.templateId);
  const period = slot ? dateLabel(day) + ' · ' + range(bound(p, slot.from), bound(p, slot.to)) : dateLabel(day);
  const end = tutorDate && new Date(tutorDate + 'T00:00Z').getUTCDay() === 6 ? p.saturday : p.end;
  const when = tutorDate && dateLabel(tutorDate) + ' · ' + range(p.start, end);
  const tutorReason = !when
    ? 'Your trip falls outside scheduled college hours.'
    : (input.returnAt.startsWith(tutorDate) && input.returnAt.slice(11) > p.start && input.returnAt.slice(11) < end
        ? 'Your return falls within college hours on '
        : input.depart.startsWith(tutorDate) && time >= p.start
          ? 'Your departure falls within college hours on '
          : 'You will be away during college hours on ') +
      when +
      '.';
  const routes = items
    .filter((i) => ['Required', 'Automatic', 'Optional'].includes(i.status))
    .map((i) => {
      const optional = i.status === 'Optional';
      const extra = i.name === 'Mess reduction';
      let why;
      if (extra)
        why =
          input.purpose +
          ' qualifies because your trip exceeds ' +
          p.minimum +
          ' ' +
          (p.minimum === 1 ? 'day' : 'days') +
          '.';
      else if (special) {
        const conditions = [period];
        if (special.purpose && special.purpose !== 'All') conditions.push(input.purpose);
        if (special.minimumHours) conditions.push('at least ' + special.minimumHours + ' hours away');
        if (special.returnBy) conditions.push('return by ' + special.returnBy.replace('T', ' '));
        why = 'Special approval rule for ' + conditions.join(' · ') + '.';
      } else if (i.name === 'Gate pass' || template?.overrides?.[i.name]) {
        why = 'Your departure schedule applies for ' + period + '.';
      } else {
        const others = i.approvers
          .split(/ → | \+ /)
          .filter((role) => !['Tutor', 'No approval stage'].includes(role));
        why = others.length
          ? others.join(' and ') +
            (others.length === 1 ? ' reviews' : ' review') +
            ' checkout under your hostel’s standard policy.'
          : 'Checkout is required for every trip.';
      }
      return {
        name: i.name,
        approvers: i.approvers === 'No approval stage' ? 'No approval needed' : i.approvers,
        optional,
        why: (optional ? 'Only if you include this item. ' : '') + why,
      };
    });
  return { tutor: !!tutorDate, tutorReason, routes: input.purpose ? routes : [], linked: !!resolved?.follow };
}
