import { Op } from 'sequelize';
import * as defaultModels from '../models/index.js';
import { normalizeAllocationPolicy, normalizeDepartment, residentKind, roomCategory } from '../../shared/roomAllocationRules.js';
import { loadHostelRoomPool, planAutoAllocations, selectBestRoomForStudent } from './autoRoomAllocation.js';

const OCCUPANT_HANDLING = ['move', 'keep'];
const MAX_REASON_LENGTH = 255;

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

function normalizeRoomId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError('Select a valid room.');
  return id;
}

function normalizeReason(value) {
  const reason = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!reason) throw httpError('Give a reason, for example "Ceiling leak".');
  if (reason.length > MAX_REASON_LENGTH) throw httpError(`Keep the reason under ${MAX_REASON_LENGTH} characters.`);
  return reason;
}

function normalizeExpectedDate(value, today = new Date()) {
  if (value == null || value === '') return null;
  const text = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
    throw httpError('Expected return date is not a valid date.');
  }
  const todayText = today.toISOString().slice(0, 10);
  if (text < todayText) throw httpError('Expected return date cannot be in the past.');
  return text;
}

async function lockRoom({ roomId, hostelId, models, transaction }) {
  const room = await models.HostelRoom.findOne({
    where: { id: roomId, is_active: true, ...(hostelId ? { hostel_id: hostelId } : {}) },
    include: [{ model: models.RoomType, attributes: ['id', 'name', 'capacity'], required: false }],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!room) throw httpError('Room not found in this hostel.', 404);
  return room;
}

async function loadOccupants({ room, models, transaction }) {
  const allotments = await models.RoomAllotment.findAll({
    where: { room_id: room.id, is_active: true },
    include: [{
      model: models.User,
      as: 'AllotmentStudent',
      attributes: ['userId', 'userName', 'roll_number', 'department_name', 'resident_type'],
      required: false,
    }],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const studentIds = allotments.map(a => Number(a.student_id));
  const enrollments = studentIds.length
    ? await models.Enrollment.findAll({
        where: { student_id: { [Op.in]: studentIds }, hostel_id: room.hostel_id, status: 'active' },
        attributes: ['student_id', 'session_id', 'department'],
        transaction,
      })
    : [];
  const enrollmentByStudent = new Map(enrollments.map(e => [Number(e.student_id), e]));
  return allotments.map(allotment => {
    const user = allotment.AllotmentStudent;
    const enrollment = enrollmentByStudent.get(Number(allotment.student_id));
    return {
      allotment_id: allotment.id,
      student_id: Number(allotment.student_id),
      userName: user?.userName || '',
      roll_number: user?.roll_number || '',
      resident_type: residentKind(user),
      department: normalizeDepartment(user?.department_name || enrollment?.department),
      session_id: enrollment?.session_id ?? null,
    };
  });
}

/** Marks plan assignments as occupying their rooms so the next plan sees those beds as taken. */
function occupyPool(pool, assignments, residentsById) {
  const byId = new Map(pool.map(room => [Number(room.id), room]));
  for (const item of assignments) {
    const room = byId.get(Number(item.room_id));
    const resident = residentsById.get(Number(item.student_id));
    room?.occupants.push({
      student_id: item.student_id,
      department: resident?.department ?? null,
      session_id: resident?.session_id ?? null,
      resident_type: resident?.resident_type || 'student',
    });
  }
}

function planTogether(occupants, rooms, policy) {
  if (occupants.length < 2) return null;
  const type = residentKind(occupants[0]);
  if (occupants.some(person => residentKind(person) !== type)) return null;

  const complete = [];
  for (const room of rooms) {
    if (Number(room.capacity) - room.occupants.length < occupants.length) continue;
    const plan = planAutoAllocations({ students: occupants, rooms: [room], policy });
    if (!plan.unassigned.length) complete.push({ room, plan });
  }
  if (!complete.length) return null;

  const staffChoices = type === 'staff' ? complete.filter(({ room }) => roomCategory(room) === 'staff') : [];
  const choices = staffChoices.length ? staffChoices : complete;
  const fewestFallbacks = Math.min(...choices.map(({ plan }) => plan.summary.fallbackCount));
  const preferred = choices.filter(({ plan }) => plan.summary.fallbackCount === fewestFallbacks);
  const selection = selectBestRoomForStudent(preferred.map(({ room }) => room), occupants[0], policy);
  return preferred.find(({ room }) => room.id === selection?.room.id)?.plan.assignments ?? null;
}

/**
 * Plans new rooms for the people leaving an unavailable room.
 * Try one eligible room for the group, then use the standard allocation rules to split it.
 */
export function planRelocation({ occupants, rooms, policy }) {
  const pool = rooms.map(room => ({ ...room, occupants: [...(room.occupants || [])] }));
  const together = planTogether(occupants, pool, policy);
  if (together) {
    const residentType = residentKind(occupants[0]);
    return { assignments: together.map(item => ({ ...item, resident_type: residentType })), unassigned: [] };
  }
  const residentsById = new Map(occupants.map(o => [o.student_id, o]));
  const staff = occupants.filter(o => o.resident_type === 'staff');
  const students = occupants.filter(o => o.resident_type !== 'staff');

  const assignments = [];
  let unassigned = [];
  if (staff.length) {
    const staffRooms = pool.filter(room => roomCategory(room) === 'staff');
    const first = planAutoAllocations({ students: staff, rooms: staffRooms, policy });
    occupyPool(pool, first.assignments, residentsById);
    assignments.push(...first.assignments);
    const leftoverIds = new Set(first.unassigned.map(u => u.student_id));
    const second = planAutoAllocations({ students: staff.filter(s => leftoverIds.has(s.student_id)), rooms: pool, policy });
    occupyPool(pool, second.assignments, residentsById);
    assignments.push(...second.assignments);
    unassigned.push(...second.unassigned);
  }
  if (students.length) {
    const result = planAutoAllocations({ students, rooms: pool, policy });
    assignments.push(...result.assignments);
    unassigned.push(...result.unassigned);
  }
  unassigned = unassigned.map(item => ({ ...item, resident_type: residentsById.get(item.student_id)?.resident_type || 'student' }));
  return {
    assignments: assignments.map(item => ({ ...item, resident_type: residentsById.get(item.student_id)?.resident_type || 'student' })),
    unassigned,
  };
}

function roomSummary(room) {
  return {
    id: room.id,
    hostel_id: room.hostel_id,
    room_number: room.room_number,
    floor: room.floor ?? null,
    room_category: room.room_category || 'student',
    availability: room.availability || 'available',
    unavailable_reason: room.unavailable_reason || null,
    unavailable_since: room.unavailable_since || null,
    expected_available_on: room.expected_available_on || null,
  };
}

/**
 * Takes a room out of service. Occupied rooms need a choice:
 * - 'move': occupants are re-allotted elsewhere in the hostel (fails if anyone would be left without a bed);
 * - 'keep': occupants stay, but nobody new can be placed in the room.
 * With dryRun the full change runs in the caller's transaction so the preview is exact;
 * the caller must roll that transaction back.
 */
export async function markRoomUnavailable({
  roomId,
  hostelId = null,
  reason,
  expectedAvailableOn = null,
  occupantHandling = null,
  dryRun = false,
  actorId = null,
  transaction,
  models = defaultModels,
  today = new Date(),
}) {
  if (!transaction) throw new Error('markRoomUnavailable needs a transaction.');
  const parsedRoomId = normalizeRoomId(roomId);
  const cleanReason = dryRun && (reason == null || reason === '') ? null : normalizeReason(reason);
  const expectedDate = normalizeExpectedDate(expectedAvailableOn, today);

  const room = await lockRoom({ roomId: parsedRoomId, hostelId, models, transaction });
  if (room.availability === 'unavailable') throw httpError(`Room ${room.room_number} is already unavailable.`);

  const occupants = await loadOccupants({ room, models, transaction });
  const handling = occupants.length ? occupantHandling : 'none';
  if (occupants.length && !OCCUPANT_HANDLING.includes(handling)) {
    if (dryRun) {
      // First look: report who is in the room so the user can choose.
      return { dryRun: true, room: roomSummary(room), occupants, handling: null, moves: [], unplaced: [] };
    }
    throw httpError(`Room ${room.room_number} has ${occupants.length} occupant(s). Choose to move them now or keep them.`);
  }

  const now = new Date();
  await room.update({
    availability: 'unavailable',
    unavailable_reason: cleanReason,
    unavailable_since: now,
    unavailable_by: actorId,
    expected_available_on: expectedDate,
  }, { transaction });

  if (models.RoomRequest) {
    await models.RoomRequest.update(
      { status: 'cancelled' },
      { where: { room_id: room.id, status: 'pending' }, transaction }
    );
  }

  let moves = [];
  let unplaced = [];
  if (handling === 'move') {
    const hostel = await models.Hostel.findByPk(room.hostel_id, { transaction });
    const policy = normalizeAllocationPolicy({}, hostel);
    const pool = (await loadHostelRoomPool({ hostelId: room.hostel_id, transaction, lock: true, models }))
      .filter(candidate => Number(candidate.id) !== Number(room.id));
    const plan = planRelocation({ occupants, rooms: pool, policy });
    unplaced = plan.unassigned;
    if (unplaced.length && !dryRun) {
      throw httpError(`${unplaced.length} of ${occupants.length} occupant(s) have no free bed to move to. Keep them in the room, or free beds first.`);
    }

    await models.RoomAllotment.update(
      { is_active: false, vacation_date: now },
      { where: { id: { [Op.in]: occupants.map(o => o.allotment_id) } }, transaction }
    );
    await room.update({ occupancy_count: 0, is_occupied: false }, { transaction });

    const poolById = new Map(pool.map(candidate => [Number(candidate.id), candidate]));
    const added = new Map();
    for (const item of plan.assignments) {
      await models.RoomAllotment.create({
        student_id: item.student_id,
        room_id: item.room_id,
        allotment_date: now,
        allocation_source: 'room_unavailable',
        allotted_by: actorId,
        is_active: true,
      }, { transaction });
      added.set(item.room_id, (added.get(item.room_id) || 0) + 1);
    }
    for (const [targetId, count] of added) {
      const target = poolById.get(Number(targetId));
      const next = (target?.occupants.length || 0) + count;
      await target?.model?.update({ occupancy_count: next, is_occupied: next > 0 }, { transaction });
    }
    moves = plan.assignments.map(item => ({
      student_id: item.student_id,
      userName: item.userName,
      roll_number: item.roll_number,
      resident_type: item.resident_type,
      room_id: item.room_id,
      room_number: item.room_number,
      floor: item.floor ?? null,
      fallback_used: Boolean(item.fallback_used),
    }));
  }

  if (models.RoomAvailabilityLog) {
    await models.RoomAvailabilityLog.create({
      room_id: room.id,
      hostel_id: room.hostel_id,
      availability: 'unavailable',
      reason: cleanReason,
      expected_available_on: expectedDate,
      occupant_handling: handling === 'move' ? 'moved' : handling === 'keep' ? 'kept' : 'none',
      changed_by: actorId,
    }, { transaction });
  }

  return { dryRun: Boolean(dryRun), room: roomSummary(room), occupants, handling, moves, unplaced };
}

/** Puts an unavailable room back into service. */
export async function markRoomAvailable({ roomId, hostelId = null, actorId = null, transaction, models = defaultModels }) {
  if (!transaction) throw new Error('markRoomAvailable needs a transaction.');
  const room = await lockRoom({ roomId: normalizeRoomId(roomId), hostelId, models, transaction });
  if (room.availability !== 'unavailable') throw httpError(`Room ${room.room_number} is already available.`);
  await room.update({
    availability: 'available',
    unavailable_reason: null,
    unavailable_since: null,
    unavailable_by: null,
    expected_available_on: null,
  }, { transaction });
  if (models.RoomAvailabilityLog) {
    await models.RoomAvailabilityLog.create({
      room_id: room.id,
      hostel_id: room.hostel_id,
      availability: 'available',
      occupant_handling: 'none',
      changed_by: actorId,
    }, { transaction });
  }
  return { room: roomSummary(room) };
}
