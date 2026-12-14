export function nextCalendarMonth(current,delta,now) {
  const candidate = current.clone().startOf('month').add(delta,'month');
  return candidate.isAfter(now,'month') ? current : candidate;
}
