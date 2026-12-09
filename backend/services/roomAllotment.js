import { Op } from 'sequelize';
import { ROOM_CATEGORIES, residentKind, roomOccupancyBlock } from '../../shared/roomAllocationRules.js';

const normalizePositiveId = (value, label) => {
  if (typeof value === 'boolean') throw Object.assign(new Error(`${label} is invalid.`), { status: 400 });
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw Object.assign(new Error(`${label} is invalid.`), { status: 400 });
  }
  return id;
};

export async function getStudentRoleIds(models, transaction = null) {
  const roleRows = await models.Role.findAll({
    where: {
      [Op.or]: [
        { roleName: { [Op.like]: 'student' } },
        { roleName: { [Op.like]: 'lapc' } }
      ]
    },
    attributes: ['roleId'],
    transaction: transaction || undefined
  });
  return roleRows.map(role => Number(role.roleId)).filter(Number.isFinite);
}

/**
 * Loads the resident types of a room's current occupants.
 */
export async function loadRoomOccupantTypes({ roomId, models, transaction = null }) {
  const allotments = await models.RoomAllotment.findAll({
    where: { room_id: roomId, is_active: true },
    attributes: ['id', 'student_id'],
    ...(models.User ? { include: [{ model: models.User, as: 'AllotmentStudent', attributes: ['userId', 'userName', 'resident_type'], required: false }] } : {}),
    transaction: transaction || undefined,
  });
  return allotments.map(allotment => ({
    student_id: allotment.student_id,
    userName: allotment.AllotmentStudent?.userName || null,
    resident_type: allotment.AllotmentStudent?.resident_type || 'student',
  }));
}

/**
 * Validates a requested room category. Returns undefined when none was sent.
 * A room with students in it cannot become a staff room.
 */
export async function resolveRoomCategory({ value, room = null, models, transaction = null }) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!ROOM_CATEGORIES.includes(value)) {
    throw Object.assign(new Error('Room category must be student or staff.'), { status: 400 });
  }
  if (room?.id && value === 'staff' && room.room_category !== 'staff') {
    const occupants = await loadRoomOccupantTypes({ roomId: room.id, models, transaction });
    const students = occupants.filter(occupant => residentKind(occupant) === 'student');
    if (students.length) {
      const names = students.map(student => student.userName).filter(Boolean).join(', ');
      throw Object.assign(new Error(
        `Room ${room.room_number} has ${students.length} student(s) in it${names ? ` (${names})` : ''}. Move them before making it a staff room.`
      ), { status: 400 });
    }
  }
  return value;
}

/**
 * Throws a 400 error when any of `residents` may not be placed in `room`: the room is unavailable,
 * a student would enter a staff room, or staff and students would share the room.
 * Residents are checked in order, so a group being placed together is checked against itself too.
 */
export async function assertRoomOccupancy({ room, residents, models, transaction = null, occupants = null }) {
  const current = occupants ?? await loadRoomOccupantTypes({ roomId: room.id, models, transaction });
  const placed = [...current];
  for (const resident of residents) {
    const reason = roomOccupancyBlock(room, resident, placed);
    if (reason) {
      const name = resident?.userName ? `${resident.userName}: ` : '';
      throw Object.assign(new Error(`${name}${reason}`), { status: 400 });
    }
    placed.push({ resident_type: resident?.resident_type || 'student' });
  }
}

/**
 * Assigns one or more active students in the room's hostel to an active room within capacity.
 */
export async function assignStudentsToRoom({ roomId, studentIds, hostelId, actorId, models }) {
  const normalizedRoomId = normalizePositiveId(roomId, 'Room');
  const rawList = Array.isArray(studentIds) ? studentIds : [studentIds];
  if (!rawList.length) {
    throw Object.assign(new Error('Select at least one student to assign.'), { status: 400 });
  }
  const uniqueStudentIds = [...new Set(rawList.map(id => normalizePositiveId(id, 'Student')))].sort((a, b) => a - b);
  if (uniqueStudentIds.length > 50) {
    throw Object.assign(new Error('Assign at most 50 students at once.'), { status: 400 });
  }

  return models.sequelize.transaction(async transaction => {
    const room = await models.HostelRoom.findOne({
      where: { id: normalizedRoomId, is_active: true, ...(hostelId != null && { hostel_id: hostelId }) },
      include: [{
        model: models.RoomType, attributes: ['id', 'name', 'capacity'],
        ...(hostelId != null && { where: { is_active: true }, required: true }),
      }],
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!room) {
      throw Object.assign(new Error('Active room not found.'), { status: 404 });
    }

    const capacity = Number(room.RoomType?.capacity);
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw Object.assign(new Error('Room type capacity must be greater than zero.'), { status: 400 });
    }

    const currentAllotments = await models.RoomAllotment.findAll({
      where: { room_id: room.id, is_active: true },
      attributes: ['id', 'student_id'],
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    const currentOccupants = Math.max(currentAllotments.length, Number(room.occupancy_count) || 0);
    const availableSlots = capacity - currentOccupants;
    if (availableSlots <= 0) {
      throw Object.assign(new Error('This room is already at full capacity.'), { status: 400 });
    }
    if (uniqueStudentIds.length > availableSlots) {
      throw Object.assign(
        new Error(`Only ${availableSlots} bed${availableSlots === 1 ? '' : 's'} available in room ${room.room_number}.`),
        { status: 400 }
      );
    }

    const studentRoleIds = await getStudentRoleIds(models, transaction);
    if (!studentRoleIds.length) {
      throw Object.assign(new Error('Student roles are not configured.'), { status: 400 });
    }

    const students = await models.User.findAll({
      where: {
        userId: { [Op.in]: uniqueStudentIds },
        status: true,
        roleId: { [Op.in]: studentRoleIds }
      },
      order: [['userId', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (students.length !== uniqueStudentIds.length) {
      throw Object.assign(new Error('One or more selected students were not found or are inactive.'), { status: 404 });
    }

    for (const student of students) {
      if (Number(student.hostel_id) !== Number(room.hostel_id)) {
        throw Object.assign(
          new Error(`${student.userName} does not belong to this room's hostel.`),
          { status: 400 }
        );
      }
    }

    await assertRoomOccupancy({ room, residents: students, models, transaction });

    const existingAllotments = await models.RoomAllotment.findAll({
      where: { student_id: { [Op.in]: uniqueStudentIds }, is_active: true },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (existingAllotments.length > 0) {
      const assignedIds = new Set(existingAllotments.map(item => Number(item.student_id)));
      const conflictStudent = students.find(student => assignedIds.has(Number(student.userId)));
      throw Object.assign(
        new Error(`${conflictStudent?.userName || 'Selected student'} already has an active room allotment.`),
        { status: 400 }
      );
    }

    const allotmentDate = new Date();
    for (const studentId of uniqueStudentIds) {
      await models.RoomAllotment.create(
        {
          student_id: studentId, room_id: room.id, allotment_date: allotmentDate, is_active: true,
          ...(actorId !== undefined && { allocation_source: 'manual', allotted_by: actorId }),
        },
        { transaction }
      );
    }

    if (models.RoomRequest) {
      await models.RoomRequest.update(
        { status: 'cancelled' },
        { where: {
          student_id: { [Op.in]: uniqueStudentIds }, status: 'pending',
          ...(hostelId != null && { hostel_id: hostelId }),
        }, transaction }
      );
    }

    const nextCount = currentOccupants + uniqueStudentIds.length;
    await room.update({ occupancy_count: nextCount, is_occupied: nextCount > 0 }, { transaction });

    return {
      room_id: room.id,
      room_number: room.room_number,
      assigned_count: uniqueStudentIds.length,
      occupancy_count: nextCount,
      capacity
    };
  });
}

/**
 * Ends an active student allotment in the specified room and recomputes room occupancy.
 */
export async function unassignStudentFromRoom({ roomId, studentId, models }) {
  const normalizedRoomId = normalizePositiveId(roomId, 'Room');
  const normalizedStudentId = normalizePositiveId(studentId, 'Student');

  return models.sequelize.transaction(async transaction => {
    const room = await models.HostelRoom.findOne({
      where: { id: normalizedRoomId, is_active: true },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!room) {
      throw Object.assign(new Error('Active room not found.'), { status: 404 });
    }

    const allotment = await models.RoomAllotment.findOne({
      where: { room_id: room.id, student_id: normalizedStudentId, is_active: true },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!allotment) {
      throw Object.assign(new Error('Active room allotment not found for this student in this room.'), { status: 404 });
    }

    await allotment.update({ is_active: false, vacation_date: new Date() }, { transaction });

    const remaining = await models.RoomAllotment.count({
      where: { room_id: room.id, is_active: true },
      transaction
    });
    await room.update({ occupancy_count: remaining, is_occupied: remaining > 0 }, { transaction });

    return {
      room_id: room.id,
      student_id: normalizedStudentId,
      occupancy_count: remaining
    };
  });
}

/**
 * Sets the category of many rooms. Rooms that cannot change (students living in a room
 * that would become a staff room) are skipped and reported; the rest are changed.
 * `hostelId` scopes the rooms for a warden; null lets an admin change any hostel's rooms.
 */
export async function setRoomCategories({ roomIds, value, hostelId = null, models, transaction = null }) {
  const ids = [...new Set((Array.isArray(roomIds) ? roomIds : []).map(Number).filter(id => Number.isInteger(id) && id > 0))];
  if (!ids.length) throw Object.assign(new Error('Select at least one room.'), { status: 400 });
  if (ids.length > 500) throw Object.assign(new Error('Change at most 500 rooms at a time.'), { status: 400 });
  if (!ROOM_CATEGORIES.includes(value)) throw Object.assign(new Error('Room category must be student or staff.'), { status: 400 });

  const rooms = await models.HostelRoom.findAll({
    where: { id: ids, is_active: true, ...(hostelId ? { hostel_id: hostelId } : {}) },
    transaction,
    ...(transaction?.LOCK ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  const found = new Set(rooms.map(room => Number(room.id)));
  const changed = [];
  const unchanged = [];
  const skipped = ids.filter(id => !found.has(id)).map(id => ({ id, room_number: null, reason: 'Room not found.' }));
  for (const room of rooms) {
    if ((room.room_category || 'student') === value) { unchanged.push(room.room_number); continue; }
    try {
      await resolveRoomCategory({ value, room, models, transaction });
      await room.update({ room_category: value }, { transaction });
      changed.push(room.room_number);
    } catch (error) {
      if (!error.status) throw error;
      skipped.push({ id: room.id, room_number: room.room_number, reason: error.message });
    }
  }
  return { value, changed, unchanged, skipped };
}
