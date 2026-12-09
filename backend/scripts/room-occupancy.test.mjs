import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHostelCapacity,
  getDetailedRoomOccupancyAnalysis,
  getRoomOccupancySummary,
  listRoomOccupancyDetails,
  roomState,
} from '../services/roomOccupancy.js';

function fakeRoomModel(rows) {
  let capturedQuery;
  const HostelRoom = {
    async findAll(query) {
      capturedQuery = query;
      return rows.filter(row => {
        if (query.where.is_active !== undefined && row.is_active !== query.where.is_active) return false;
        if (query.where.hostel_id !== undefined && row.hostel_id !== query.where.hostel_id) return false;
        if (query.where.floor !== undefined && row.floor !== query.where.floor) return false;
        if (query.where.room_type_id !== undefined && row.room_type_id !== query.where.room_type_id) return false;
        if (query.where.room_category !== undefined && row.room_category !== query.where.room_category) return false;
        if (query.where.availability !== undefined && row.availability !== query.where.availability) return false;
        return true;
      });
    },
  };
  return { HostelRoom, getQuery: () => capturedQuery };
}

test('getRoomOccupancySummary distinguishes full, partially occupied, and empty rooms even when is_occupied is false', async () => {
  const { HostelRoom, getQuery } = fakeRoomModel([
    { id: 1, hostel_id: 1, is_active: true, occupancy_count: 3, is_occupied: false, RoomType: { capacity: 3 } },
    { id: 2, hostel_id: 1, is_active: true, occupancy_count: 1, is_occupied: false, RoomType: { capacity: 3 } },
    { id: 3, hostel_id: 1, is_active: true, occupancy_count: 0, is_occupied: false, RoomType: { capacity: 3 } },
    { id: 4, hostel_id: 2, is_active: true, occupancy_count: 0, is_occupied: true, RoomType: { capacity: 2 } },
    { id: 5, hostel_id: 2, is_active: false, occupancy_count: 2, is_occupied: true, RoomType: { capacity: 2 } },
  ]);

  const all = await getRoomOccupancySummary({ HostelRoom, RoomType: {} });
  assert.deepEqual(getQuery().where, { is_active: true });
  assert.equal(all.totalRooms, 4);
  assert.equal(all.fullRooms, 1);
  assert.equal(all.partiallyOccupiedRooms, 2);
  assert.equal(all.occupiedRooms, 3);
  assert.equal(all.emptyRooms, 1);
  assert.equal(all.availableRooms, 1);
  assert.equal(all.roomsWithVacancy, 3);
  assert.equal(all.roomOccupancyRate, 75);

  const scoped = await getRoomOccupancySummary({ HostelRoom, RoomType: {}, hostelId: 1 });
  assert.deepEqual(getQuery().where, { is_active: true, hostel_id: 1 });
  assert.equal(scoped.totalRooms, 3);
  assert.equal(scoped.occupiedRooms, 2);
  assert.equal(scoped.emptyRooms, 1);
  assert.equal(scoped.roomOccupancyRate, 67);
});

function mixedRooms() {
  const occupants = (roomId, ...types) => types.map((resident_type, index) => ({
    id: roomId * 10 + index, AllotmentStudent: { userId: roomId * 10 + index, userName: `Resident ${roomId}.${index}`, resident_type },
  }));
  const room = (id, room_category, capacity, availability, ...types) => ({
    id, hostel_id: 1, floor: 0, room_number: String(id), is_active: true,
    room_category, availability, RoomType: { id: 1, name: 'Shared', capacity },
    tbl_RoomAllotments: occupants(id, ...types),
  });
  return [
    room(1, 'student', 4, 'available', 'student', 'student'),
    room(2, 'staff', 3, 'available', 'staff'),
    room(3, 'student', 2, 'unavailable'),
    {
      ...room(4, 'staff', 4, 'unavailable', 'staff', 'staff'), unavailable_by: 12,
      UnavailableMarkedBy: { userName: 'Room Manager' }, unavailable_reason: 'Pipe repair',
      unavailable_since: '2026-12-08', expected_available_on: '2026-12-15',
    },
    room(5, 'student', 3, 'available', 'staff'),
    { ...room(6, 'student', 10, 'available'), is_active: false },
  ];
}

test('mixed rooms use the same category beds, usable slots and retained occupants in both summaries and capacity', async () => {
  const rows = mixedRooms();
  const { HostelRoom } = fakeRoomModel(rows);
  const RoomAllotment = { findAll: async () => [] };
  const summary = await getRoomOccupancySummary({ HostelRoom, RoomType: {}, RoomAllotment, User: {}, hostelId: 1 });
  const breakdown = await getDetailedRoomOccupancyAnalysis({
    Hostel: { findAll: async () => [{ id: 1, name: 'Hostel One' }] },
    HostelRoom, RoomType: {}, RoomAllotment, User: {},
    Enrollment: { findAll: async () => [] }, RoomRequest: { findAll: async () => [] }, Session: {}, hostelId: 1,
  });
  assert.deepEqual(breakdown.byCategory, summary.byCategory);
  assert.deepEqual(breakdown.byHostel[0].byCategory, summary.byCategory);
  assert.deepEqual(breakdown.byFloor[0].byCategory, summary.byCategory);
  const counts = ({ totalRooms, totalBeds, occupiedBeds, availableBeds, occupancyRate }) =>
    [totalRooms, totalBeds, occupiedBeds, availableBeds, occupancyRate];
  assert.deepEqual(counts(summary.byCategory.student), [3, 9, 3, 2, 43]);
  assert.deepEqual(counts(summary.byCategory.staff), [2, 7, 3, 2, 33]);
  assert.equal(summary.byCategory.staff.unavailableCapacity, 4);
  assert.equal(summary.byCategory.staff.unavailableBeds, 2);
  assert.deepEqual(summary.unavailable, { totalRooms: 2, totalBeds: 6, occupiedBeds: 2, openSlots: 0, availableBeds: 0 });
  assert.equal(summary.staffInStudentRooms, 1);
  assert.equal(breakdown.summary.staffInStudentRooms, 1);
  assert.equal(summary.roomOccupancyRate, 80);
  assert.equal(roomState(rows[3]).occupied, 2);
  assert.equal(roomState(rows[3]).openSlots, 0);
  assert.deepEqual(roomState(rows[4]).openSlotsByResident, { student: 0, staff: 2 });

  const transfer = computeHostelCapacity(rows, { for: 'student' });
  assert.deepEqual([transfer.freeBeds, transfer.eligibleBeds, transfer.availableRooms, transfer.eligibleRooms], [2, 7, 1, 2]);
  assert.equal(computeHostelCapacity(rows, { for: 'staff' }).freeBeds, 2);
  const { studentFreeBeds, staffFreeBeds, unavailableRooms } = computeHostelCapacity(rows);
  assert.deepEqual([studentFreeBeds, staffFreeBeds, unavailableRooms], [2, 2, 2]);
});

test('details apply both filters and show who marked an unavailable room and who remains inside', async () => {
  const { HostelRoom, getQuery } = fakeRoomModel(mixedRooms());
  const params = { Hostel: {}, HostelRoom, RoomType: {}, RoomAllotment: {}, User: {}, hostelId: 1 };
  const { rooms, summary } = await listRoomOccupancyDetails({ ...params, category: 'staff', availability: 'unavailable' });
  assert.deepEqual(getQuery().where, { is_active: true, hostel_id: 1, room_category: 'staff', availability: 'unavailable' });
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].status, 'unavailable');
  assert.equal(rooms[0].openSlots, 0);
  assert.equal(rooms[0].unavailable_by_name, 'Room Manager');
  assert.equal(rooms[0].unavailable_reason, 'Pipe repair');
  assert.equal(rooms[0].expected_available_on, '2026-12-15');
  assert.deepEqual(rooms[0].occupants.map(person => person.userName), ['Resident 4.0', 'Resident 4.1']);
  assert.equal(summary.unavailable.occupiedBeds, 2);
  await assert.rejects(listRoomOccupancyDetails({ ...params, category: 'students' }), { status: 400 });
  await assert.rejects(listRoomOccupancyDetails({ ...params, availability: ['available'] }), { status: 400 });
});

test('transfer destinations and the hostel directory agree on mixed-room availability', async ({ mock }) => {
  const [{ getTransferTargetHostels }, { getHostels }, { Hostel, HostelRoom, Session, User, initAssociations }] = await Promise.all([
    import('../controllers/wardenController.js'), import('../controllers/adminController.js'), import('../models/index.js'),
  ]);
  initAssociations();
  const rooms = mixedRooms();
  const hostel = { id: 1, name: 'Hostel One', toJSON: () => ({ id: 1, name: 'Hostel One', HostelRooms: rooms }) };
  mock.method(Hostel, 'findAll', async () => [hostel]);
  mock.method(HostelRoom, 'findAll', async query => {
    assert.deepEqual(query.where, { is_active: true, hostel_id: [1] });
    assert.equal(query.include[1].as, 'tbl_RoomAllotments');
    return rooms.filter(room => room.is_active);
  });
  mock.method(Session, 'findAll', async () => []);
  mock.method(User, 'findAll', async () => []);
  assert.equal(Hostel.associations.HostelRooms.target, HostelRoom);
  assert.equal(HostelRoom.associations.UnavailableMarkedBy.target, User);
  let payload;
  const response = { json: body => { payload = body; } };
  await getTransferTargetHostels({ query: {} }, response);
  const [transfer] = payload.data;
  await getHostels({ query: {} }, response);
  const [directory] = payload.data;
  assert.deepEqual([transfer.freeBeds, transfer.eligibleBeds, transfer.totalBeds], [2, 7, 16]);
  assert.deepEqual([directory.studentFreeBeds, directory.staffFreeBeds, directory.unavailableRooms], [2, 2, 2]);
  assert.equal(directory.HostelRooms[0].tbl_RoomAllotments, undefined);
});

test('admin and warden details return 400 for invalid category or availability filters', async () => {
  const [{ getRoomOccupancyDetails }, { getWardenRoomOccupancyDetails }] = await Promise.all([
    import('../controllers/adminController.js'), import('../controllers/wardenController.js'),
  ]);
  const response = { status: code => ({ json: body => ({ code, ...body }) }) };
  for (const handler of [getRoomOccupancyDetails, getWardenRoomOccupancyDetails]) {
    const request = { user: { hostel_id: 1 }, query: { category: 'wrong' } };
    assert.deepEqual(await handler(request, response), { code: 400, success: false, message: 'Invalid room category.' });
    request.query = { availability: 'wrong' };
    assert.deepEqual(await handler(request, response), { code: 400, success: false, message: 'Invalid room availability.' });
  }
});

test('getRoomOccupancySummary handles hostels with zero active rooms', async () => {
  const { HostelRoom } = fakeRoomModel([]);
  const summary = await getRoomOccupancySummary({ HostelRoom, RoomType: {}, hostelId: 99 });
  assert.equal(summary.totalRooms, 0);
  assert.equal(summary.occupiedRooms, 0);
  assert.equal(summary.availableRooms, 0);
  assert.equal(summary.roomOccupancyRate, 0);
});

test('getDetailedRoomOccupancyAnalysis computes hostel, floor, room type, and batch breakdowns', async () => {
  const hostels = [
    { id: 1, name: 'Boys Hostel 1' },
    { id: 2, name: 'Girls Hostel 1' },
  ];
  const rooms = [
    { id: 1, hostel_id: 1, room_type_id: 10, floor: 0, occupancy_count: 3, is_occupied: false, is_active: true, RoomType: { id: 10, name: 'Triple', capacity: 3 } },
    { id: 2, hostel_id: 1, room_type_id: 10, floor: 0, occupancy_count: 1, is_occupied: false, is_active: true, RoomType: { id: 10, name: 'Triple', capacity: 3 } },
    { id: 3, hostel_id: 1, room_type_id: 10, floor: 1, occupancy_count: 0, is_occupied: false, is_active: true, RoomType: { id: 10, name: 'Triple', capacity: 3 } },
    { id: 4, hostel_id: 1, room_type_id: 10, floor: 1, occupancy_count: 0, is_occupied: false, is_active: false, RoomType: { id: 10, name: 'Triple', capacity: 3 } },
  ];
  const enrollments = [
    { student_id: 101, hostel_id: 1, session_id: 5, college: 'nec', requires_bed: true, Session: { id: 5, name: '2024-2028', college: 'nec' } },
    { student_id: 102, hostel_id: 1, session_id: 5, college: 'nec', requires_bed: true, Session: { id: 5, name: '2024-2028', college: 'nec' } },
    { student_id: 103, hostel_id: 2, session_id: 6, college: 'nec', requires_bed: false, Session: { id: 6, name: '2025-2029', college: 'nec' } },
  ];
  const allotments = [{ student_id: 101, room_id: 1 }];
  const requests = [{ id: 1, hostel_id: 1 }];

  const result = await getDetailedRoomOccupancyAnalysis({
    Hostel: { findAll: async ({ where }) => hostels.filter(h => where.id == null || h.id === where.id) },
    HostelRoom: { findAll: async ({ where }) => rooms.filter(r => where.hostel_id == null || r.hostel_id === where.hostel_id) },
    RoomType: {},
    Enrollment: { findAll: async ({ where }) => enrollments.filter(e => where.hostel_id == null || e.hostel_id === where.hostel_id) },
    RoomAllotment: { findAll: async () => allotments },
    RoomRequest: { findAll: async ({ where }) => requests.filter(r => where.hostel_id == null || r.hostel_id === where.hostel_id) },
    Session: {},
  });

  assert.equal(result.summary.totalRooms, 3);
  assert.equal(result.summary.inactiveRooms, 1);
  assert.equal(result.summary.fullRooms, 1);
  assert.equal(result.summary.partiallyOccupiedRooms, 1);
  assert.equal(result.summary.emptyRooms, 1);
  assert.equal(result.summary.activeStudents, 3);
  assert.equal(result.summary.allottedStudents, 1);
  assert.equal(result.summary.unallottedStudents, 2);
  assert.equal(result.summary.requiresBedUnallotted, 1);
  assert.equal(result.summary.pendingRoomRequests, 1);

  assert.equal(result.byHostel.length, 2);
  assert.equal(result.byHostel[0].hostelName, 'Boys Hostel 1');
  assert.equal(result.byHostel[0].unallottedStudents, 1);
  assert.equal(result.byHostel[1].totalRooms, 0);
  assert.equal(result.byHostel[1].activeStudents, 1);

  assert.equal(result.byFloor.length, 2);
  assert.equal(result.byFloor[0].floorLabel, 'Ground Floor (0)');
  assert.equal(result.byFloor[0].occupiedRooms, 2);
  assert.equal(result.byFloor[1].emptyRooms, 1);

  assert.equal(result.byRoomType.length, 1);
  assert.equal(result.byRoomType[0].roomTypeName, 'Triple');
  assert.equal(result.byBatch.length, 2);
});

test('listRoomOccupancyDetails filters by status and surfaces allotted occupants', async () => {
  const { HostelRoom } = fakeRoomModel([
    {
      id: 11, hostel_id: 1, room_type_id: 1, room_number: '101', floor: 0, occupancy_count: 2, is_occupied: false, is_active: true,
      Hostel: { id: 1, name: 'Boys Hostel 1' }, RoomType: { id: 1, name: 'Double', capacity: 2 },
      tbl_RoomAllotments: [
        { id: 1, student_id: 50, AllotmentStudent: { userId: 50, userName: 'A. Kumar', roll_number: '241001' } },
        { id: 2, student_id: 51, AllotmentStudent: { userId: 51, userName: 'B. Raj', roll_number: '241002' } },
      ],
    },
    {
      id: 12, hostel_id: 1, room_type_id: 1, room_number: '102', floor: 0, occupancy_count: 1, is_occupied: false, is_active: true,
      Hostel: { id: 1, name: 'Boys Hostel 1' }, RoomType: { id: 1, name: 'Double', capacity: 2 },
      tbl_RoomAllotments: [
        { id: 3, student_id: 52, AllotmentStudent: { userId: 52, userName: 'C. Mani', roll_number: '241003' } },
      ],
    },
    {
      id: 13, hostel_id: 1, room_type_id: 1, room_number: '103', floor: 1, occupancy_count: 0, is_occupied: false, is_active: true,
      Hostel: { id: 1, name: 'Boys Hostel 1' }, RoomType: { id: 1, name: 'Double', capacity: 2 },
      tbl_RoomAllotments: [],
    },
  ]);

  const partial = await listRoomOccupancyDetails({
    Hostel: {}, HostelRoom, RoomType: {}, RoomAllotment: {}, User: {}, hostelId: 1, status: 'partial',
  });
  assert.equal(partial.rooms.length, 1);
  assert.equal(partial.rooms[0].room_number, '102');
  assert.equal(partial.rooms[0].openSlots, 1);
  assert.equal(partial.rooms[0].occupants[0].roll_number, '241003');

  const available = await listRoomOccupancyDetails({
    Hostel: {}, HostelRoom, RoomType: {}, RoomAllotment: {}, User: {}, hostelId: 1, status: 'available',
  });
  assert.equal(available.rooms.length, 2);
});
