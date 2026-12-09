export const FILL_STRATEGIES = ['fill_first', 'spread_even', 'sequential'];
export const DEPARTMENT_RULES = ['any', 'same_department', 'different_departments'];
export const BATCH_RULES = ['any', 'same_batch', 'different_batches'];
export const RULE_ENFORCEMENTS = ['prefer', 'strict'];
export const STUDENT_ORDER_OPTIONS = [
  { value: 'default', label: 'Automatic (default)' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'roll_number', label: 'Roll number (ascending)' },
];
export const DEPARTMENT_ORDER_OPTIONS = [
  { value: 'none', label: 'No department order' },
  { value: 'alphabetical', label: 'A–Z' },
  { value: 'reverse_alphabetical', label: 'Z–A' },
  { value: 'random', label: 'Random' },
];

export function isValidStudentOrder(value) {
  // Accept the previous option for clients that still send it.
  return value === 'department' || STUDENT_ORDER_OPTIONS.some(option => option.value === value);
}
export const ALLOCATION_SOURCES = [
  'manual',
  'auto_enroll',
  'room_transfer',
  'hostel_transfer',
  'batch_transfer',
  'batch_promotion',
  'room_unavailable',
  'student_request',
  'bulk_auto',
];

export const FILL_STRATEGY_OPTIONS = [
  { value: 'fill_first', label: 'Fill partial rooms first' },
  { value: 'spread_even', label: 'Spread evenly across rooms' },
  { value: 'sequential', label: 'Sequential (floor & room number)' },
];

export const DEPARTMENT_RULE_OPTIONS = [
  { value: 'any', label: 'Any department (no restriction)' },
  { value: 'different_departments', label: 'Different departments per room (mix)' },
  { value: 'same_department', label: 'Same department per room (group)' },
];

export const BATCH_RULE_OPTIONS = [
  { value: 'same_batch', label: 'Same batch per room' },
  { value: 'different_batches', label: 'Different batches per room (mix)' },
  { value: 'any', label: 'Any batch (no restriction)' },
];

export const RULE_ENFORCEMENT_OPTIONS = [
  { value: 'prefer', label: 'Prefer (fallback allowed)' },
  { value: 'strict', label: 'Strict (no fallback)' },
];

export function normalizeDepartment(value) {
  const cleaned = String(value ?? '').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 100) : null;
}

export function departmentKey(value) {
  const normalized = normalizeDepartment(value);
  return normalized ? normalized.toLowerCase() : null;
}

export function compareRoomNumbers(a, b) {
  const strA = String(a ?? '').trim();
  const strB = String(b ?? '').trim();
  return strA.localeCompare(strB, undefined, { numeric: true, sensitivity: 'base' });
}

export function normalizeAllocationPolicy(overrides = {}, hostel = null) {
  const fillStrategy = overrides.fill_strategy ?? overrides.room_allocation_strategy ?? hostel?.room_allocation_strategy ?? 'fill_first';
  const departmentRule = overrides.department_rule ?? overrides.room_department_rule ?? hostel?.room_department_rule ?? 'any';
  const batchRule = overrides.batch_rule ?? overrides.room_batch_rule ?? hostel?.room_batch_rule ?? 'same_batch';
  const ruleEnforcement = overrides.rule_enforcement ?? overrides.room_rule_enforcement ?? hostel?.room_rule_enforcement ?? 'prefer';
  const studentOrder = overrides.student_order ?? 'default';
  const departmentOrder = overrides.department_order ?? 'none';
  const departmentOrderSeed = overrides.department_order_seed;
  if (!DEPARTMENT_ORDER_OPTIONS.some(option => option.value === departmentOrder)) {
    throw new Error('Select a valid department order.');
  }
  if (departmentOrder === 'random' && departmentOrderSeed != null &&
    (typeof departmentOrderSeed !== 'string' || !/^[a-f0-9]{32}$/.test(departmentOrderSeed))) {
    throw new Error('Invalid random department order. Preview the plan again.');
  }
  if (!isValidStudentOrder(studentOrder)) {
    throw new Error(`Invalid student allocation order: ${studentOrder}`);
  }

  if (!FILL_STRATEGIES.includes(fillStrategy)) {
    throw new Error(`Invalid fill strategy: ${fillStrategy}`);
  }
  if (!DEPARTMENT_RULES.includes(departmentRule)) {
    throw new Error(`Invalid department allocation rule: ${departmentRule}`);
  }
  if (!BATCH_RULES.includes(batchRule)) {
    throw new Error(`Invalid batch allocation rule: ${batchRule}`);
  }
  if (!RULE_ENFORCEMENTS.includes(ruleEnforcement)) {
    throw new Error(`Invalid rule enforcement mode: ${ruleEnforcement}`);
  }

  return {
    fill_strategy: fillStrategy,
    department_rule: departmentRule,
    batch_rule: batchRule,
    rule_enforcement: ruleEnforcement,
    ...(studentOrder !== 'default' ? { student_order: studentOrder } : {}),
    ...(departmentOrder !== 'none' ? { department_order: departmentOrder } : {}),
    ...(departmentOrder === 'random' && departmentOrderSeed ? { department_order_seed: departmentOrderSeed } : {}),
  };
}

export const ROOM_CATEGORIES = ['student', 'staff'];
export const ROOM_AVAILABILITY = ['available', 'unavailable'];

export const ROOM_CATEGORY_OPTIONS = [
  { value: 'student', label: 'Student room' },
  { value: 'staff', label: 'Staff room' },
];
export const ROOM_AVAILABILITY_OPTIONS = [
  { value: 'available', label: 'Available' },
  { value: 'unavailable', label: 'Unavailable' },
];

/** Staff residents are 'staff'; everyone else who lives in a room counts as a student. */
export function residentKind(resident) {
  const type = typeof resident === 'string' ? resident : resident?.resident_type;
  return type === 'staff' ? 'staff' : 'student';
}

export function roomCategory(room) {
  return room?.room_category === 'staff' ? 'staff' : 'student';
}

export function isRoomUnavailable(room) {
  return room?.availability === 'unavailable';
}

/**
 * Explains why `resident` cannot be placed in `room`, or returns null when it can.
 * Rules:
 * - Nobody is placed in a room marked unavailable.
 * - Students never go into staff rooms.
 * - Staff may use student rooms, but staff and students never share a room.
 * `occupants` are the people already in the room (each with resident_type).
 */
export function roomOccupancyBlock(room, resident, occupants = []) {
  const label = room?.room_number ? `Room ${room.room_number}` : 'This room';
  if (isRoomUnavailable(room)) {
    return `${label} is unavailable${room.unavailable_reason ? ` (${room.unavailable_reason})` : ''}.`;
  }
  const kind = residentKind(resident);
  if (kind === 'student' && roomCategory(room) === 'staff') {
    return `${label} is a staff room. Students cannot be placed in it.`;
  }
  const occupantKinds = (occupants || []).map(residentKind);
  if (kind === 'staff' && occupantKinds.includes('student')) {
    return `${label} has students in it. Staff can only use an empty student room or one with staff only.`;
  }
  if (kind === 'student' && occupantKinds.includes('staff')) {
    return `${label} has staff in it. Students cannot share a room with staff.`;
  }
  return null;
}

export function canOccupy(room, resident, occupants = []) {
  return roomOccupancyBlock(room, resident, occupants) === null;
}
