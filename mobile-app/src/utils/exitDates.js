export const istTime = value => Date.parse(String(value || '').replace(' ', 'T') + '+05:30');
export const wallTime = date => new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 16);
export function dateError(value, departure, now = Date.now()) {
  const time = istTime(value);
  if (!Number.isFinite(time)) return 'Select a date and time.';
  if (departure && time <= istTime(departure)) return 'Return must be after departure.';
  if (time < now) return 'Choose a time in the future.';
  return '';
}
