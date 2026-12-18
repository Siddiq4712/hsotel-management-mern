import { Op } from 'sequelize';
import { canOccupy, isRoomUnavailable, roomCategory, ROOM_AVAILABILITY, ROOM_CATEGORIES } from '../../shared/roomAllocationRules.js';

export function roomState(room, occupants = room.tbl_RoomAllotments?.map(allotment => allotment.AllotmentStudent) ?? []) {
  const category = roomCategory(room);
  const capacity = Math.max(0, Number(room.RoomType?.capacity ?? room['RoomType.capacity'] ?? room.capacity) || 0);
  const occupied = Math.max(Number(room.occupancy_count) || 0, occupants.length, room.is_occupied ? 1 : 0);
  const unavailable = isRoomUnavailable(room);
  const status = unavailable ? 'unavailable'
    : occupied === 0 ? 'empty' : capacity > 0 && occupied >= capacity ? 'full' : 'partial';
  const openSlots = unavailable ? 0 : Math.max(0, capacity - occupied);
  // Legacy occupied beds without an allotment have no verified staff occupant.
  const residents = occupied > occupants.length ? [...occupants, { resident_type: 'student' }] : occupants;
  const openSlotsByResident = {
    student: canOccupy(room, 'student', residents) ? openSlots : 0,
    staff: canOccupy(room, 'staff', residents) ? openSlots : 0,
  };
  const staffInStudentRooms = category === 'student'
    ? occupants.filter(person => person?.resident_type === 'staff').length : 0;
  const occupancyRate = capacity > 0 ? Math.min(100, Math.round(100 * occupied / capacity)) : 0;
  return { capacity, occupied, status, openSlots, openSlotsByResident, category, staffInStudentRooms, occupancyRate };
}

export function occupancyAllotments({ RoomAllotment, User }, residentAttributes = ['resident_type']) {
  return {
    model: RoomAllotment,
    as: 'tbl_RoomAllotments',
    where: { is_active: true },
    required: false,
    attributes: ['id'],
    include: [{ model: User, as: 'AllotmentStudent', attributes: residentAttributes, required: false }],
  };
}

export function validateRoomOccupancyFilters({ category = 'all', availability = 'all' }) {
  if (category !== 'all' && !ROOM_CATEGORIES.includes(category)) {
    throw Object.assign(new Error('Invalid room category.'), { status: 400 });
  }
  if (availability !== 'all' && !ROOM_AVAILABILITY.includes(availability)) {
    throw Object.assign(new Error('Invalid room availability.'), { status: 400 });
  }
}

function emptyCategory() {
  return {
    totalRooms: 0,
    totalBeds: 0,
    occupiedBeds: 0,
    openSlots: 0,
    roomsWithVacancy: 0,
    unavailableRooms: 0,
    unavailableBeds: 0,
    unavailableCapacity: 0,
    unavailableOccupiedBeds: 0,
  };
}

function emptyBucket(extra = {}) {
  return {
    ...extra,
    totalRooms: 0,
    inactiveRooms: 0,
    occupiedRooms: 0,
    fullRooms: 0,
    partiallyOccupiedRooms: 0,
    emptyRooms: 0,
    roomsWithVacancy: 0,
    totalBeds: 0,
    occupiedBeds: 0,
    openSlots: 0,
    unavailableRooms: 0,
    unavailableBeds: 0,
    staffRooms: 0,
    staffInStudentRooms: 0,
    byCategory: { student: emptyCategory(), staff: emptyCategory() },
    unavailable: { totalRooms: 0, totalBeds: 0, occupiedBeds: 0, openSlots: 0, availableBeds: 0 },
  };
}

function accumulateRoom(bucket, state) {
  bucket.totalRooms += 1;
  bucket.totalBeds += state.capacity;
  bucket.occupiedBeds += state.occupied;
  bucket.openSlots += state.openSlots;
  if (state.category === 'staff') bucket.staffRooms += 1;
  bucket.staffInStudentRooms += state.staffInStudentRooms;
  const category = bucket.byCategory[state.category];
  category.totalRooms += 1;
  category.totalBeds += state.capacity;
  category.occupiedBeds += state.occupied;
  category.openSlots += state.openSlotsByResident[state.category];
  if (state.openSlotsByResident[state.category] > 0) category.roomsWithVacancy += 1;

  if (state.status === 'unavailable') {
    const blockedBeds = Math.max(0, state.capacity - state.occupied);
    bucket.unavailableRooms += 1;
    bucket.unavailableBeds += blockedBeds;
    category.unavailableRooms += 1;
    category.unavailableBeds += blockedBeds;
    category.unavailableCapacity += state.capacity;
    category.unavailableOccupiedBeds += state.occupied;
    bucket.unavailable.totalRooms += 1;
    bucket.unavailable.totalBeds += state.capacity;
    bucket.unavailable.occupiedBeds += state.occupied;
    if (state.occupied > 0) bucket.occupiedRooms += 1;
  } else if (state.status === 'empty') {
    bucket.emptyRooms += 1;
    bucket.roomsWithVacancy += 1;
  } else if (state.status === 'full') {
    bucket.occupiedRooms += 1;
    bucket.fullRooms += 1;
  } else {
    bucket.occupiedRooms += 1;
    bucket.partiallyOccupiedRooms += 1;
    bucket.roomsWithVacancy += 1;
  }
}

function finalizeCategory(category) {
  const availableCapacity = category.totalBeds - category.unavailableCapacity;
  const availableOccupiedBeds = category.occupiedBeds - category.unavailableOccupiedBeds;
  return {
    ...category,
    availableCapacity,
    availableOccupiedBeds,
    availableBeds: category.openSlots,
    occupancyRate: availableCapacity > 0 ? Math.min(100, Math.round(100 * availableOccupiedBeds / availableCapacity)) : 0,
  };
}

function finalizeBucket(bucket) {
  const occupancyRate = bucket.totalRooms > 0
    ? Math.round((bucket.occupiedRooms / bucket.totalRooms) * 100)
    : 0;
  return {
    ...bucket,
    availableRooms: bucket.emptyRooms,
    availableBeds: bucket.openSlots,
    occupancyRate,
    byCategory: {
      student: finalizeCategory(bucket.byCategory.student),
      staff: finalizeCategory(bucket.byCategory.staff),
    },
  };
}

function summarizeRooms(rooms) {
  const bucket = emptyBucket();
  for (const room of rooms) {
    if (room.is_active !== false) accumulateRoom(bucket, roomState(room));
  }
  return finalizeBucket(bucket);
}

export function computeHostelCapacity(rooms, { for: category } = {}) {
  const summary = summarizeRooms(rooms);
  return {
    totalRooms: summary.totalRooms,
    totalBeds: summary.totalBeds,
    occupiedBeds: summary.occupiedBeds,
    studentFreeBeds: summary.byCategory.student.availableBeds,
    staffFreeBeds: summary.byCategory.staff.availableBeds,
    unavailableRooms: summary.unavailableRooms,
    ...(category && {
      availableRooms: summary.byCategory[category].roomsWithVacancy,
      eligibleRooms: summary.byCategory[category].totalRooms - summary.byCategory[category].unavailableRooms,
      eligibleBeds: summary.byCategory[category].availableCapacity,
      eligibleOccupancyRate: summary.byCategory[category].occupancyRate,
      freeBeds: summary.byCategory[category].availableBeds,
    }),
  };
}

export function formatFloorLabel(floor) {
  if (floor === null || floor === undefined || floor === '') return 'Unassigned floor';
  const num = Number(floor);
  if (!Number.isFinite(num)) return `Floor ${floor}`;
  if (num === 0) return 'Ground Floor (0)';
  return `Floor ${num}`;
}

/**
 * Computes room occupancy analysis counts for active rooms, optionally scoped to a hostel.
 */
export async function getRoomOccupancySummary({ HostelRoom, RoomType, RoomAllotment, User, hostelId = null } = {}) {
  const where = { is_active: true };
  if (hostelId != null) where.hostel_id = hostelId;

  const rooms = await HostelRoom.findAll({
    where,
    attributes: ['id', 'hostel_id', 'occupancy_count', 'is_occupied', 'availability', 'room_category'],
    include: [
      { model: RoomType, attributes: ['capacity'], required: true },
      ...(RoomAllotment && User ? [occupancyAllotments({ RoomAllotment, User })] : []),
    ],
  });

  const summary = summarizeRooms(rooms);
  return { ...summary, roomOccupancyRate: summary.occupancyRate };
}

/**
 * Computes in-depth room occupancy analysis broken down by hostel, floor, room type, and batch.
 */
export async function getDetailedRoomOccupancyAnalysis({
  Hostel,
  HostelRoom,
  RoomType,
  Enrollment,
  RoomAllotment,
  User,
  RoomRequest,
  Session,
  hostelId = null,
  hostelIds = null,
  colleges = null,
} = {}) {
  const hostelWhere = { is_active: true };
  const scope = hostelIds ? { [Op.in]: hostelIds } : hostelId;
  if (scope != null) hostelWhere.id = scope;
  const scopedWhere = scope != null ? { hostel_id: scope } : {};

  const [hostels, allRooms, enrollments, allotments, pendingRequests] = await Promise.all([
    Hostel.findAll({ where: hostelWhere, attributes: ['id', 'name'], order: [['name', 'ASC']], raw: true }),
    HostelRoom.findAll({
      where: scopedWhere,
      attributes: ['id', 'hostel_id', 'room_type_id', 'floor', 'occupancy_count', 'is_occupied', 'is_active', 'availability', 'room_category'],
      include: [
        { model: RoomType, attributes: ['id', 'name', 'capacity'], required: true },
        ...(User ? [occupancyAllotments({ RoomAllotment, User })] : []),
      ],
    }),
    Enrollment.findAll({
      where: { status: 'active', ...scopedWhere, ...(colleges && { college: { [Op.in]: colleges } }) },
      attributes: ['student_id', 'hostel_id', 'session_id', 'college', 'requires_bed'],
      include: [{ model: Session, attributes: ['id', 'name', 'college', 'erp_batch_year'], required: false }],
      raw: true,
      nest: true,
    }),
    RoomAllotment.findAll({
      where: { is_active: true },
      attributes: ['student_id', 'room_id'],
      raw: true,
    }),
    RoomRequest.findAll({
      where: { status: 'pending', ...scopedWhere },
      attributes: ['id', 'hostel_id', 'student_id'],
      raw: true,
    }),
  ]);

  const hostelMap = new Map();
  for (const h of hostels) {
    hostelMap.set(Number(h.id), {
      ...emptyBucket({ hostelId: Number(h.id), hostelName: h.name }),
      activeStudents: 0,
      allottedStudents: 0,
      unallottedStudents: 0,
      requiresBedUnallotted: 0,
      pendingRoomRequests: 0,
    });
  }

  const allottedStudentIds = new Set(allotments.map(a => Number(a.student_id)));
  const overall = emptyBucket();
  const floorMap = new Map();
  const typeMap = new Map();
  const batchMap = new Map();

  for (const room of allRooms) {
    const hId = Number(room.hostel_id);
    const hostelEntry = hostelMap.get(hId);
    if (!room.is_active) {
      overall.inactiveRooms += 1;
      if (hostelEntry) hostelEntry.inactiveRooms += 1;
      continue;
    }

    const state = roomState(room);
    const hostelName = hostelEntry?.hostelName || `Hostel ${hId}`;
    accumulateRoom(overall, state);
    if (hostelEntry) accumulateRoom(hostelEntry, state);

    const floorKey = `${hId}:${room.floor ?? 'none'}`;
    if (!floorMap.has(floorKey)) {
      floorMap.set(floorKey, emptyBucket({
        hostelId: hId,
        hostelName,
        floor: room.floor ?? null,
        floorLabel: formatFloorLabel(room.floor),
      }));
    }
    accumulateRoom(floorMap.get(floorKey), state);

    const rTypeId = Number(room.room_type_id);
    const rTypeName = room.RoomType?.name ?? room['RoomType.name'] ?? `Type ${rTypeId}`;
    const typeKey = `${hId}:${rTypeId}`;
    if (!typeMap.has(typeKey)) {
      typeMap.set(typeKey, emptyBucket({
        hostelId: hId,
        hostelName,
        roomTypeId: rTypeId,
        roomTypeName: rTypeName,
        capacity: state.capacity,
      }));
    }
    accumulateRoom(typeMap.get(typeKey), state);
  }

  let activeStudents = 0;
  let allottedStudents = 0;
  let unallottedStudents = 0;
  let requiresBedUnallotted = 0;

  for (const e of enrollments) {
    const hId = Number(e.hostel_id);
    const hostelEntry = hostelMap.get(hId);
    const hostelName = hostelEntry?.hostelName || `Hostel ${hId}`;
    const isAllotted = allottedStudentIds.has(Number(e.student_id));

    activeStudents += 1;
    if (isAllotted) allottedStudents += 1;
    else {
      unallottedStudents += 1;
      if (e.requires_bed) requiresBedUnallotted += 1;
    }

    if (hostelEntry) {
      hostelEntry.activeStudents += 1;
      if (isAllotted) hostelEntry.allottedStudents += 1;
      else {
        hostelEntry.unallottedStudents += 1;
        if (e.requires_bed) hostelEntry.requiresBedUnallotted += 1;
      }
    }

    const sessionId = e.session_id ? Number(e.session_id) : null;
    const batchName = e.Session?.name ?? e['Session.name'] ?? 'Staff / Unassigned';
    const college = e.Session?.college ?? e['Session.college'] ?? e.college ?? null;
    const batchKey = `${hId}:${sessionId ?? 'none'}`;
    if (!batchMap.has(batchKey)) {
      batchMap.set(batchKey, {
        hostelId: hId,
        hostelName,
        sessionId,
        batchName,
        college,
        activeStudents: 0,
        allottedStudents: 0,
        unallottedStudents: 0,
      });
    }
    const batchBucket = batchMap.get(batchKey);
    batchBucket.activeStudents += 1;
    if (isAllotted) batchBucket.allottedStudents += 1;
    else batchBucket.unallottedStudents += 1;
  }

  let pendingRoomRequests = 0;
  const scopedStudents = colleges && new Set(enrollments.map(row => row.student_id + ':' + row.hostel_id));
  for (const reqRow of pendingRequests) {
    if (scopedStudents && !scopedStudents.has(reqRow.student_id + ':' + reqRow.hostel_id)) continue;
    pendingRoomRequests += 1;
    const hostelEntry = hostelMap.get(Number(reqRow.hostel_id));
    if (hostelEntry) hostelEntry.pendingRoomRequests += 1;
  }

  const finalizedOverall = finalizeBucket(overall);
  const summary = {
    ...finalizedOverall,
    roomOccupancyRate: finalizedOverall.occupancyRate,
    activeStudents,
    allottedStudents,
    unallottedStudents,
    requiresBedUnallotted,
    pendingRoomRequests,
  };

  const byHostel = [...hostelMap.values()].map(finalizeBucket);
  const byFloor = [...floorMap.values()]
    .map(finalizeBucket)
    .sort((a, b) => a.hostelName.localeCompare(b.hostelName) || (a.floor ?? 999) - (b.floor ?? 999));
  const byRoomType = [...typeMap.values()]
    .map(finalizeBucket)
    .sort((a, b) => a.hostelName.localeCompare(b.hostelName) || a.roomTypeName.localeCompare(b.roomTypeName));
  const byBatch = [...batchMap.values()]
    .sort((a, b) => a.hostelName.localeCompare(b.hostelName) || a.batchName.localeCompare(b.batchName));

  return { summary, byCategory: summary.byCategory, byHostel, byFloor, byRoomType, byBatch };
}

/**
 * Returns individual rooms matching optional occupancy/floor/type/search filters for drill-down inspection.
 */
export async function listRoomOccupancyDetails({
  Hostel,
  HostelRoom,
  RoomType,
  RoomAllotment,
  User,
  hostelId = null,
  hostelIds = null,
  floor = null,
  roomTypeId = null,
  status = 'all',
  search = '',
  category = 'all',
  availability = 'all',
} = {}) {
  validateRoomOccupancyFilters({ category, availability });
  const where = { is_active: true };
  if (category !== 'all') where.room_category = category;
  if (availability !== 'all') where.availability = availability;
  if (hostelIds) where.hostel_id = { [Op.in]: hostelIds };
  else if (hostelId != null && hostelId !== '' && hostelId !== 'all') where.hostel_id = Number(hostelId);
  if (floor !== null && floor !== undefined && floor !== '' && floor !== 'all') where.floor = Number(floor);
  if (roomTypeId != null && roomTypeId !== '' && roomTypeId !== 'all') where.room_type_id = Number(roomTypeId);
  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    where.room_number = { [Op.like]: `%${trimmedSearch}%` };
  }

  const rooms = await HostelRoom.findAll({
    where,
    attributes: ['id', 'hostel_id', 'room_type_id', 'room_number', 'floor', 'occupancy_count', 'is_occupied',
      'availability', 'room_category', 'unavailable_reason', 'unavailable_since', 'expected_available_on', 'unavailable_by'],
    include: [
      { model: Hostel, attributes: ['id', 'name'], required: false },
      { model: RoomType, attributes: ['id', 'name', 'capacity'], required: true },
      occupancyAllotments({ RoomAllotment, User }, ['userId', 'userName', 'roll_number', 'resident_type']),
      { model: User, as: 'UnavailableMarkedBy', attributes: ['userName'], required: false },
    ],
    order: [['hostel_id', 'ASC'], ['floor', 'ASC'], ['room_number', 'ASC']],
  });

  const normalizedStatus = String(status || 'all').toLowerCase();
  const bucket = emptyBucket();
  const rows = [];

  for (const roomRecord of rooms) {
    const plain = typeof roomRecord.get === 'function' ? roomRecord.get({ plain: true }) : roomRecord;
    const allotments = Array.isArray(plain.tbl_RoomAllotments) ? plain.tbl_RoomAllotments : [];
    const occupants = allotments
      .map(a => a.AllotmentStudent)
      .filter(Boolean)
      .map(s => ({ userId: s.userId, userName: s.userName, roll_number: s.roll_number, resident_type: s.resident_type || 'student' }));

    const state = roomState(plain);
    accumulateRoom(bucket, state);

    const matchesStatus =
      normalizedStatus === 'all' ||
      state.status === normalizedStatus ||
      (normalizedStatus === 'occupied' && state.occupied > 0) ||
      (normalizedStatus === 'available' && (state.status === 'empty' || state.status === 'partial'));
    // 'full', 'partial' and 'empty' exclude unavailable rooms; ask for 'unavailable' to list them.

    if (!matchesStatus) continue;

    rows.push({
      id: plain.id,
      hostel_id: plain.hostel_id,
      hostelName: plain.Hostel?.name || `Hostel ${plain.hostel_id}`,
      room_number: plain.room_number,
      floor: plain.floor,
      floorLabel: formatFloorLabel(plain.floor),
      room_type_id: plain.room_type_id,
      roomTypeName: plain.RoomType?.name || `Type ${plain.room_type_id}`,
      capacity: state.capacity,
      occupied: state.occupied,
      openSlots: state.openSlots,
      categoryOpenSlots: state.openSlotsByResident[state.category],
      openSlotsByResident: state.openSlotsByResident,
      status: state.status,
      room_category: plain.room_category || 'student',
      availability: plain.availability || 'available',
      unavailable_reason: plain.unavailable_reason || null,
      unavailable_since: plain.unavailable_since || null,
      expected_available_on: plain.expected_available_on || null,
      unavailable_by: plain.unavailable_by ?? null,
      unavailable_by_name: plain.UnavailableMarkedBy?.userName ?? null,
      occupancyRate: state.occupancyRate,
      occupants,
    });
  }

  return { rooms: rows, summary: finalizeBucket(bucket) };
}
