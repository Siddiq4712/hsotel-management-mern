const compareNames = (a, b) => a.name.localeCompare(b.name);
const roomOptions = { numeric: true, sensitivity: 'base' };
const compareRooms = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
  ? new Intl.Collator(undefined, roomOptions).compare
  : (a, b) => a.localeCompare(b, undefined, roomOptions);

// Sort a copy so the original roster and student-keyed attendance drafts stay intact.
export function sortAttendanceStudents(students, sortBy) {
  const ordered = students.map(student => ({
    student,
    name: String(student.userName || student.username || ''),
    room: String(student.room_number ?? '').trim(),
  }));
  if (sortBy === 'name') {
    ordered.sort(compareNames);
  } else {
    const direction = sortBy === 'room_desc' ? -1 : 1;
    ordered.sort((a, b) => {
      if (!a.room || !b.room) return a.room ? -1 : b.room ? 1 : compareNames(a, b);
      return direction * compareRooms(a.room, b.room) || compareNames(a, b);
    });
  }
  return ordered.map(({ student }) => student);
}
