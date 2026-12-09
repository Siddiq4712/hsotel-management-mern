import test from 'node:test';
import assert from 'node:assert/strict';
import { canOccupy, residentKind, roomOccupancyBlock } from '../../shared/roomAllocationRules.js';
import { evaluateRoomForStudent, planAutoAllocations } from '../services/autoRoomAllocation.js';
import { assertRoomOccupancy, assignStudentsToRoom, resolveRoomCategory } from '../services/roomAllotment.js';

const student = { resident_type: 'student' };
const staff = { resident_type: 'staff' };
const room = (overrides = {}) => ({
  id: 1, room_number: 'A1', floor: 1, capacity: 3, is_active: true, room_type_active: true,
  room_category: 'student', availability: 'available', occupants: [], ...overrides,
});

// Fake models answering only the occupant lookup used by the rule helpers.
const occupantModels = (occupants) => ({
  User: {},
  RoomAllotment: {
    findAll: async () => occupants.map((o, i) => ({ student_id: 100 + i, AllotmentStudent: { userName: o.userName, resident_type: o.resident_type } })),
  },
});

test('residentKind treats anyone who is not staff as a student', () => {
  assert.equal(residentKind(staff), 'staff');
  assert.equal(residentKind(student), 'student');
  assert.equal(residentKind({}), 'student');
  assert.equal(residentKind('staff'), 'staff');
});

test('occupancy rule: students never in staff rooms, staff may use empty student rooms, no mixing, nobody in unavailable rooms', () => {
  const staffRoom = room({ room_category: 'staff' });
  const studentRoom = room();
  assert.match(roomOccupancyBlock(staffRoom, student), /staff room/);
  assert.equal(roomOccupancyBlock(staffRoom, staff), null);
  assert.equal(roomOccupancyBlock(studentRoom, student), null);
  assert.equal(roomOccupancyBlock(studentRoom, staff), null);

  assert.match(roomOccupancyBlock(studentRoom, staff, [student]), /has students in it/);
  assert.equal(roomOccupancyBlock(studentRoom, staff, [staff]), null);
  assert.match(roomOccupancyBlock(studentRoom, student, [staff]), /has staff in it/);

  const broken = room({ availability: 'unavailable', unavailable_reason: 'Ceiling leak' });
  assert.equal(roomOccupancyBlock(broken, staff), 'Room A1 is unavailable (Ceiling leak).');
  assert.equal(canOccupy(broken, student), false);
});

test('auto-allocation skips staff rooms, unavailable rooms and rooms with staff in them', () => {
  const rooms = [
    room({ id: 1, room_number: 'A1', room_category: 'staff' }),
    room({ id: 2, room_number: 'A2', availability: 'unavailable' }),
    room({ id: 3, room_number: 'A3', occupants: [{ student_id: 9, resident_type: 'staff' }] }),
    room({ id: 4, room_number: 'A4' }),
  ];
  for (const blocked of rooms.slice(0, 3)) {
    assert.equal(evaluateRoomForStudent(blocked, { student_id: 1, session_id: 5 }), null, blocked.room_number);
  }
  const plan = planAutoAllocations({
    students: [1, 2, 3, 4].map(id => ({ student_id: id, session_id: 5 })),
    rooms,
    policy: { fill_strategy: 'sequential' },
  });
  assert.deepEqual([...new Set(plan.assignments.map(a => a.room_number))], ['A4']);
  assert.equal(plan.unassigned.length, 1);
  assert.equal(plan.unassigned[0].reason, 'No available beds in student rooms. Free beds are in staff rooms, unavailable rooms or rooms with staff.');
});

test('assertRoomOccupancy checks a group against the room and against itself', async () => {
  const models = occupantModels([]);
  await assertRoomOccupancy({ room: room(), residents: [staff, { ...staff }], models });
  await assert.rejects(
    assertRoomOccupancy({ room: room(), residents: [{ ...staff, userName: 'Ravi' }, { ...student, userName: 'Arun' }], models }),
    { message: 'Arun: Room A1 has staff in it. Students cannot share a room with staff.', status: 400 }
  );
  await assert.rejects(
    assertRoomOccupancy({ room: room(), residents: [staff], models: occupantModels([{ resident_type: 'student' }]) }),
    /has students in it/
  );
});

test('resolveRoomCategory validates the value and refuses a staff room while students live in it', async () => {
  assert.equal(await resolveRoomCategory({ value: undefined }), undefined);
  await assert.rejects(resolveRoomCategory({ value: 'guest' }), /student or staff/);
  assert.equal(await resolveRoomCategory({ value: 'staff' }), 'staff');

  const occupied = { id: 7, room_number: 'B2', room_category: 'student' };
  await assert.rejects(
    resolveRoomCategory({ value: 'staff', room: occupied, models: occupantModels([{ userName: 'Arun', resident_type: 'student' }]) }),
    { message: 'Room B2 has 1 student(s) in it (Arun). Move them before making it a staff room.' }
  );
  assert.equal(await resolveRoomCategory({ value: 'staff', room: occupied, models: occupantModels([{ userName: 'Ravi', resident_type: 'staff' }]) }), 'staff');
  assert.equal(await resolveRoomCategory({ value: 'student', room: { ...occupied, room_category: 'staff' }, models: occupantModels([staff]) }), 'student');
});

test('admin assignment refuses a student in a staff room without writing anything', async () => {
  const writes = [];
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const models = {
    sequelize: { transaction: async callback => callback(transaction) },
    Role: { findAll: async () => [{ roleId: 3 }] },
    HostelRoom: { findOne: async () => ({ id: 10, hostel_id: 2, room_number: 'S1', room_category: 'staff', occupancy_count: 0, RoomType: { capacity: 2 } }) },
    User: { findAll: async () => [{ userId: 21, userName: 'Arun', hostel_id: 2, resident_type: 'student' }] },
    RoomAllotment: {
      findAll: async () => [],
      create: async data => writes.push(data),
    },
  };
  await assert.rejects(assignStudentsToRoom({ roomId: 10, studentIds: [21], models }), /Arun: Room S1 is a staff room/);
  assert.deepEqual(writes, []);
});

import { planStaffAllocations } from '../services/autoRoomAllocation.js';
import { setRoomCategories } from '../services/roomAllotment.js';

const pooled = (overrides = {}) => ({
  id: 1, room_number: 'A1', floor: 1, capacity: 2, is_active: true, room_type_active: true,
  room_category: 'student', availability: 'available', occupants: [], ...overrides,
});

test('staff auto-allot fills staff rooms first, then empty student rooms, never rooms with students', () => {
  const staff = [1, 2, 3].map(id => ({ student_id: id, userName: `S${id}`, resident_type: 'staff' }));
  const rooms = [
    pooled({ id: 10, room_number: 'S1', occupants: [{ student_id: 9, resident_type: 'student' }] }),
    pooled({ id: 11, room_number: 'S2' }),
    pooled({ id: 20, room_number: 'T1', room_category: 'staff' }),
  ];
  const plan = planStaffAllocations({ staff, rooms, policy: { fill_strategy: 'sequential' } });
  const placed = plan.assignments.map(a => a.room_number).sort();
  assert.deepEqual(placed, ['S2', 'T1', 'T1']);
  assert.equal(plan.summary.assignedCount, 3);
  assert.equal(rooms[2].occupants.length, 0, 'the caller\'s rooms are not changed');
});

test('bulk category change skips rooms with students when making staff rooms and reports them', async () => {
  const rooms = [
    { id: 1, room_number: 'R1', room_category: 'student' },
    { id: 2, room_number: 'R2', room_category: 'student' },
    { id: 3, room_number: 'R3', room_category: 'staff' },
  ].map(room => Object.assign(room, { update: async change => Object.assign(room, change) }));
  const models = {
    HostelRoom: { findAll: async ({ where }) => rooms.filter(r => where.id.includes(r.id)) },
    RoomAllotment: {
      findAll: async ({ where }) => (where.room_id === 2
        ? [{ student_id: 7, AllotmentStudent: { userName: 'Arun', resident_type: 'student' } }]
        : []),
    },
    User: {},
  };
  const result = await setRoomCategories({ roomIds: [1, 2, 3, 99], value: 'staff', models });
  assert.deepEqual(result.changed, ['R1']);
  assert.deepEqual(result.unchanged, ['R3']);
  assert.deepEqual(result.skipped.map(s => s.room_number), [null, 'R2']);
  assert.match(result.skipped[1].reason, /Arun/);
  assert.equal(rooms[1].room_category, 'student');
  await assert.rejects(setRoomCategories({ roomIds: [], value: 'staff', models }), /Select at least one room/);
  await assert.rejects(setRoomCategories({ roomIds: [1], value: 'guest', models }), /student or staff/);
});
