export const ist = (ms) => new Date(ms + 19800000).toISOString().slice(0, 16);
export const epoch = (local) => Date.parse(local + '+05:30');
export const offsetDay = (date, n) => ist(epoch(date + 'T00:00') + 86400000 * n).slice(0, 10);
export const validTime = (value) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
export const scanModes = ['Mandatory', 'Optional', 'Disabled'];
export const dayKeys = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Holiday / vacation',
];
export const bound = (p, value) => (['start', 'end', 'saturday'].includes(value) ? p[value] : value);
export function slotAt(p, local) {
  const [date, time] = local.split('T');
  const type = p.holidays.find((h) => h.date === date)?.type;
  const day = dayKeys[['Holiday', 'Vacation'].includes(type) ? 7 : new Date(date).getUTCDay()];
  return p.slots.find((s) => s.days.includes(day) && bound(p, s.from) <= time && time < bound(p, s.to));
}
export function gateAt(p, checkpoint, now) {
  const key = p.gate[checkpoint] === 'SameAsExit' ? 'exit' : checkpoint;
  const rule = p.gate[key];
  const local = ist(now),
    date = local.slice(0, 10);
  if (rule.mode === 'fixed' && scanModes.includes(rule.value)) return { mode: rule.value, source: key + ' fixed' };
  if (rule.mode === 'template') {
    const slot = slotAt(p, local);
    const template = p.templates.find((t) => t.id === slot?.templateId);
    const mode = template?.gateScan?.[key];
    if (!scanModes.includes(mode)) throw new Error('Gate schedule unavailable');
    return { mode, source: slot.id, next: epoch(date + 'T' + bound(p, slot.to)) };
  }
  if (rule.mode !== 'daily' || !validTime(rule.start) || !validTime(rule.end) || rule.start === rule.end)
    throw new Error('Gate schedule unavailable');
  for (const n of [-1, 0, 1]) {
    const anchor = offsetDay(date, n);
    const special = p.exceptions.find(
      (e) => e.enabled && e.action === 'gateWindow' && e.date === anchor && e.checkpoint === key,
    );
    const start = epoch(anchor + 'T' + (special?.start || rule.start));
    const end = epoch(offsetDay(anchor, Number(rule.start > rule.end)) + 'T' + rule.end);
    if (now < start) return { mode: 'Optional', source: key + ' outside', next: start };
    if (now < end) return { mode: 'Mandatory', source: special?.id || key + ' daily', next: end };
  }
  throw new Error('Gate schedule unavailable');
}
export function gateClock(p, now) {
  const exit = gateAt(p, 'exit', now),
    entry = gateAt(p, 'entry', now);
  const next = Math.min(exit.next ?? Infinity, entry.next ?? Infinity);
  return { exit, entry, serverTime: now, nextTransition: Number.isFinite(next) ? next : null };
}
