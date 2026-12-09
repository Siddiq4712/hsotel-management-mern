import { Op } from 'sequelize';
import {
  Session,
  Hostel,
  Enrollment,
  User,
  RoomAllotment,
  HostelRoom,
  RoomRequest
} from '../models/index.js';
import { lockBatchConfiguration } from './batchAllocation.js';
import { bulkAutoAllocateRooms, loadHostelRoomPool, planAutoAllocations } from './autoRoomAllocation.js';
import { normalizeAllocationPolicy, normalizeDepartment } from '../../shared/roomAllocationRules.js';

/**
 * Releases active room allotments for the given students in the specified hostel,
 * and updates HostelRoom occupancy counts and flags.
 */
export async function releaseStudentRooms({ studentIds, hostelId, transaction }) {
  if (!studentIds.length) return 0;

  const activeAllotments = await RoomAllotment.findAll({
    where: { student_id: { [Op.in]: studentIds }, is_active: true },
    include: [{
      model: HostelRoom,
      required: true,
      where: { hostel_id: hostelId },
      attributes: ['id', 'occupancy_count']
    }],
    transaction
  });

  if (activeAllotments.length > 0) {
    const allotmentIds = activeAllotments.map(a => a.id);
    const roomReleaseCounts = new Map();
    for (const allotment of activeAllotments) {
      roomReleaseCounts.set(allotment.room_id, (roomReleaseCounts.get(allotment.room_id) || 0) + 1);
    }

    const roomIds = [...roomReleaseCounts.keys()];
    const lockedRooms = await HostelRoom.findAll({
      where: { id: { [Op.in]: roomIds }, hostel_id: hostelId },
      order: [['id', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    await RoomAllotment.update(
      { is_active: false, vacation_date: new Date() },
      { where: { id: { [Op.in]: allotmentIds } }, transaction }
    );

    for (const room of lockedRooms) {
      const released = roomReleaseCounts.get(room.id) || 0;
      const nextCount = Math.max(0, Number(room.occupancy_count || 0) - released);
      await room.update(
        { occupancy_count: nextCount, is_occupied: nextCount > 0 },
        { transaction }
      );
    }
  }

  return activeAllotments.length;
}

async function cancelPendingRoomRequests({ studentIds, hostelId, transaction }) {
  const [cancelledRequests] = await RoomRequest.update(
    { status: 'cancelled' },
    {
      where: {
        student_id: { [Op.in]: studentIds },
        hostel_id: hostelId,
        status: 'pending'
      },
      transaction
    }
  );

  return cancelledRequests;
}

/**
 * Returns a preview of active students, room allotments, and dues for a batch in a hostel.
 */
export async function getBatchTransferPreview({ batchId, hostelId, transaction }) {
  const batch = await Session.findOne({
    where: { id: batchId, hostel_id: hostelId, is_active: true },
    transaction
  });
  if (!batch) throw new Error('Active batch not found in your hostel.');

  const enrollments = await Enrollment.findAll({
    where: { session_id: batch.id, hostel_id: hostelId, status: 'active' },
    include: [{
      model: User,
      as: 'Student',
      required: true,
      where: { hostel_id: hostelId, status: true, resident_type: 'student' },
      attributes: ['userId', 'userName', 'roll_number', 'userMail', 'gender', 'department_name']
    }],
    order: [[{ model: User, as: 'Student' }, 'roll_number', 'ASC']],
    transaction
  });

  const studentIds = enrollments.map(e => e.student_id);
  const activeAllotments = studentIds.length
    ? await RoomAllotment.findAll({
        where: { student_id: { [Op.in]: studentIds }, is_active: true },
        include: [{
          model: HostelRoom,
          required: true,
          where: { hostel_id: hostelId },
          attributes: ['id', 'room_number', 'floor']
        }],
        transaction
      })
    : [];

  const roomByStudent = new Map(activeAllotments.map(a => [a.student_id, a.HostelRoom]));

  const students = enrollments.map(enrollment => {
    const room = roomByStudent.get(enrollment.student_id);
    const dues = Number(enrollment.remaining_dues || 0);
    return {
      student_id: enrollment.student_id,
      userName: enrollment.Student?.userName || '',
      roll_number: enrollment.Student?.roll_number || enrollment.roll_number || '',
      email: enrollment.Student?.userMail || '',
      gender: enrollment.Student?.gender || batch.gender || '',
      department: normalizeDepartment(enrollment.Student?.department_name || enrollment.department),
      remaining_dues: dues,
      has_room: Boolean(room),
      room_number: room?.room_number || null,
      floor: room?.floor ?? null
    };
  });

  return {
    batch: {
      id: batch.id,
      name: batch.name,
      college: batch.college,
      gender: batch.gender,
      erp_batch_year: batch.erp_batch_year,
      hostel_id: batch.hostel_id
    },
    students,
    summary: {
      activeStudents: students.length,
      occupiedRooms: students.filter(s => s.has_room).length,
      studentsWithDues: students.filter(s => s.remaining_dues > 0).length,
      totalRemainingDues: students.reduce((sum, s) => sum + s.remaining_dues, 0)
    }
  };
}

/**
 * Vacates individual students or an entire batch from their rooms or from the hostel.
 */
export async function vacateStudents({
  hostelId,
  mode,
  studentIds = [],
  batchId = null,
  vacateScope = 'hostel',
  transaction
}) {
  if (!['individual', 'batch'].includes(mode)) {
    throw new Error('Invalid vacate mode. Expected individual or batch.');
  }
  if (!['hostel', 'room_only'].includes(vacateScope)) {
    throw new Error('Invalid vacate scope. Expected hostel or room_only.');
  }

  const whereEnrollment = { hostel_id: hostelId, status: 'active' };
  let selectedStudentIds;
  if (mode === 'batch') {
    const parsedBatchId = Number(batchId);
    if (!Number.isInteger(parsedBatchId) || parsedBatchId <= 0) {
      throw new Error('Select a valid batch to vacate.');
    }
    const batch = await Session.findOne({
      where: { id: parsedBatchId, hostel_id: hostelId, is_active: true },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!batch) throw new Error('Active batch not found in your hostel.');
    whereEnrollment.session_id = parsedBatchId;
  } else {
    selectedStudentIds = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(Number).filter(id => Number.isInteger(id) && id > 0))];
    if (!selectedStudentIds.length) throw new Error('Select at least one student to vacate.');
    whereEnrollment.student_id = { [Op.in]: selectedStudentIds };
  }

  const enrollments = await Enrollment.findAll({
    where: whereEnrollment,
    include: [{
      model: User,
      as: 'Student',
      required: true,
      where: { hostel_id: hostelId, status: true, resident_type: 'student' },
      attributes: ['userId', 'userName', 'roll_number']
    }],
    transaction,
    lock: transaction.LOCK.UPDATE
  });

  const targetStudentIds = [...new Set(enrollments.map(e => Number(e.student_id)))];
  if (selectedStudentIds && targetStudentIds.length !== selectedStudentIds.length) {
    throw new Error('Every selected student must have an active account and enrollment in your hostel.');
  }

  if (!enrollments.length) {
    throw new Error(mode === 'batch'
      ? 'No active students found in this batch.'
      : 'No matching active students found in your hostel.');
  }

  const enrollmentIds = enrollments.map(e => e.id);
  const studentsWithDues = enrollments.filter(e => Number(e.remaining_dues || 0) > 0).length;

  const roomScope = {
    studentIds: targetStudentIds,
    hostelId,
    transaction
  };
  const cancelledRequests = await cancelPendingRoomRequests(roomScope);
  const roomsReleased = await releaseStudentRooms(roomScope);

  if (vacateScope === 'room_only' && roomsReleased === 0) {
    throw new Error('Selected student(s) do not have any active room allotments to vacate.');
  }

  if (vacateScope === 'hostel') {
    await Enrollment.update(
      { status: 'inactive' },
      { where: { id: { [Op.in]: enrollmentIds }, hostel_id: hostelId }, transaction }
    );
    await User.update(
      { status: false },
      { where: { userId: { [Op.in]: targetStudentIds }, hostel_id: hostelId }, transaction }
    );
  }

  return {
    mode,
    vacateScope,
    vacatedCount: vacateScope === 'hostel' ? targetStudentIds.length : roomsReleased,
    studentsAffected: targetStudentIds.length,
    roomsReleased,
    cancelledRequests,
    studentsWithDues
  };
}

/**
 * Transfers an entire batch and all of its active students from one hostel to another.
 */
export async function transferBatchToHostel({
  batchId,
  fromHostelId,
  targetHostelId,
  vacateRooms = false,
  autoAllocateRooms = null,
  policyOverrides = {},
  roomTypeId = null,
  preferredFloor = null,
  strictFilter = false,
  dryRun = false,
  actorId = null,
  transaction
}) {
  const parsedBatchId = Number(batchId);
  const parsedFrom = Number(fromHostelId);
  const parsedTarget = Number(targetHostelId);

  if (!Number.isInteger(parsedBatchId) || parsedBatchId <= 0) throw new Error('Select a valid batch.');
  if (!Number.isInteger(parsedTarget) || parsedTarget <= 0) throw new Error('Select a destination hostel.');
  if (parsedFrom === parsedTarget) throw new Error('Destination hostel must be different from the current hostel.');

  const hostels = await lockBatchConfiguration(transaction);
  const fromHostel = hostels.find(h => Number(h.id) === parsedFrom && h.is_active);
  const targetHostel = hostels.find(h => Number(h.id) === parsedTarget && h.is_active);
  if (!fromHostel) throw new Error('Current hostel is invalid or inactive.');
  if (!targetHostel) throw new Error('Destination hostel is invalid or inactive.');

  const batch = await Session.findOne({
    where: { id: parsedBatchId, hostel_id: parsedFrom, is_active: true },
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  if (!batch) throw new Error('Active batch not found in your current hostel.');

  const enrollments = await Enrollment.findAll({
    where: { session_id: parsedBatchId, status: 'active' },
    include: [{
      model: User,
      as: 'Student',
      required: true,
      where: { status: true, resident_type: 'student' },
      attributes: ['userId', 'userName', 'roll_number', 'hostel_id', 'department_name']
    }],
    transaction,
    lock: transaction.LOCK.UPDATE
  });

  if (enrollments.some(e => Number(e.hostel_id) !== parsedFrom || Number(e.Student.hostel_id) !== parsedFrom)) {
    throw new Error('This batch has active students outside your hostel. Resolve their hostel assignments before transferring the batch.');
  }

  const studentIds = [...new Set(enrollments.map(e => e.student_id))];
  const enrollmentIds = enrollments.map(e => e.id);
  const shouldAutoAllocate = autoAllocateRooms === null
    ? Boolean(targetHostel.auto_allocate_on_transfer)
    : Boolean(autoAllocateRooms);

  if (dryRun) {
    const occupiedCount = studentIds.length > 0
      ? await RoomAllotment.count({
          where: { student_id: { [Op.in]: studentIds }, is_active: true },
          include: [{
            model: HostelRoom,
            required: true,
            where: { hostel_id: parsedFrom },
            attributes: []
          }],
          transaction
        })
      : 0;
    if (!vacateRooms && occupiedCount > 0) {
      throw new Error(`${occupiedCount} student(s) in this batch still have active rooms in ${fromHostel.name}. Enable automatic room vacation or vacate their rooms first.`);
    }
    let allocationPlan = null;
    if (shouldAutoAllocate && studentIds.length > 0) {
      const policy = normalizeAllocationPolicy(policyOverrides, targetHostel);
      const roomPool = await loadHostelRoomPool({ hostelId: parsedTarget, transaction, lock: false });
      const targetStudents = enrollments.map(e => ({
        student_id: e.student_id,
        userName: e.Student?.userName || '',
        roll_number: e.Student?.roll_number || e.roll_number || '',
        department: normalizeDepartment(e.Student?.department_name || e.department),
        session_id: batch.id,
        batch: batch.name,
        room_type_id: roomTypeId ? Number(roomTypeId) : (batch.default_room_type_id ? Number(batch.default_room_type_id) : null),
      }));
      allocationPlan = planAutoAllocations({
        students: targetStudents,
        rooms: roomPool,
        policy,
        options: {
          roomTypeId: roomTypeId ? Number(roomTypeId) : null,
          preferredFloor: preferredFloor ?? null,
          strictFilter,
        },
      });
    }
    return {
      dryRun: true,
      batchId: batch.id,
      batchName: batch.name,
      fromHostelId: parsedFrom,
      fromHostelName: fromHostel.name,
      targetHostelId: parsedTarget,
      targetHostelName: targetHostel.name,
      studentsTransferred: studentIds.length,
      roomsToVacate: occupiedCount,
      autoAllocateRooms: shouldAutoAllocate,
      allocationPlan,
    };
  }

  let roomsVacated = 0;
  let allocationResult = null;
  if (studentIds.length > 0) {
    const roomScope = { studentIds, hostelId: parsedFrom, transaction };
    // Settle any in-flight room approvals before checking for active allotments.
    await cancelPendingRoomRequests(roomScope);
    if (vacateRooms) {
      roomsVacated = await releaseStudentRooms(roomScope);
    } else {
      const occupiedCount = await RoomAllotment.count({
        where: { student_id: { [Op.in]: studentIds }, is_active: true },
        include: [{
          model: HostelRoom,
          required: true,
          where: { hostel_id: parsedFrom },
          attributes: []
        }],
        transaction
      });
      if (occupiedCount > 0) {
        throw new Error(`${occupiedCount} student(s) in this batch still have active rooms in ${fromHostel.name}. Enable automatic room vacation or vacate their rooms first.`);
      }
    }

    await User.update(
      { hostel_id: parsedTarget },
      { where: { userId: { [Op.in]: studentIds }, hostel_id: parsedFrom }, transaction }
    );
    await Enrollment.update(
      { hostel_id: parsedTarget },
      { where: { id: { [Op.in]: enrollmentIds }, hostel_id: parsedFrom }, transaction }
    );
  }

  await batch.update({ hostel_id: parsedTarget }, { transaction });

  if (shouldAutoAllocate && studentIds.length > 0) {
    allocationResult = await bulkAutoAllocateRooms({
      hostelId: parsedTarget,
      studentIds,
      sessionId: batch.id,
      policyOverrides,
      roomTypeId,
      preferredFloor,
      strictFilter,
      allocationSource: 'batch_transfer',
      actorId,
      dryRun: false,
      transaction,
    });
  }

  return {
    batchId: batch.id,
    batchName: batch.name,
    fromHostelId: parsedFrom,
    fromHostelName: fromHostel.name,
    targetHostelId: parsedTarget,
    targetHostelName: targetHostel.name,
    studentsTransferred: studentIds.length,
    roomsVacated,
    roomsAllocated: allocationResult?.summary?.assignedCount || 0,
    unassignedCount: allocationResult?.summary?.unassignedCount || 0,
    allocationResult,
  };
}

/**
 * Promotes a batch to its next year inside the same hostel: releases the batch's current
 * rooms and re-allocates every active student strictly within the start/end room range.
 * Rooms below the start room (lower floors, or earlier numbers on its floor) are never used.
 *
 * With dryRun the full move runs inside the caller's transaction so the plan is exact;
 * the caller must roll that transaction back. A real run fails if any student is left
 * without a room, so nobody loses a bed.
 */
export async function promoteBatchWithinHostel({
  batchId,
  hostelId,
  startRoomId,
  endRoomId = null,
  policyOverrides = {},
  roomTypeId = null,
  dryRun = false,
  actorId = null,
  transaction,
  allocate = bulkAutoAllocateRooms,
}) {
  const parsedBatchId = Number(batchId);
  const parsedHostelId = Number(hostelId);
  if (!Number.isInteger(parsedBatchId) || parsedBatchId <= 0) throw new Error('Select a valid batch.');
  if (!Number.isInteger(parsedHostelId) || parsedHostelId <= 0) throw new Error('Hostel binding missing.');
  if (!Number(startRoomId)) throw new Error('Select the start room for this batch.');

  const hostels = await lockBatchConfiguration(transaction);
  const hostel = hostels.find(h => Number(h.id) === parsedHostelId && h.is_active);
  if (!hostel) throw new Error('Your hostel is invalid or inactive.');

  const batch = await Session.findOne({
    where: { id: parsedBatchId, hostel_id: parsedHostelId, is_active: true },
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  if (!batch) throw new Error('Active batch not found in your hostel.');

  const enrollments = await Enrollment.findAll({
    where: { session_id: parsedBatchId, hostel_id: parsedHostelId, status: 'active' },
    include: [{
      model: User,
      as: 'Student',
      required: true,
      where: { status: true, resident_type: 'student', hostel_id: parsedHostelId },
      attributes: ['userId']
    }],
    attributes: ['id', 'student_id'],
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  const studentIds = [...new Set(enrollments.map(e => Number(e.student_id)))];
  if (!studentIds.length) throw new Error('This batch has no active students to promote.');

  const previousAllotments = await RoomAllotment.findAll({
    where: { student_id: { [Op.in]: studentIds }, is_active: true },
    include: [{
      model: HostelRoom,
      required: true,
      where: { hostel_id: parsedHostelId },
      attributes: ['id', 'room_number', 'floor']
    }],
    transaction
  });
  const previousRoomByStudent = new Map(previousAllotments.map(a => [Number(a.student_id), a.HostelRoom]));

  const roomScope = { studentIds, hostelId: parsedHostelId, transaction };
  await cancelPendingRoomRequests(roomScope);
  const roomsReleased = await releaseStudentRooms(roomScope);

  const allocation = await allocate({
    hostelId: parsedHostelId,
    studentIds,
    sessionId: batch.id,
    policyOverrides,
    roomTypeId,
    startRoomId,
    endRoomId,
    allocationSource: 'batch_promotion',
    actorId,
    dryRun: false,
    transaction,
  });

  const withPreviousRoom = item => {
    const previous = previousRoomByStudent.get(Number(item.student_id));
    return {
      ...item,
      from_room_number: previous?.room_number ?? null,
      from_floor: previous?.floor ?? null,
    };
  };
  const assignments = (allocation.assignments || []).map(withPreviousRoom);
  const unassigned = (allocation.unassigned || []).map(withPreviousRoom);

  if (!dryRun && unassigned.length > 0) {
    throw new Error(`${unassigned.length} of ${studentIds.length} student(s) do not fit in the selected room range. Choose an earlier start room or a later end room.`);
  }

  return {
    dryRun: Boolean(dryRun),
    batchId: batch.id,
    batchName: batch.name,
    hostelId: parsedHostelId,
    hostelName: hostel.name,
    studentsPromoted: studentIds.length,
    roomsReleased,
    policy: allocation.policy,
    assignments,
    unassigned,
    summary: {
      totalStudents: studentIds.length,
      assignedCount: assignments.length,
      unassignedCount: unassigned.length,
      fallbackCount: assignments.filter(a => a.fallback_used).length,
    },
  };
}
