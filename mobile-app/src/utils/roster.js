export function markRemaining(editable, records, draft, status) {
  const next = { ...draft };
  for (const student of editable) {
    const id = student.userId ?? student.id;
    if (!records[id]?.reduction_request_id && !records[id]?.status && !next[id]) next[id] = status;
  }
  return next;
}

export function roomSections(students) {
  const rooms = new Map();
  for (const student of students) {
    const room = String(student.room_number ?? '').trim() || 'Unassigned';
    if (!rooms.has(room)) rooms.set(room, { key: room, data: [] });
    rooms.get(room).data.push(student);
  }
  return [...rooms.values()];
}
