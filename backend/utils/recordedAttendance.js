export function mergeRecordedAttendance(manual, gps) {
  const byDay = new Map();
  for (const row of manual) {
    const key = `${row.student_id}:${row.date}`;
    if (!byDay.has(key) || row.reduction_request_id) byDay.set(key, row.get({ plain: true }));
  }
  for (const row of gps) {
    const key = `${row.user_id}:${row.attendance_date}`;
    if (!byDay.has(key)) byDay.set(key, { id: `gps-${row.id}`, student_id: row.user_id, date: row.attendance_date, status: row.status, source: 'GPS', Student: row.User });
  }
  return [...byDay.values()];
}
