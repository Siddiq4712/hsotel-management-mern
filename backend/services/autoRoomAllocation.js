import { Op } from 'sequelize';
import { createHash, randomBytes } from 'node:crypto';
import * as defaultModels from '../models/index.js';
import {
  ALLOCATION_SOURCES,
  canOccupy,
  compareRoomNumbers,
  residentKind,
  roomCategory,
  departmentKey,
  normalizeAllocationPolicy,
  normalizeDepartment,
  roomOccupancyBlock,
} from '../../shared/roomAllocationRules.js';
import { assertRoomOccupancy, getStudentRoleIds } from './roomAllotment.js';

function normalizeId(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function normalizeFloor(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 ? num : null;
}

function normalizeSource(source, fallback = 'manual') {
  return ALLOCATION_SOURCES.includes(source) ? source : fallback;
}

function roomPosition(room) {
  const floor = normalizeFloor(room?.floor);
  return floor === null ? null : { floor, room_number: room?.room_number };
}

function compareRoomPositions(a, b) {
  if (a.floor !== b.floor) return a.floor - b.floor;
  return compareRoomNumbers(a.room_number, b.room_number);
}

/**
 * Builds an inclusive start/end room range from a room pool. Rooms below the start room
 * (lower floor, or an earlier number on the same floor) and after the end room are never used.
 */
export function resolveRoomRange(rooms, { startRoomId = null, endRoomId = null, residentType = 'student' } = {}) {
  const startId = normalizeId(startRoomId);
  const endId = normalizeId(endRoomId);
  if (!startId && !endId) return null;
  const find = (id, label) => {
    const room = (rooms || []).find(r => Number(r.id) === id);
    if (!room) throw Object.assign(new Error(`The selected ${label} room is not an active room in this hostel.`), { status: 400 });
    if (!canOccupy(room, residentType)) {
      throw Object.assign(new Error(`Room ${room.room_number} cannot be used as the ${label} room for this allocation.`), { status: 400 });
    }
    const position = roomPosition(room);
    if (!position) throw Object.assign(new Error(`Room ${room.room_number} has no floor set. Set its floor before using it as the ${label} room.`), { status: 400 });
    return { id: Number(room.id), ...position };
  };
  const start = startId ? find(startId, 'start') : null;
  const end = endId ? find(endId, 'end') : null;
  if (start && end && compareRoomPositions(start, end) > 0) {
    throw Object.assign(new Error('The end room must come after the start room.'), { status: 400 });
  }
  return { start, end };
}

export function isRoomInRange(room, range) {
  if (!range) return true;
  const position = roomPosition(room);
  if (!position) return false;
  if (range.start && compareRoomPositions(position, range.start) < 0) return false;
  if (range.end && compareRoomPositions(position, range.end) > 0) return false;
  return true;
}

function describeRoomRange(range) {
  if (range.start && range.end) return `from room ${range.start.room_number} to ${range.end.room_number}`;
  if (range.start) return `from room ${range.start.room_number} onwards`;
  return `up to room ${range.end.room_number}`;
}

function sortStudentBase(a, b) {
  const batchDiff = (Number(a.session_id) || 0) - (Number(b.session_id) || 0);
  if (batchDiff !== 0) return batchDiff;
  const rollCmp = String(a.roll_number ?? '').localeCompare(String(b.roll_number ?? ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  if (rollCmp !== 0) return rollCmp;
  return (Number(a.student_id) || 0) - (Number(b.student_id) || 0);
}

const studentOrderFields = {
  department: student => departmentKey(student.department),
  name: student => student.userName ?? student.name,
  roll_number: student => student.roll_number ?? student.roll,
};

/**
 * Orders students for bulk auto-allocation so roommate composition rules work effectively:
 * - `different_departments`: interleaves students round-robin across departments so one
 *   department does not exhaust all partial rooms before other departments are placed.
 * - `same_department`: clusters students by (department, session_id).
 */
export function orderStudentsForAllocation(students, policy = {}) {
  const list = [...(students || [])];
  if (list.length <= 1) return list;

  const normalized = normalizeAllocationPolicy(policy);
  const ordered = orderStudentsByPolicy(list, normalized);
  if (!normalized.department_order) return ordered;

  const departments = new Map();
  const withoutDepartment = [];
  for (const student of ordered) {
    const department = departmentKey(student.department);
    if (!department) {
      withoutDepartment.push(student);
      continue;
    }
    if (!departments.has(department)) departments.set(department, []);
    departments.get(department).push(student);
  }

  const seed = normalized.department_order === 'random'
    ? normalized.department_order_seed ?? randomBytes(16).toString('hex')
    : null;
  const sortedDepartments = [...departments.keys()].map(department => ({
    department,
    sortKey: seed ? createHash('sha256').update(seed).update(department).digest('hex') : department,
  }));
  const direction = normalized.department_order === 'reverse_alphabetical' ? -1 : 1;
  sortedDepartments.sort((a, b) => direction * a.sortKey.localeCompare(b.sortKey));
  return [...sortedDepartments.flatMap(({ department }) => departments.get(department)), ...withoutDepartment];
}

function orderStudentsByPolicy(list, { department_rule, student_order }) {
  if (student_order) {
    const field = studentOrderFields[student_order];
    return list.sort((a, b) => {
      const first = String(field(a) ?? '').trim();
      const second = String(field(b) ?? '').trim();
      return Number(!first) - Number(!second) || compareRoomNumbers(first, second) || sortStudentBase(a, b);
    });
  }

  if (department_rule === 'different_departments') {
    const buckets = new Map();
    for (const student of [...list].sort(sortStudentBase)) {
      const key = departmentKey(student.department) || '__unassigned__';
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(student);
    }
    const groups = [...buckets.values()].sort((a, b) => b.length - a.length);
    const ordered = [];
    let index = 0;
    while (ordered.length < list.length) {
      let pushed = false;
      for (const group of groups) {
        if (index < group.length) {
          ordered.push(group[index]);
          pushed = true;
        }
      }
      if (!pushed) break;
      index += 1;
    }
    return ordered;
  }

  if (department_rule === 'same_department') {
    return list.sort((a, b) => {
      const deptA = departmentKey(a.department) || '\uffff';
      const deptB = departmentKey(b.department) || '\uffff';
      if (deptA !== deptB) return deptA.localeCompare(deptB);
      return sortStudentBase(a, b);
    });
  }

  return list.sort(sortStudentBase);
}

/**
 * Evaluates a candidate room for a single student under the configured policy and filters.
 * Returns null if the room has no capacity, is inactive, or violates a strict constraint.
 */
export function evaluateRoomForStudent(room, student, policy = {}, options = {}) {
  if (!room || room.is_active === false || room.room_type_active === false) return null;
  const capacity = Math.max(0, Number(room.capacity) || 0);
  const occupants = Array.isArray(room.occupants) ? room.occupants : [];
  if (capacity <= 0 || occupants.length >= capacity) return null;
  // Unavailable rooms, staff rooms for students, and staff/student mixing are never allowed.
  if (roomOccupancyBlock(room, student, occupants)) return null;

  const excludeIds = options.excludeRoomIds instanceof Set
    ? options.excludeRoomIds
    : new Set((options.excludeRoomIds || []).map(Number));
  if (excludeIds.has(Number(room.id))) return null;
  if (!isRoomInRange(room, options.roomRange)) return null;

  const targetRoomTypeId = normalizeId(options.roomTypeId);
  const preferredFloor = normalizeFloor(options.preferredFloor);
  const strictFilter = Boolean(options.strictFilter);

  const roomTypeMatch = !targetRoomTypeId || Number(room.room_type_id) === targetRoomTypeId;
  const floorMatch = preferredFloor === null || Number(room.floor) === preferredFloor;
  if (strictFilter && (!roomTypeMatch || !floorMatch)) return null;

  const normalized = normalizeAllocationPolicy(policy);
  const studentDept = departmentKey(student?.department);
  const studentBatch = normalizeId(student?.session_id);
  const occupantDepts = occupants.map(o => departmentKey(o.department)).filter(Boolean);
  const occupantBatches = occupants.map(o => normalizeId(o.session_id)).filter(Boolean);

  let deptMatch = true;
  let deptAffinity = 0; // higher = better cluster match when same_department
  let deptMissingConflict = false;

  if (normalized.department_rule === 'different_departments') {
    if (!studentDept) {
      deptMatch = normalized.rule_enforcement !== 'strict';
      deptMissingConflict = normalized.rule_enforcement === 'strict';
    } else {
      deptMatch = !occupantDepts.includes(studentDept);
    }
  } else if (normalized.department_rule === 'same_department') {
    if (!studentDept) {
      deptMatch = normalized.rule_enforcement !== 'strict';
      deptMissingConflict = normalized.rule_enforcement === 'strict';
    } else if (occupants.length === 0) {
      deptMatch = true;
      deptAffinity = 0;
    } else {
      const sameDeptOccupants = occupantDepts.filter(d => d === studentDept).length;
      const otherDeptOccupants = occupantDepts.filter(d => d !== studentDept).length;
      deptMatch = otherDeptOccupants === 0;
      deptAffinity = deptMatch && sameDeptOccupants > 0 ? 1 : 0;
    }
  }

  let batchMatch = true;
  let batchAffinity = 0;
  if (normalized.batch_rule === 'same_batch' && studentBatch) {
    if (occupants.length === 0) {
      batchMatch = true;
      batchAffinity = 0;
    } else {
      const otherBatches = occupantBatches.filter(b => b !== studentBatch).length;
      batchMatch = otherBatches === 0;
      batchAffinity = batchMatch && occupantBatches.includes(studentBatch) ? 1 : 0;
    }
  } else if (normalized.batch_rule === 'different_batches' && studentBatch) {
    batchMatch = !occupantBatches.includes(studentBatch);
  }

  const ruleCompliant = deptMatch && batchMatch;
  if (normalized.rule_enforcement === 'strict' && !ruleCompliant) {
    return null;
  }

  return {
    room,
    occupied: occupants.length,
    capacity,
    spacesLeft: capacity - occupants.length,
    roomTypeMatch,
    floorMatch,
    deptMatch,
    batchMatch,
    ruleCompliant,
    deptAffinity,
    batchAffinity,
    deptMissingConflict,
  };
}

function compareEvaluatedRooms(a, b, fillStrategy) {
  if (a.ruleCompliant !== b.ruleCompliant) return a.ruleCompliant ? -1 : 1;
  if (a.deptMatch !== b.deptMatch) return a.deptMatch ? -1 : 1;
  if (a.batchMatch !== b.batchMatch) return a.batchMatch ? -1 : 1;
  if (a.roomTypeMatch !== b.roomTypeMatch) return a.roomTypeMatch ? -1 : 1;
  if (a.floorMatch !== b.floorMatch) return a.floorMatch ? -1 : 1;
  if (a.deptAffinity !== b.deptAffinity) return b.deptAffinity - a.deptAffinity;
  if (a.batchAffinity !== b.batchAffinity) return b.batchAffinity - a.batchAffinity;

  if (fillStrategy === 'fill_first') {
    const aOccupied = a.occupied > 0 ? 1 : 0;
    const bOccupied = b.occupied > 0 ? 1 : 0;
    if (aOccupied !== bOccupied) return bOccupied - aOccupied;
    if (aOccupied && bOccupied && a.spacesLeft !== b.spacesLeft) {
      return a.spacesLeft - b.spacesLeft;
    }
  } else if (fillStrategy === 'spread_even') {
    const ratioA = a.capacity > 0 ? a.occupied / a.capacity : 1;
    const ratioB = b.capacity > 0 ? b.occupied / b.capacity : 1;
    if (ratioA !== ratioB) return ratioA - ratioB;
    if (a.occupied !== b.occupied) return a.occupied - b.occupied;
  }

  const floorA = a.room.floor == null ? Number.MAX_SAFE_INTEGER : Number(a.room.floor);
  const floorB = b.room.floor == null ? Number.MAX_SAFE_INTEGER : Number(b.room.floor);
  if (floorA !== floorB) return floorA - floorB;

  return compareRoomNumbers(a.room.room_number, b.room.room_number);
}

/**
 * Picks the highest-scoring eligible room for a student from a room pool.
 */
export function selectBestRoomForStudent(rooms, student, policy = {}, options = {}) {
  const normalized = normalizeAllocationPolicy(policy);
  const evaluated = [];
  for (const room of rooms) {
    const candidate = evaluateRoomForStudent(room, student, normalized, options);
    if (candidate) evaluated.push(candidate);
  }
  if (!evaluated.length) return null;
  evaluated.sort((a, b) => compareEvaluatedRooms(a, b, normalized.fill_strategy));
  return evaluated[0];
}

function buildUnassignedReason(rooms, student, policy, options) {
  const freeRooms = rooms.filter(r =>
    r.is_active !== false
    && r.room_type_active !== false
    && Number(r.capacity) > (r.occupants?.length || 0)
    && !(options.excludeRoomIds instanceof Set ? options.excludeRoomIds.has(Number(r.id)) : false)
  );
  if (!freeRooms.length) return 'No available beds in the hostel.';
  if (!freeRooms.some(r => canOccupy(r, student, r.occupants))) {
    return residentKind(student) === 'staff'
      ? 'No available beds for staff. Free beds are in unavailable rooms or rooms with students.'
      : 'No available beds in student rooms. Free beds are in staff rooms, unavailable rooms or rooms with staff.';
  }
  if (options.roomRange && !rooms.some(r =>
    isRoomInRange(r, options.roomRange)
    && r.is_active !== false
    && r.room_type_active !== false
    && Number(r.capacity) > (r.occupants?.length || 0)
    && canOccupy(r, student, r.occupants)
  )) {
    return `No available beds ${describeRoomRange(options.roomRange)}.`;
  }

  const normalized = normalizeAllocationPolicy(policy);
  if (normalized.department_rule !== 'any' && !departmentKey(student?.department) && normalized.rule_enforcement === 'strict') {
    return 'Student department is required for the strict department room rule.';
  }
  if (options.strictFilter && (options.roomTypeId || options.preferredFloor != null)) {
    return 'No available bed matches the selected room type or floor.';
  }
  if (normalized.rule_enforcement === 'strict') {
    const parts = [];
    if (normalized.department_rule === 'different_departments') parts.push('different departments per room');
    if (normalized.department_rule === 'same_department') parts.push('same department per room');
    if (normalized.batch_rule === 'same_batch') parts.push('same batch per room');
    if (normalized.batch_rule === 'different_batches') parts.push('different batches per room');
    if (parts.length) return `No available bed satisfies strict rule (${parts.join(', ')}).`;
  }
  return 'No eligible bed available.';
}

/**
 * Plans room allocations against an in-memory room pool.
 */
export function planAutoAllocations({ students, rooms, policy = {}, options = {} }) {
  const normalized = normalizeAllocationPolicy(policy);
  if (normalized.department_order === 'random' && !normalized.department_order_seed) {
    normalized.department_order_seed = randomBytes(16).toString('hex');
  }
  const simulatedRooms = (rooms || []).map(room => ({
    ...room,
    occupants: [...(room.occupants || [])],
  }));
  const orderedStudents = orderStudentsForAllocation(students, normalized);

  const assignments = [];
  const unassigned = [];

  for (const student of orderedStudents) {
    const perStudentOptions = {
      ...options,
      roomTypeId: student.room_type_id ?? options.roomTypeId,
      preferredFloor: student.preferred_floor ?? options.preferredFloor,
    };
    const selection = selectBestRoomForStudent(simulatedRooms, student, normalized, perStudentOptions);
    if (!selection) {
      unassigned.push({
        student_id: student.student_id,
        userName: student.userName || '',
        roll_number: student.roll_number || '',
        department: normalizeDepartment(student.department),
        session_id: student.session_id ?? null,
        batch: student.batch || null,
        status: 'unassigned',
        reason: buildUnassignedReason(simulatedRooms, student, normalized, perStudentOptions),
      });
      continue;
    }

    const room = selection.room;
    const existingDepartments = [...new Set(room.occupants.map(o => normalizeDepartment(o.department)).filter(Boolean))];
    room.occupants.push({
      student_id: student.student_id,
      department: normalizeDepartment(student.department),
      session_id: student.session_id ?? null,
      resident_type: residentKind(student),
    });

    assignments.push({
      student_id: student.student_id,
      userName: student.userName || '',
      roll_number: student.roll_number || '',
      department: normalizeDepartment(student.department),
      session_id: student.session_id ?? null,
      batch: student.batch || null,
      room_id: room.id,
      room_number: room.room_number,
      floor: room.floor ?? null,
      room_type_id: room.room_type_id,
      room_type_name: room.room_type_name || null,
      rule_compliant: selection.ruleCompliant,
      fallback_used: !selection.ruleCompliant || !selection.roomTypeMatch || !selection.floorMatch,
      roommate_departments: existingDepartments,
      status: 'ready',
    });
  }

  return {
    policy: normalized,
    assignments,
    unassigned,
    summary: {
      totalStudents: orderedStudents.length,
      assignedCount: assignments.length,
      unassignedCount: unassigned.length,
      fallbackCount: assignments.filter(a => a.fallback_used).length,
    },
  };
}

/**
 * Plans rooms for staff: staff rooms first, then any room staff may use
 * (an empty student room or one with staff only). Does not change `rooms`.
 */
export function planStaffAllocations({ staff, rooms, policy = {}, options = {} }) {
  const pool = (rooms || []).map(room => ({ ...room, occupants: [...(room.occupants || [])] }));
  const byId = new Map(staff.map(person => [Number(person.student_id), person]));
  const first = planAutoAllocations({ students: staff, rooms: pool.filter(room => roomCategory(room) === 'staff'), policy, options });
  const poolById = new Map(pool.map(room => [Number(room.id), room]));
  for (const item of first.assignments) {
    const person = byId.get(Number(item.student_id));
    poolById.get(Number(item.room_id))?.occupants.push({
      student_id: item.student_id, department: person?.department ?? null, session_id: null, resident_type: 'staff',
    });
  }
  const leftover = new Set(first.unassigned.map(u => Number(u.student_id)));
  const second = leftover.size
    ? planAutoAllocations({ students: staff.filter(p => leftover.has(Number(p.student_id))), rooms: pool, policy, options })
    : { assignments: [], unassigned: [] };
  const assignments = [...first.assignments, ...second.assignments];
  return {
    policy: first.policy,
    assignments,
    unassigned: second.unassigned,
    summary: {
      totalStudents: staff.length,
      assignedCount: assignments.length,
      unassignedCount: second.unassigned.length,
      fallbackCount: assignments.filter(a => a.fallback_used).length,
    },
  };
}

/**
 * Loads active rooms in a hostel with active occupants (department & batch info).
 */
export async function loadHostelRoomPool({ hostelId, transaction = null, lock = false, models = defaultModels }) {
  const rooms = await models.HostelRoom.findAll({
    where: { hostel_id: hostelId, is_active: true },
    include: [{
      model: models.RoomType,
      attributes: ['id', 'name', 'capacity', 'is_active'],
      required: true,
      where: { is_active: true },
    }],
    order: [['id', 'ASC']],
    ...(transaction ? { transaction } : {}),
    ...(transaction && lock ? { lock: transaction.LOCK.UPDATE } : {}),
  });

  const roomIds = rooms.map(r => r.id);
  const activeAllotments = roomIds.length
    ? await models.RoomAllotment.findAll({
        where: { room_id: { [Op.in]: roomIds }, is_active: true },
        include: [{
          model: models.User,
          as: 'AllotmentStudent',
          attributes: ['userId', 'department_name', 'resident_type'],
          required: false,
          include: [{
            model: models.Enrollment,
            as: 'tbl_Enrollment',
            where: { hostel_id: hostelId, status: 'active' },
            attributes: ['session_id', 'department'],
            required: false,
          }],
        }],
        ...(transaction ? { transaction } : {}),
        ...(transaction && lock ? { lock: transaction.LOCK.UPDATE } : {}),
      })
    : [];

  const occupantsByRoom = new Map();
  for (const allotment of activeAllotments) {
    const student = allotment.AllotmentStudent;
    const enrollment = student?.tbl_Enrollment?.[0];
    const entry = {
      student_id: allotment.student_id,
      department: normalizeDepartment(student?.department_name || enrollment?.department),
      session_id: enrollment?.session_id ?? null,
      resident_type: student?.resident_type || 'student',
    };
    if (!occupantsByRoom.has(allotment.room_id)) occupantsByRoom.set(allotment.room_id, []);
    occupantsByRoom.get(allotment.room_id).push(entry);
  }

  return rooms.map(room => ({
    id: room.id,
    hostel_id: room.hostel_id,
    room_number: room.room_number,
    floor: room.floor,
    room_type_id: room.room_type_id,
    room_type_name: room.RoomType?.name || null,
    room_type_active: room.RoomType?.is_active !== false,
    capacity: Math.max(0, Number(room.RoomType?.capacity) || 0),
    is_active: room.is_active !== false,
    room_category: room.room_category || 'student',
    availability: room.availability || 'available',
    unavailable_reason: room.unavailable_reason || null,
    occupants: occupantsByRoom.get(room.id) || [],
    model: room,
  }));
}

async function resolveTargetHostelPolicy({ hostelId, overrides = {}, transaction = null, lock = false, models = defaultModels }) {
  const hostel = await models.Hostel.findByPk(hostelId, {
    ...(transaction ? { transaction } : {}),
    ...(transaction && lock ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  if (!hostel || !hostel.is_active) {
    throw Object.assign(new Error('Target hostel is invalid or inactive.'), { status: 400 });
  }
  return {
    hostel,
    policy: normalizeAllocationPolicy(overrides, hostel),
  };
}

/**
 * Automatically allocates an available room for a single student inside an active transaction.
 */
export async function allocateStudentRoom({
  studentId,
  hostelId,
  sessionId = null,
  department = null,
  policyOverrides = {},
  roomTypeId = null,
  preferredFloor = null,
  strictFilter = false,
  excludeRoomIds = [],
  allocationSource = 'auto_enroll',
  actorId = null,
  capacityMode = 'best_effort',
  transaction,
  models = defaultModels,
}) {
  if (!transaction) {
    return models.sequelize.transaction(tx =>
      allocateStudentRoom({
        studentId, hostelId, sessionId, department, policyOverrides, roomTypeId,
        preferredFloor, strictFilter, excludeRoomIds, allocationSource, actorId,
        capacityMode, transaction: tx, models,
      })
    );
  }

  const { hostel, policy } = await resolveTargetHostelPolicy({
    hostelId, overrides: policyOverrides, transaction, lock: true, models,
  });

  const activeAllotments = await models.RoomAllotment.findAll({
    where: { student_id: studentId, is_active: true },
    include: [{ model: models.HostelRoom, attributes: ['id', 'hostel_id', 'room_number', 'floor', 'room_type_id'], required: false }],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  if (activeAllotments.length > 0) {
    const existing = activeAllotments[0];
    if (existing.HostelRoom && Number(existing.HostelRoom.hostel_id) !== Number(hostelId)) {
      throw Object.assign(new Error('Student already has an active room in another hostel. Vacate it first.'), { status: 400 });
    }
    return {
      status: 'already_allotted',
      room_id: existing.room_id,
      room_number: existing.HostelRoom?.room_number || null,
      floor: existing.HostelRoom?.floor ?? null,
    };
  }

  const student = await models.User.findByPk(studentId, {
    attributes: ['userId', 'userName', 'roll_number', 'department_name', 'resident_type'],
    transaction,
  });
  const enrollment = await models.Enrollment.findOne({
    where: { student_id: studentId, hostel_id: hostelId, status: 'active' },
    attributes: ['id', 'session_id', 'department'],
    transaction,
  });

  const effectiveSessionId = normalizeId(sessionId ?? enrollment?.session_id);
  let effectiveRoomTypeId = normalizeId(roomTypeId);
  if (!effectiveRoomTypeId && effectiveSessionId) {
    const session = await models.Session.findByPk(effectiveSessionId, {
      attributes: ['id', 'default_room_type_id'],
      transaction,
    });
    effectiveRoomTypeId = normalizeId(session?.default_room_type_id);
  }

  const effectiveDepartment = normalizeDepartment(department ?? student?.department_name ?? enrollment?.department);
  const roomPool = await loadHostelRoomPool({ hostelId, transaction, lock: true, models });
  const options = {
    roomTypeId: effectiveRoomTypeId,
    preferredFloor: normalizeFloor(preferredFloor),
    strictFilter,
    excludeRoomIds: new Set((excludeRoomIds || []).map(Number)),
  };

  const resident = { student_id: studentId, session_id: effectiveSessionId, department: effectiveDepartment, resident_type: student?.resident_type || 'student' };
  // Staff take a staff room when one is free, and only then a student room they may use.
  const selection = (residentKind(resident) === 'staff'
    ? selectBestRoomForStudent(roomPool.filter(room => roomCategory(room) === 'staff'), resident, policy, options)
    : null) || selectBestRoomForStudent(roomPool, resident, policy, options);

  if (!selection) {
    const reason = buildUnassignedReason(roomPool, { department: effectiveDepartment, resident_type: student?.resident_type || 'student' }, policy, options);
    if (capacityMode === 'strict') {
      throw Object.assign(new Error(reason), { status: 400 });
    }
    return { status: 'unassigned', reason, hostel_name: hostel.name };
  }

  const chosenRoom = selection.room;
  const nextCount = chosenRoom.occupants.length + 1;

  if (models.RoomRequest) {
    await models.RoomRequest.update(
      { status: 'cancelled' },
      { where: { student_id: studentId, hostel_id: hostelId, status: 'pending' }, transaction }
    );
  }

  await models.RoomAllotment.create(
    {
      student_id: studentId,
      room_id: chosenRoom.id,
      allotment_date: new Date(),
      allocation_source: normalizeSource(allocationSource, 'auto_enroll'),
      allotted_by: normalizeId(actorId),
      is_active: true,
    },
    { transaction }
  );

  await chosenRoom.model.update(
    { occupancy_count: nextCount, is_occupied: nextCount > 0 },
    { transaction }
  );

  return {
    status: 'allotted',
    room_id: chosenRoom.id,
    room_number: chosenRoom.room_number,
    floor: chosenRoom.floor ?? null,
    room_type_id: chosenRoom.room_type_id,
    room_type_name: chosenRoom.room_type_name,
    rule_compliant: selection.ruleCompliant,
    fallback_used: !selection.ruleCompliant || !selection.roomTypeMatch || !selection.floorMatch,
    policy,
  };
}

/** Active enrolled students in a hostel with no active room. */
async function loadWaitingStudents({ hostelId, studentIds, sessionId, studentRoleIds, roomTypeId, models, transaction }) {
    const enrollmentWhere = { hostel_id: hostelId, status: 'active' };
    if (normalizeId(sessionId)) enrollmentWhere.session_id = normalizeId(sessionId);
    if (Array.isArray(studentIds) && studentIds.length > 0) {
      enrollmentWhere.student_id = { [Op.in]: [...new Set(studentIds.map(Number))] };
    }

    const enrollments = await models.Enrollment.findAll({
      where: enrollmentWhere,
      include: [
        {
          model: models.User,
          as: 'Student',
          required: true,
          where: {
            hostel_id: hostelId,
            status: true,
            resident_type: 'student',
            ...(studentRoleIds.length ? { roleId: { [Op.in]: studentRoleIds } } : {}),
          },
          attributes: ['userId', 'userName', 'roll_number', 'department_name'],
        },
        {
          model: models.Session,
          required: false,
          attributes: ['id', 'name', 'default_room_type_id'],
        },
      ],
      transaction,
    });

    const candidateIds = enrollments.map(e => e.student_id);
    const activeAllotments = candidateIds.length
      ? await models.RoomAllotment.findAll({
          where: { student_id: { [Op.in]: candidateIds }, is_active: true },
          attributes: ['student_id'],
          transaction,
        })
      : [];
    const allottedSet = new Set(activeAllotments.map(a => Number(a.student_id)));

    return enrollments
      .filter(e => !allottedSet.has(Number(e.student_id)))
      .map(e => ({
        student_id: e.student_id,
        userName: e.Student?.userName || '',
        roll_number: e.Student?.roll_number || e.roll_number || '',
        department: normalizeDepartment(e.Student?.department_name || e.department),
        session_id: e.session_id ?? null,
        batch: e.Session?.name || null,
        room_type_id: normalizeId(roomTypeId) ?? normalizeId(e.Session?.default_room_type_id),
      }));

}

/** Active staff residents in a hostel with no active room. Staff have no enrollment or batch. */
async function loadWaitingStaff({ hostelId, studentIds, studentRoleIds, roomTypeId, models, transaction }) {
  const where = {
    hostel_id: hostelId,
    status: true,
    resident_type: 'staff',
    ...(studentRoleIds.length ? { roleId: { [Op.in]: studentRoleIds } } : {}),
  };
  if (Array.isArray(studentIds) && studentIds.length > 0) where.userId = { [Op.in]: [...new Set(studentIds.map(Number))] };
  const staff = await models.User.findAll({
    where, attributes: ['userId', 'userName', 'roll_number', 'department_name'], transaction,
  });
  const ids = staff.map(u => u.userId);
  const allotted = ids.length
    ? await models.RoomAllotment.findAll({ where: { student_id: { [Op.in]: ids }, is_active: true }, attributes: ['student_id'], transaction })
    : [];
  const allottedSet = new Set(allotted.map(a => Number(a.student_id)));
  return staff
    .filter(u => !allottedSet.has(Number(u.userId)))
    .map(u => ({
      student_id: u.userId,
      userName: u.userName || '',
      roll_number: u.roll_number || '',
      department: normalizeDepartment(u.department_name),
      session_id: null,
      batch: null,
      resident_type: 'staff',
      room_type_id: normalizeId(roomTypeId),
    }));
}

/**
 * Previews or commits bulk automatic room allocation for unassigned active students in a hostel.
 */
export async function bulkAutoAllocateRooms({
  hostelId,
  studentIds = null,
  sessionId = null,
  policyOverrides = {},
  roomTypeId = null,
  preferredFloor = null,
  strictFilter = false,
  startRoomId = null,
  endRoomId = null,
  residentType = 'student',
  allocationSource = 'bulk_auto',
  actorId = null,
  dryRun = false,
  transaction = null,
  models = defaultModels,
}) {
  const execute = async tx => {
    const { hostel, policy } = await resolveTargetHostelPolicy({
      hostelId, overrides: policyOverrides, transaction: tx, lock: !dryRun, models,
    });

    const studentRoleIds = await getStudentRoleIds(models, tx);
    const waitingStudents = residentType === 'staff'
      ? await loadWaitingStaff({ hostelId, studentIds, studentRoleIds, roomTypeId, models, transaction: tx })
      : await loadWaitingStudents({ hostelId, studentIds, sessionId, studentRoleIds, roomTypeId, models, transaction: tx });

    const roomPool = await loadHostelRoomPool({ hostelId, transaction: tx, lock: !dryRun, models });
    const roomRange = resolveRoomRange(roomPool, { startRoomId, endRoomId, residentType });
    const planner = residentType === 'staff'
      ? args => planStaffAllocations({ ...args, staff: args.students })
      : planAutoAllocations;
    const plan = planner({
      students: waitingStudents,
      rooms: roomPool,
      policy,
      options: {
        roomTypeId: normalizeId(roomTypeId),
        preferredFloor: normalizeFloor(preferredFloor),
        strictFilter,
        roomRange,
      },
    });

    if (dryRun) {
      return {
        hostel: { id: hostel.id, name: hostel.name },
        ...plan,
      };
    }

    if (plan.assignments.length > 0) {
      const assignedIds = plan.assignments.map(a => a.student_id);
      if (models.RoomRequest) {
        await models.RoomRequest.update(
          { status: 'cancelled' },
          { where: { student_id: { [Op.in]: assignedIds }, hostel_id: hostelId, status: 'pending' }, transaction: tx }
        );
      }

      const now = new Date();
      const roomById = new Map(roomPool.map(r => [Number(r.id), r]));
      const addedByRoom = new Map();

      for (const item of plan.assignments) {
        await models.RoomAllotment.create(
          {
            student_id: item.student_id,
            room_id: item.room_id,
            allotment_date: now,
            allocation_source: normalizeSource(allocationSource, 'bulk_auto'),
            allotted_by: normalizeId(actorId),
            is_active: true,
          },
          { transaction: tx }
        );
        addedByRoom.set(item.room_id, (addedByRoom.get(item.room_id) || 0) + 1);
      }

      for (const [rId, added] of addedByRoom.entries()) {
        const room = roomById.get(Number(rId));
        if (!room?.model) continue;
        // room.occupants was mutated by planAutoAllocations? No, planAutoAllocations clones rooms!
        const nextCount = room.occupants.length + added;
        await room.model.update({ occupancy_count: nextCount, is_occupied: nextCount > 0 }, { transaction: tx });
      }
    }

    return {
      hostel: { id: hostel.id, name: hostel.name },
      ...plan,
    };
  };

  if (transaction) return execute(transaction);
  return models.sequelize.transaction(execute);
}

/**
 * Atomically transfers an individual student to a specific target room or auto-selects a new room in the same hostel.
 */
export async function transferStudentRoom({
  studentId,
  hostelId,
  targetRoomId = null,
  autoAllocate = false,
  policyOverrides = {},
  roomTypeId = null,
  preferredFloor = null,
  strictFilter = false,
  actorId = null,
  transaction = null,
  models = defaultModels,
}) {
  const execute = async tx => {
    const parsedStudentId = normalizeId(studentId);
    const parsedHostelId = normalizeId(hostelId);
    if (!parsedStudentId || !parsedHostelId) {
      throw Object.assign(new Error('Valid student and hostel IDs are required.'), { status: 400 });
    }

    const student = await models.User.findOne({
      where: { userId: parsedStudentId, hostel_id: parsedHostelId, status: true, resident_type: { [Op.in]: ['student', 'staff'] } },
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });
    if (!student) {
      throw Object.assign(new Error('Active resident not found in this hostel.'), { status: 404 });
    }

    const activeAllotments = await models.RoomAllotment.findAll({
      where: { student_id: parsedStudentId, is_active: true },
      include: [{
        model: models.HostelRoom,
        required: true,
        where: { hostel_id: parsedHostelId },
        attributes: ['id', 'room_number', 'floor', 'occupancy_count'],
      }],
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });

    const previousRooms = activeAllotments.map(a => ({
      room_id: a.room_id,
      room_number: a.HostelRoom?.room_number || null,
      floor: a.HostelRoom?.floor ?? null,
    }));
    const previousRoomIds = previousRooms.map(r => Number(r.room_id));

    const parsedTargetRoomId = normalizeId(targetRoomId);
    if (parsedTargetRoomId && previousRoomIds.includes(parsedTargetRoomId)) {
      throw Object.assign(new Error('Student is already assigned to this room.'), { status: 400 });
    }
    if (!parsedTargetRoomId && !autoAllocate) {
      throw Object.assign(new Error('Select a target room or enable automatic room selection.'), { status: 400 });
    }

    // Release active allotments in this hostel
    if (activeAllotments.length > 0) {
      const allotmentIds = activeAllotments.map(a => a.id);
      const lockedOldRooms = await models.HostelRoom.findAll({
        where: { id: { [Op.in]: previousRoomIds }, hostel_id: parsedHostelId },
        order: [['id', 'ASC']],
        transaction: tx,
        lock: tx.LOCK.UPDATE,
      });

      await models.RoomAllotment.update(
        { is_active: false, vacation_date: new Date() },
        { where: { id: { [Op.in]: allotmentIds } }, transaction: tx }
      );

      for (const oldRoom of lockedOldRooms) {
        const remaining = await models.RoomAllotment.count({
          where: { room_id: oldRoom.id, is_active: true },
          transaction: tx,
        });
        await oldRoom.update({ occupancy_count: remaining, is_occupied: remaining > 0 }, { transaction: tx });
      }
    }

    if (models.RoomRequest) {
      await models.RoomRequest.update(
        { status: 'cancelled' },
        { where: { student_id: parsedStudentId, hostel_id: parsedHostelId, status: 'pending' }, transaction: tx }
      );
    }

    let newRoom;
    if (parsedTargetRoomId) {
      const room = await models.HostelRoom.findOne({
        where: { id: parsedTargetRoomId, hostel_id: parsedHostelId, is_active: true },
        include: [{ model: models.RoomType, attributes: ['id', 'name', 'capacity', 'is_active'], required: true }],
        transaction: tx,
        lock: tx.LOCK.UPDATE,
      });
      if (!room || room.RoomType?.is_active === false) {
        throw Object.assign(new Error('Target room is invalid or inactive.'), { status: 400 });
      }
      const capacity = Number(room.RoomType?.capacity) || 0;
      const occupants = await models.RoomAllotment.count({ where: { room_id: room.id, is_active: true }, transaction: tx });
      if (capacity <= 0 || Math.max(occupants, Number(room.occupancy_count) || 0) >= capacity) {
        throw Object.assign(new Error(`Room ${room.room_number} is already at full capacity.`), { status: 400 });
      }
      await assertRoomOccupancy({ room, residents: [student], models, transaction: tx });

      await models.RoomAllotment.create(
        {
          student_id: parsedStudentId,
          room_id: room.id,
          allotment_date: new Date(),
          allocation_source: 'room_transfer',
          allotted_by: normalizeId(actorId),
          is_active: true,
        },
        { transaction: tx }
      );
      const nextCount = occupants + 1;
      await room.update({ occupancy_count: nextCount, is_occupied: nextCount > 0 }, { transaction: tx });

      newRoom = {
        status: 'allotted',
        room_id: room.id,
        room_number: room.room_number,
        floor: room.floor ?? null,
        room_type_id: room.room_type_id,
        room_type_name: room.RoomType?.name || null,
      };
    } else {
      newRoom = await allocateStudentRoom({
        studentId: parsedStudentId,
        hostelId: parsedHostelId,
        policyOverrides,
        roomTypeId,
        preferredFloor,
        strictFilter,
        excludeRoomIds: previousRoomIds,
        allocationSource: 'room_transfer',
        actorId,
        capacityMode: 'strict',
        transaction: tx,
        models,
      });
    }

    return {
      student_id: parsedStudentId,
      userName: student.userName,
      roll_number: student.roll_number,
      previousRoom: previousRooms[0] || null,
      newRoom,
    };
  };

  if (transaction) return execute(transaction);
  return models.sequelize.transaction(execute);
}

/**
 * Transfers an individual student across hostels (releasing old room, updating batch/hostel,
 * and optionally auto-allocating a room in the destination hostel).
 */
export async function transferStudentHostel({
  studentId,
  fromHostelId = null,
  targetHostelId,
  targetSessionId = null,
  autoAllocateRoom = null,
  targetRoomId = null,
  policyOverrides = {},
  roomTypeId = null,
  preferredFloor = null,
  strictFilter = false,
  actorId = null,
  transaction = null,
  models = defaultModels,
}) {
  const execute = async tx => {
    const parsedStudentId = normalizeId(studentId);
    const parsedTargetHostelId = normalizeId(targetHostelId);
    if (!parsedStudentId || !parsedTargetHostelId) {
      throw Object.assign(new Error('Valid student and destination hostel are required.'), { status: 400 });
    }

    const student = await models.User.findOne({
      where: { userId: parsedStudentId, status: true, resident_type: 'student' },
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });
    if (!student) {
      throw Object.assign(new Error('Active student not found.'), { status: 404 });
    }

    const currentHostelId = normalizeId(fromHostelId ?? student.hostel_id);
    if (fromHostelId && Number(student.hostel_id) !== Number(fromHostelId)) {
      throw Object.assign(new Error('Student does not belong to your hostel.'), { status: 403 });
    }
    if (currentHostelId === parsedTargetHostelId) {
      throw Object.assign(new Error('Destination hostel must be different from the current hostel.'), { status: 400 });
    }

    const lockIds = [currentHostelId, parsedTargetHostelId].filter(Boolean).sort((a, b) => a - b);
    const hostels = await models.Hostel.findAll({
      where: { id: { [Op.in]: lockIds } },
      order: [['id', 'ASC']],
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });
    const fromHostel = hostels.find(h => Number(h.id) === currentHostelId);
    const targetHostel = hostels.find(h => Number(h.id) === parsedTargetHostelId && h.is_active);
    if (!targetHostel) {
      throw Object.assign(new Error('Destination hostel is invalid or inactive.'), { status: 400 });
    }

    const enrollment = await models.Enrollment.findOne({
      where: { student_id: parsedStudentId, status: 'active' },
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });
    if (!enrollment) {
      throw Object.assign(new Error('Active enrollment not found for this student.'), { status: 404 });
    }

    // Resolve destination batch if provided or matching student's year/gender/college in target hostel
    let nextSessionId = enrollment.session_id;
    const parsedTargetSessionId = normalizeId(targetSessionId);
    if (parsedTargetSessionId) {
      const targetBatch = await models.Session.findOne({
        where: { id: parsedTargetSessionId, hostel_id: parsedTargetHostelId, is_active: true },
        transaction: tx,
      });
      if (!targetBatch) {
        throw Object.assign(new Error('Selected batch does not belong to the destination hostel.'), { status: 400 });
      }
      if (targetBatch.gender && student.gender && targetBatch.gender.toLowerCase() !== student.gender.toLowerCase()) {
        throw Object.assign(new Error(`Batch ${targetBatch.name} is configured for ${targetBatch.gender} students.`), { status: 400 });
      }
      nextSessionId = targetBatch.id;
    } else if (enrollment.erp_batch_year && student.gender) {
      const matchingTargetBatch = await models.Session.findOne({
        where: {
          hostel_id: parsedTargetHostelId,
          erp_batch_year: enrollment.erp_batch_year,
          gender: student.gender.toLowerCase(),
          is_active: true,
        },
        transaction: tx,
      });
      if (matchingTargetBatch) nextSessionId = matchingTargetBatch.id;
    }

    // Release active room(s) in current hostel (or any hostel)
    const activeAllotments = await models.RoomAllotment.findAll({
      where: { student_id: parsedStudentId, is_active: true },
      include: [{ model: models.HostelRoom, attributes: ['id', 'hostel_id', 'room_number'], required: false }],
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });

    let previousRoom = null;
    if (activeAllotments.length > 0) {
      previousRoom = activeAllotments[0].HostelRoom?.room_number || null;
      const roomIds = [...new Set(activeAllotments.map(a => a.room_id))];
      const lockedRooms = await models.HostelRoom.findAll({
        where: { id: { [Op.in]: roomIds } },
        order: [['id', 'ASC']],
        transaction: tx,
        lock: tx.LOCK.UPDATE,
      });

      await models.RoomAllotment.update(
        { is_active: false, vacation_date: new Date() },
        { where: { id: { [Op.in]: activeAllotments.map(a => a.id) } }, transaction: tx }
      );

      for (const r of lockedRooms) {
        const remaining = await models.RoomAllotment.count({ where: { room_id: r.id, is_active: true }, transaction: tx });
        await r.update({ occupancy_count: remaining, is_occupied: remaining > 0 }, { transaction: tx });
      }
    }

    if (models.RoomRequest && currentHostelId) {
      await models.RoomRequest.update(
        { status: 'cancelled' },
        { where: { student_id: parsedStudentId, hostel_id: currentHostelId, status: 'pending' }, transaction: tx }
      );
    }

    await student.update({ hostel_id: parsedTargetHostelId }, { transaction: tx });
    await enrollment.update({ hostel_id: parsedTargetHostelId, session_id: nextSessionId }, { transaction: tx });

    const shouldAutoAllocate = autoAllocateRoom === null
      ? Boolean(targetHostel.auto_allocate_on_transfer)
      : Boolean(autoAllocateRoom);

    let newRoom = null;
    const parsedTargetRoomId = normalizeId(targetRoomId);
    if (parsedTargetRoomId) {
      const room = await models.HostelRoom.findOne({
        where: { id: parsedTargetRoomId, hostel_id: parsedTargetHostelId, is_active: true },
        include: [{ model: models.RoomType, attributes: ['id', 'name', 'capacity', 'is_active'], required: true }],
        transaction: tx,
        lock: tx.LOCK.UPDATE,
      });
      if (!room || room.RoomType?.is_active === false) {
        throw Object.assign(new Error('Target room is invalid or inactive.'), { status: 400 });
      }
      const capacity = Number(room.RoomType?.capacity) || 0;
      const occupants = await models.RoomAllotment.count({ where: { room_id: room.id, is_active: true }, transaction: tx });
      if (capacity <= 0 || Math.max(occupants, Number(room.occupancy_count) || 0) >= capacity) {
        throw Object.assign(new Error(`Room ${room.room_number} is already at full capacity.`), { status: 400 });
      }
      await assertRoomOccupancy({ room, residents: [student], models, transaction: tx });
      await models.RoomAllotment.create(
        {
          student_id: parsedStudentId,
          room_id: room.id,
          allotment_date: new Date(),
          allocation_source: 'hostel_transfer',
          allotted_by: normalizeId(actorId),
          is_active: true,
        },
        { transaction: tx }
      );
      const nextCount = occupants + 1;
      await room.update({ occupancy_count: nextCount, is_occupied: nextCount > 0 }, { transaction: tx });
      newRoom = {
        status: 'allotted',
        room_id: room.id,
        room_number: room.room_number,
        floor: room.floor ?? null,
        room_type_name: room.RoomType?.name || null,
      };
    } else if (shouldAutoAllocate) {
      newRoom = await allocateStudentRoom({
        studentId: parsedStudentId,
        hostelId: parsedTargetHostelId,
        sessionId: nextSessionId,
        department: student.department_name || enrollment.department,
        policyOverrides,
        roomTypeId,
        preferredFloor,
        strictFilter,
        allocationSource: 'hostel_transfer',
        actorId,
        capacityMode: 'best_effort',
        transaction: tx,
        models,
      });
    }

    return {
      student_id: parsedStudentId,
      userName: student.userName,
      roll_number: student.roll_number,
      fromHostelId: currentHostelId,
      fromHostelName: fromHostel?.name || null,
      targetHostelId: parsedTargetHostelId,
      targetHostelName: targetHostel.name,
      previousRoom,
      newRoom,
    };
  };

  if (transaction) return execute(transaction);
  return models.sequelize.transaction(execute);
}
