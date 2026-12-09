import test from 'node:test';
import assert from 'node:assert/strict';
import { markRoomAvailable, markRoomUnavailable, planRelocation } from '../services/roomAvailability.js';
import { getRoomOccupancySummary } from '../services/roomOccupancy.js';

const poolRoom = (overrides = {}) => ({
  id: 1, room_number: 'A1', floor: 1, capacity: 2, is_active: true, room_type_active: true,
  room_category: 'student', availability: 'available', occupants: [], ...overrides,
});

test('relocation sends staff to staff rooms first and keeps students out of staff rooms', () => {
  const occupants = [
    { student_id: 1, userName: 'Ravi', resident_type: 'staff' },
    { student_id: 2, userName: 'Arun', resident_type: 'student', session_id: 5 },
    { student_id: 3, userName: 'Bala', resident_type: 'student', session_id: 5 },
  ];
  const rooms = [
    poolRoom({ id: 10, room_number: 'S1', room_category: 'student' }),
    poolRoom({ id: 20, room_number: 'T1', room_category: 'staff' }),
  ];
  const plan = planRelocation({ occupants, rooms, policy: { fill_strategy: 'sequential' } });
  const roomOf = id => plan.assignments.find(a => a.student_id === id)?.room_number;
  assert.equal(roomOf(1), 'T1');
  assert.equal(roomOf(2), 'S1');
  assert.equal(roomOf(3), 'S1');
  assert.equal(plan.unassigned.length, 0);
});

test('relocation lets staff use an empty student room when staff rooms are full, but never a room with students', () => {
  const occupants = [{ student_id: 1, userName: 'Ravi', resident_type: 'staff' }];
  const plan = planRelocation({
    occupants,
    rooms: [
      poolRoom({ id: 20, room_number: 'T1', room_category: 'staff', capacity: 1, occupants: [{ student_id: 9, resident_type: 'staff' }] }),
      poolRoom({ id: 10, room_number: 'S1', occupants: [{ student_id: 8, resident_type: 'student' }] }),
      poolRoom({ id: 11, room_number: 'S2' }),
    ],
    policy: { fill_strategy: 'sequential' },
  });
  assert.equal(plan.assignments[0].room_number, 'S2');
});

test('relocation reports people with no free bed', () => {
  const plan = planRelocation({
    occupants: [{ student_id: 2, userName: 'Arun', resident_type: 'student' }],
    rooms: [poolRoom({ room_category: 'staff' }), poolRoom({ id: 2, availability: 'unavailable' })],
    policy: {},
  });
  assert.equal(plan.assignments.length, 0);
  assert.equal(plan.unassigned[0].student_id, 2);
  assert.match(plan.unassigned[0].reason, /No available beds in student rooms/);
});

const residents = (count, resident_type = 'student') => Array.from({ length: count }, (_, index) => ({
  student_id: index + 1, userName: `Resident ${index + 1}`, resident_type, session_id: 5,
}));

test('relocation keeps a group together even when the fill strategy would spread it out', () => {
  const occupants = residents(3);
  const rooms = [
    poolRoom({ id: 1, capacity: 2 }),
    poolRoom({ id: 2, capacity: 4, occupants: [{ student_id: 50, session_id: 5, resident_type: 'student' }] }),
    poolRoom({ id: 3, capacity: 4, availability: 'unavailable' }),
  ];
  const plan = planRelocation({ occupants, rooms, policy: { fill_strategy: 'spread_even' } });
  assert.deepEqual(plan.assignments.map(item => item.room_id), [2, 2, 2]);
  assert.deepEqual(plan.unassigned, []);
  assert.equal(rooms[1].occupants.length, 1, 'the preview leaves the input room pool unchanged');
});

test('relocation splits the group when room capacity or strict placement rules prevent a shared room', () => {
  const rooms = [poolRoom({ id: 1, capacity: 2 }), poolRoom({ id: 2, capacity: 2 })];
  const splitByCapacity = planRelocation({ occupants: residents(3), rooms, policy: { fill_strategy: 'sequential' } });
  assert.deepEqual(splitByCapacity.assignments.map(item => item.room_id), [1, 1, 2]);
  assert.deepEqual(splitByCapacity.unassigned, []);
  const sameDepartment = residents(2).map(person => ({ ...person, department: 'CSE' }));
  const splitByRule = planRelocation({
    occupants: sameDepartment, rooms, policy: { department_rule: 'different_departments', rule_enforcement: 'strict' },
  });
  assert.deepEqual(splitByRule.assignments.map(item => item.room_id), [1, 2]);
  assert.deepEqual(splitByRule.unassigned, []);
});

test('staff relocation prefers a single staff room and uses a student room if it can keep the group together', () => {
  const occupants = residents(3, 'staff');
  const rooms = [
    poolRoom({ id: 1, capacity: 3 }),
    poolRoom({ id: 2, room_category: 'staff', capacity: 1 }),
    poolRoom({ id: 3, room_category: 'staff', capacity: 3 }),
  ];
  const staffRoomPlan = planRelocation({ occupants, rooms, policy: {} });
  assert.deepEqual(staffRoomPlan.assignments.map(item => item.room_id), [3, 3, 3]);
  const fallbackPlan = planRelocation({ occupants, rooms: rooms.slice(0, 2), policy: {} });
  assert.deepEqual(fallbackPlan.assignments.map(item => item.room_id), [1, 1, 1]);
  assert.ok(fallbackPlan.assignments.every(item => item.resident_type === 'staff'));
  assert.deepEqual(fallbackPlan.unassigned, []);
});

function fakeModels({ room, occupants = [] }) {
  const writes = [];
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const roomRecord = {
    ...room,
    update: async data => { Object.assign(roomRecord, data); writes.push(['room', data]); },
  };
  const models = {
    HostelRoom: { findOne: async ({ where }) => (Number(where.id) === roomRecord.id && (!where.hostel_id || where.hostel_id === roomRecord.hostel_id) ? roomRecord : null) },
    RoomType: {},
    User: {},
    RoomAllotment: {
      findAll: async () => occupants.map((o, i) => ({ id: 500 + i, student_id: o.student_id, AllotmentStudent: { userName: o.userName, resident_type: o.resident_type } })),
      update: async data => writes.push(['allotments', data]),
      create: async data => writes.push(['allot', data]),
    },
    Enrollment: { findAll: async () => [] },
    RoomRequest: { update: async (data, { where }) => writes.push(['requests', data, where]) },
    RoomAvailabilityLog: { create: async data => writes.push(['log', data]) },
  };
  return { models, transaction, writes, roomRecord };
}

const today = new Date('2026-12-10T08:00:00Z');

test('marking an empty room unavailable records the reason, cancels pending requests and logs it', async () => {
  const { models, transaction, writes, roomRecord } = fakeModels({ room: { id: 7, hostel_id: 2, room_number: 'B2', availability: 'available' } });
  const result = await markRoomUnavailable({
    roomId: 7, hostelId: 2, reason: '  Ceiling   leak ', expectedAvailableOn: '2026-12-20', actorId: 4, transaction, models, today,
  });
  assert.equal(roomRecord.availability, 'unavailable');
  assert.equal(roomRecord.unavailable_reason, 'Ceiling leak');
  assert.equal(roomRecord.expected_available_on, '2026-12-20');
  assert.equal(result.handling, 'none');
  assert.deepEqual(writes.find(w => w[0] === 'requests').slice(1), [{ status: 'cancelled' }, { room_id: 7, status: 'pending' }]);
  assert.deepEqual(writes.find(w => w[0] === 'log')[1], {
    room_id: 7, hostel_id: 2, availability: 'unavailable', reason: 'Ceiling leak',
    expected_available_on: '2026-12-20', occupant_handling: 'none', changed_by: 4,
  });
});

test('an occupied room needs a move-or-keep choice; a preview without it just lists the occupants', async () => {
  const occupants = [{ student_id: 1, userName: 'Arun', resident_type: 'student' }];
  let setup = fakeModels({ room: { id: 7, hostel_id: 2, room_number: 'B2' }, occupants });
  await assert.rejects(
    markRoomUnavailable({ roomId: 7, hostelId: 2, reason: 'Leak', transaction: setup.transaction, models: setup.models, today }),
    /has 1 occupant\(s\)\. Choose to move them now or keep them/
  );
  assert.deepEqual(setup.writes, []);

  setup = fakeModels({ room: { id: 7, hostel_id: 2, room_number: 'B2' }, occupants });
  const look = await markRoomUnavailable({ roomId: 7, hostelId: 2, dryRun: true, transaction: setup.transaction, models: setup.models, today });
  assert.equal(look.occupants[0].userName, 'Arun');
  assert.equal(look.handling, null);
  assert.deepEqual(setup.writes, []);

  setup = fakeModels({ room: { id: 7, hostel_id: 2, room_number: 'B2' }, occupants });
  const kept = await markRoomUnavailable({ roomId: 7, hostelId: 2, reason: 'Leak', occupantHandling: 'keep', transaction: setup.transaction, models: setup.models, today });
  assert.equal(kept.handling, 'keep');
  assert.equal(setup.writes.some(w => w[0] === 'allotments'), false, 'kept occupants keep their allotments');
  assert.equal(setup.writes.find(w => w[0] === 'log')[1].occupant_handling, 'kept');
});

test('validation: reason required, no past return date, warden scope, no double marking', async () => {
  const run = (overrides) => {
    const { models, transaction } = fakeModels({ room: { id: 7, hostel_id: 2, room_number: 'B2', ...(overrides.room || {}) } });
    return markRoomUnavailable({ roomId: 7, hostelId: 2, reason: 'Leak', transaction, models, today, ...overrides.args });
  };
  await assert.rejects(run({ args: { reason: '  ' } }), /Give a reason/);
  await assert.rejects(run({ args: { expectedAvailableOn: '2026-12-01' } }), /cannot be in the past/);
  await assert.rejects(run({ args: { hostelId: 3 } }), /Room not found/);
  await assert.rejects(run({ room: { availability: 'unavailable' } }), /already unavailable/);
});

test('making a room available clears the reason and logs it', async () => {
  const { models, transaction, writes, roomRecord } = fakeModels({
    room: { id: 7, hostel_id: 2, room_number: 'B2', availability: 'unavailable', unavailable_reason: 'Leak' },
  });
  await markRoomAvailable({ roomId: 7, hostelId: 2, actorId: 4, transaction, models });
  assert.equal(roomRecord.availability, 'available');
  assert.equal(roomRecord.unavailable_reason, null);
  assert.equal(writes.find(w => w[0] === 'log')[1].availability, 'available');
  await assert.rejects(markRoomAvailable({ roomId: 7, hostelId: 2, transaction, models }), /already available/);
});

test('occupancy counts give unavailable rooms their own status and no free beds', async () => {
  const rooms = [
    { id: 1, hostel_id: 1, occupancy_count: 0, is_occupied: false, availability: 'available', RoomType: { capacity: 2 } },
    { id: 2, hostel_id: 1, occupancy_count: 0, is_occupied: false, availability: 'unavailable', RoomType: { capacity: 3 } },
    { id: 3, hostel_id: 1, occupancy_count: 1, is_occupied: true, availability: 'unavailable', RoomType: { capacity: 2 } },
  ];
  const summary = await getRoomOccupancySummary({ HostelRoom: { findAll: async () => rooms }, RoomType: {} });
  assert.equal(summary.totalRooms, 3);
  assert.equal(summary.emptyRooms, 1);
  assert.equal(summary.unavailableRooms, 2);
  assert.equal(summary.unavailableBeds, 4);
  assert.equal(summary.availableBeds, 2);
  assert.equal(summary.roomsWithVacancy, 1);
});

test('moving occupants frees the room, re-allots them and updates both room counts', async () => {
  const writes = [];
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const record = (data, label) => ({ ...data, update: async change => { Object.assign(record.cache[label], change); writes.push([label, change]); } });
  record.cache = {};
  const broken = record.cache.B2 = record({ id: 7, hostel_id: 2, room_number: 'B2', availability: 'available', is_active: true }, 'B2');
  const target = record.cache.S1 = record({ id: 10, hostel_id: 2, room_number: 'S1', floor: 1, room_type_id: 1, is_active: true,
    room_category: 'student', availability: 'available', RoomType: { name: 'Double', capacity: 2, is_active: true } }, 'S1');
  const models = {
    HostelRoom: {
      findOne: async () => broken,
      findAll: async () => [broken, target].map(r => ({ ...r, RoomType: r.RoomType || { capacity: 2, is_active: true } })).map((plain, i) => Object.assign(plain, { update: [broken, target][i].update })),
    },
    RoomType: {},
    User: {},
    Enrollment: { findAll: async () => [] },
    Hostel: { findByPk: async () => ({ id: 2, room_allocation_strategy: 'sequential' }) },
    RoomAllotment: {
      findAll: async ({ where }) => (typeof where.room_id === 'number'
        ? [{ id: 501, student_id: 1, AllotmentStudent: { userName: 'Arun', resident_type: 'student' } }]
        : []),
      update: async (data, { where }) => writes.push(['allotments', data.is_active, where]),
      create: async data => writes.push(['allot', data.student_id, data.room_id, data.allocation_source]),
    },
    RoomRequest: { update: async () => {} },
    RoomAvailabilityLog: { create: async data => writes.push(['log', data.occupant_handling]) },
  };
  const result = await markRoomUnavailable({
    roomId: 7, hostelId: 2, reason: 'Leak', occupantHandling: 'move', transaction, models, today,
  });
  assert.deepEqual(result.moves.map(m => [m.userName, m.room_number]), [['Arun', 'S1']]);
  assert.deepEqual(writes.filter(w => w[0] === 'allot'), [['allot', 1, 10, 'room_unavailable']]);
  assert.equal(writes.find(w => w[0] === 'allotments')[1], false);
  assert.deepEqual(writes.filter(w => w[0] === 'S1'), [['S1', { occupancy_count: 1, is_occupied: true }]]);
  assert.ok(writes.some(w => w[0] === 'B2' && w[1].occupancy_count === 0));
  assert.deepEqual(writes.at(-1), ['log', 'moved']);
});
