import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareRoomNumbers,
  normalizeAllocationPolicy,
  normalizeDepartment,
} from '../../shared/roomAllocationRules.js';
import {
  allocateStudentRoom,
  bulkAutoAllocateRooms,
  evaluateRoomForStudent,
  isRoomInRange,
  orderStudentsForAllocation,
  resolveRoomRange,
  planAutoAllocations,
  selectBestRoomForStudent,
  transferStudentHostel,
  transferStudentRoom,
} from '../services/autoRoomAllocation.js';

const makeRoom = (overrides = {}) => ({
  id: 1,
  hostel_id: 10,
  room_number: '101',
  floor: 1,
  room_type_id: 1,
  room_type_name: '3-Sharing',
  room_type_active: true,
  capacity: 3,
  is_active: true,
  occupants: [],
  ...overrides,
});

test('normalizeDepartment and compareRoomNumbers handle whitespace and natural numeric sorting', () => {
  assert.equal(normalizeDepartment('  Computer   Science  '), 'Computer Science');
  assert.equal(normalizeDepartment('   '), null);
  assert.ok(compareRoomNumbers('102', '110') < 0);
  assert.ok(compareRoomNumbers('B-2', 'B-10') < 0);
});

test('normalizeAllocationPolicy merges hostel defaults with valid overrides and rejects invalid values', () => {
  const merged = normalizeAllocationPolicy(
    { department_rule: 'different_departments' },
    { room_allocation_strategy: 'spread_even', room_department_rule: 'any', room_batch_rule: 'same_batch', room_rule_enforcement: 'strict' }
  );
  assert.deepEqual(merged, {
    fill_strategy: 'spread_even',
    department_rule: 'different_departments',
    batch_rule: 'same_batch',
    rule_enforcement: 'strict',
  });
  assert.throws(() => normalizeAllocationPolicy({ department_rule: 'invalid' }), /Invalid department/);
  assert.throws(() => normalizeAllocationPolicy({ fill_strategy: 'random' }), /Invalid fill/);
});

test('different_departments rule avoids placing same-department students together (strict and prefer)', () => {
  const rooms = [
    makeRoom({ id: 1, room_number: '101', capacity: 2, occupants: [{ student_id: 1, department: 'CSE', session_id: 5 }] }),
    makeRoom({ id: 2, room_number: '102', capacity: 2, occupants: [{ student_id: 2, department: 'ECE', session_id: 5 }] }),
  ];

  // Incoming CSE student under strict different_departments must choose Room 102 (with ECE), never 101 (with CSE)
  const cseStudent = { student_id: 3, department: 'cse', session_id: 5 };
  const chosenStrict = selectBestRoomForStudent(
    rooms,
    cseStudent,
    { fill_strategy: 'fill_first', department_rule: 'different_departments', batch_rule: 'same_batch', rule_enforcement: 'strict' }
  );
  assert.equal(chosenStrict.room.id, 2);

  // If only Room 101 has space and it already has CSE: strict returns null, prefer falls back
  const onlyCseRoom = [rooms[0]];
  assert.equal(
    selectBestRoomForStudent(onlyCseRoom, cseStudent, { department_rule: 'different_departments', rule_enforcement: 'strict' }),
    null
  );
  const fallback = selectBestRoomForStudent(onlyCseRoom, cseStudent, { department_rule: 'different_departments', rule_enforcement: 'prefer' });
  assert.equal(fallback.room.id, 1);
  assert.equal(fallback.ruleCompliant, false);
});

test('same_department rule clusters students from the same department together', () => {
  const rooms = [
    makeRoom({ id: 1, room_number: '101', capacity: 3, occupants: [{ student_id: 1, department: 'ECE', session_id: 5 }] }),
    makeRoom({ id: 2, room_number: '102', capacity: 3, occupants: [{ student_id: 2, department: 'CSE', session_id: 5 }] }),
    makeRoom({ id: 3, room_number: '103', capacity: 3, occupants: [] }),
  ];

  const cseStudent = { student_id: 4, department: 'CSE', session_id: 5 };
  const chosen = selectBestRoomForStudent(rooms, cseStudent, {
    fill_strategy: 'fill_first',
    department_rule: 'same_department',
    batch_rule: 'same_batch',
    rule_enforcement: 'strict',
  });
  assert.equal(chosen.room.id, 2);

  // A MECH student must open empty Room 103 under strict same_department rather than joining ECE/CSE
  const mechStudent = { student_id: 5, department: 'MECH', session_id: 5 };
  const mechChoice = selectBestRoomForStudent(rooms, mechStudent, {
    fill_strategy: 'fill_first',
    department_rule: 'same_department',
    batch_rule: 'same_batch',
    rule_enforcement: 'strict',
  });
  assert.equal(mechChoice.room.id, 3);
});

test('orderStudentsForAllocation interleaves departments for different_departments and groups for same_department', () => {
  const students = [
    { student_id: 1, roll_number: '01', department: 'CSE', session_id: 1 },
    { student_id: 2, roll_number: '02', department: 'CSE', session_id: 1 },
    { student_id: 3, roll_number: '03', department: 'ECE', session_id: 1 },
    { student_id: 4, roll_number: '04', department: 'ECE', session_id: 1 },
  ];

  const diverseOrder = orderStudentsForAllocation(students, { department_rule: 'different_departments' });
  assert.deepEqual(diverseOrder.map(s => s.department), ['CSE', 'ECE', 'CSE', 'ECE']);

  const groupedOrder = orderStudentsForAllocation(
    [students[0], students[2], students[1], students[3]],
    { department_rule: 'same_department' }
  );
  assert.deepEqual(groupedOrder.map(s => s.department), ['CSE', 'CSE', 'ECE', 'ECE']);
});

test('student allocation order decides who gets the last space while honoring room rules', () => {
  const rooms = [makeRoom({ id: 1, capacity: 2, occupants: [{ department: 'MECH', session_id: 1 }] })];
  const students = [
    { student_id: 1, userName: 'Alex', roll_number: 'R11', department: 'EEE', session_id: 1 },
    { student_id: 2, userName: 'Bala', roll_number: 'R10', department: 'CSE', session_id: 1 },
    { student_id: 3, userName: 'Charu', roll_number: 'R2', department: 'ECE', session_id: 1 },
    { student_id: 4, userName: 'Aaron', roll_number: 'R1', department: 'MECH', session_id: 1 },
  ];

  for (const [student_order, expectedId] of [['name', 1], ['department', 2], ['roll_number', 3]]) {
    const plan = planAutoAllocations({
      students,
      rooms,
      policy: { student_order, department_rule: 'different_departments', rule_enforcement: 'strict' },
    });
    assert.deepEqual(plan.assignments.map(student => student.student_id), [expectedId]);
    assert.equal(plan.unassigned.length, 3);
  }
});

test('department order groups students independently of roll order and room rules', () => {
  const students = [
    { student_id: 1, roll_number: 'R1', department: ' CSE ', session_id: 1 },
    { student_id: 2, roll_number: 'R10', department: 'Civil', session_id: 1 },
    { student_id: 3, roll_number: 'R2', department: 'civil', session_id: 1 },
    { student_id: 4, roll_number: 'R3', department: 'CSE', session_id: 1 },
    { student_id: 5, roll_number: 'R0', session_id: 1 },
  ];
  const rooms = [makeRoom({ capacity: 2 }), makeRoom({ id: 2, capacity: 2 })];
  const policy = { student_order: 'roll_number', department_rule: 'same_department', rule_enforcement: 'strict' };
  const plan = department_order => planAutoAllocations({ students, rooms, policy: { ...policy, department_order } });

  assert.deepEqual(plan('alphabetical').assignments.map(student => student.student_id), [3, 2, 1, 4]);
  assert.deepEqual(plan('reverse_alphabetical').assignments.map(student => student.student_id), [1, 4, 3, 2]);

  const randomPlan = plan('random');
  assert.match(randomPlan.policy.department_order_seed, /^[a-f0-9]{32}$/);
  assert.equal(randomPlan.unassigned[0].student_id, 5);
  assert.deepEqual(planAutoAllocations({ students, rooms, policy: randomPlan.policy }), randomPlan);
});

test('planAutoAllocations distributes diverse departments into shared rooms without conflict', () => {
  const rooms = [
    makeRoom({ id: 1, room_number: '201', capacity: 2 }),
    makeRoom({ id: 2, room_number: '202', capacity: 2 }),
  ];
  const students = [
    { student_id: 11, userName: 'A1', roll_number: '1', department: 'CSE', session_id: 1 },
    { student_id: 12, userName: 'A2', roll_number: '2', department: 'CSE', session_id: 1 },
    { student_id: 13, userName: 'B1', roll_number: '3', department: 'ECE', session_id: 1 },
    { student_id: 14, userName: 'B2', roll_number: '4', department: 'ECE', session_id: 1 },
  ];

  const plan = planAutoAllocations({
    students,
    rooms,
    policy: {
      fill_strategy: 'fill_first',
      department_rule: 'different_departments',
      batch_rule: 'same_batch',
      rule_enforcement: 'strict',
    },
  });

  assert.equal(plan.summary.assignedCount, 4);
  assert.equal(plan.summary.unassignedCount, 0);
  const byRoom = new Map();
  for (const a of plan.assignments) {
    if (!byRoom.has(a.room_number)) byRoom.set(a.room_number, []);
    byRoom.get(a.room_number).push(a.department);
  }
  assert.deepEqual(byRoom.get('201').sort(), ['CSE', 'ECE']);
  assert.deepEqual(byRoom.get('202').sort(), ['CSE', 'ECE']);
});

test('fill_strategy supports fill_first, spread_even, and sequential, and excludes transfer source room', () => {
  const rooms = [
    makeRoom({ id: 1, room_number: '101', floor: 1, capacity: 3, occupants: [{ student_id: 1, department: 'CSE', session_id: 1 }] }),
    makeRoom({ id: 2, room_number: '102', floor: 1, capacity: 3, occupants: [] }),
    makeRoom({ id: 3, room_number: '103', floor: 1, capacity: 3, occupants: [{ student_id: 2, department: 'ECE', session_id: 1 }, { student_id: 3, department: 'MECH', session_id: 1 }] }),
  ];
  const incoming = { student_id: 9, department: 'IT', session_id: 1 };

  assert.equal(
    selectBestRoomForStudent(rooms, incoming, { fill_strategy: 'fill_first', department_rule: 'any', batch_rule: 'any' }).room.id,
    3
  );
  assert.equal(
    selectBestRoomForStudent(rooms, incoming, { fill_strategy: 'spread_even', department_rule: 'any', batch_rule: 'any' }).room.id,
    2
  );
  assert.equal(
    selectBestRoomForStudent(rooms, incoming, { fill_strategy: 'sequential', department_rule: 'any', batch_rule: 'any' }).room.id,
    1
  );
  assert.equal(
    selectBestRoomForStudent(rooms, incoming, { fill_strategy: 'sequential', department_rule: 'any', batch_rule: 'any' }, { excludeRoomIds: [1] }).room.id,
    2
  );
});

test('evaluateRoomForStudent skips inactive rooms, inactive room types, and full rooms', () => {
  const student = { student_id: 1, department: 'CSE', session_id: 1 };
  assert.equal(evaluateRoomForStudent(makeRoom({ is_active: false }), student), null);
  assert.equal(evaluateRoomForStudent(makeRoom({ room_type_active: false }), student), null);
  assert.equal(evaluateRoomForStudent(makeRoom({ capacity: 1, occupants: [{ student_id: 2 }] }), student), null);
});

test('allocateStudentRoom and transferStudentRoom update occupancy_count, is_occupied, and cancel pending requests', async () => {
  const createdAllotments = [];
  const roomUpdates = [];
  const allotmentUpdates = [];
  const cancelledRequests = [];

  const room1 = {
    id: 101,
    hostel_id: 1,
    room_number: 'A-1',
    floor: 1,
    room_type_id: 5,
    is_active: true,
    occupancy_count: 1,
    RoomType: { id: 5, name: 'Twin', capacity: 2, is_active: true },
    async update(values) { roomUpdates.push({ id: this.id, values }); },
  };
  const room2 = {
    id: 102,
    hostel_id: 1,
    room_number: 'A-2',
    floor: 1,
    room_type_id: 5,
    is_active: true,
    occupancy_count: 0,
    RoomType: { id: 5, name: 'Twin', capacity: 2, is_active: true },
    async update(values) { roomUpdates.push({ id: this.id, values }); },
  };

  let activeOnStudent = [];
  let activeAllotmentRows = [
    { room_id: 101, student_id: 77, AllotmentStudent: { userId: 77, department_name: 'CSE', tbl_Enrollment: [{ session_id: 9, department: 'CSE' }] } },
  ];

  const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
  const fakeModels = {
    sequelize: { async transaction(cb) { return cb(fakeTx); } },
    Role: { async findAll() { return [{ roleId: 3 }]; } },
    Hostel: {
      async findByPk(id) {
        return {
          id,
          name: 'Hostel One',
          is_active: true,
          room_allocation_strategy: 'fill_first',
          room_department_rule: 'different_departments',
          room_batch_rule: 'same_batch',
          room_rule_enforcement: 'strict',
        };
      },
    },
    User: {
      async findByPk(id) { return { userId: id, userName: 'Student X', roll_number: '2410', department_name: 'ECE' }; },
      async findOne() { return { userId: 88, userName: 'Student X', roll_number: '2410', hostel_id: 1, department_name: 'ECE' }; },
    },
    Enrollment: {
      async findOne() { return { id: 1, student_id: 88, hostel_id: 1, session_id: 9, department: 'ECE' }; },
    },
    Session: {
      async findByPk() { return { id: 9, default_room_type_id: null }; },
    },
    HostelRoom: {
      async findAll() { return [room1, room2]; },
    },
    RoomAllotment: {
      async findAll(opts) {
        if (opts?.where?.student_id === 88) return activeOnStudent;
        return activeAllotmentRows;
      },
      async count({ where }) {
        return activeAllotmentRows.filter(a => a.room_id === where.room_id).length;
      },
      async create(payload) {
        createdAllotments.push(payload);
        activeAllotmentRows.push({ room_id: payload.room_id, student_id: payload.student_id, AllotmentStudent: { userId: payload.student_id, department_name: 'ECE', tbl_Enrollment: [{ session_id: 9, department: 'ECE' }] } });
        activeOnStudent = [{ id: 500, student_id: payload.student_id, room_id: payload.room_id, HostelRoom: room1 }];
      },
      async update(values, whereOpts) {
        allotmentUpdates.push({ values, whereOpts });
        activeAllotmentRows = activeAllotmentRows.filter(a => a.student_id !== 88);
        activeOnStudent = [];
      },
    },
    RoomRequest: {
      async update(values, opts) { cancelledRequests.push({ values, opts }); },
    },
  };

  // 1. Auto-allocate incoming ECE student -> joins CSE student in Room 101
  const allocated = await allocateStudentRoom({
    studentId: 88,
    hostelId: 1,
    sessionId: 9,
    department: 'ECE',
    allocationSource: 'auto_enroll',
    actorId: 1,
    models: fakeModels,
  });
  assert.equal(allocated.status, 'allotted');
  assert.equal(allocated.room_number, 'A-1');
  assert.equal(createdAllotments[0].allocation_source, 'auto_enroll');
  assert.deepEqual(roomUpdates[0], { id: 101, values: { occupancy_count: 2, is_occupied: true } });
  assert.equal(cancelledRequests.length, 1);

  // 2. Transfer student automatically -> excludes Room 101, picks Room 102
  const transferred = await transferStudentRoom({
    studentId: 88,
    hostelId: 1,
    autoAllocate: true,
    actorId: 1,
    models: fakeModels,
  });
  assert.equal(transferred.previousRoom.room_id, 101);
  assert.equal(transferred.newRoom.room_number, 'A-2');
  assert.equal(allotmentUpdates.length, 1);
  assert.equal(allotmentUpdates[0].values.is_active, false);
  assert.equal(createdAllotments[1].allocation_source, 'room_transfer');
});

test('transferStudentHostel moves student to target hostel and auto-allocates room', async () => {
  const userUpdates = [];
  const enrollmentUpdates = [];
  const createdAllotments = [];
  const roomUpdates = [];

  const sourceRoom = {
    id: 11,
    hostel_id: 1,
    room_number: '101',
    async update(values) { roomUpdates.push({ id: this.id, values }); },
  };
  const destRoom = {
    id: 22,
    hostel_id: 2,
    room_number: '201',
    floor: 2,
    room_type_id: 8,
    is_active: true,
    RoomType: { id: 8, name: 'Double', capacity: 2, is_active: true },
    async update(values) { roomUpdates.push({ id: this.id, values }); },
  };

  let activeStudentAllotments = [{ id: 91, student_id: 45, room_id: 11, HostelRoom: sourceRoom }];
  const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
  const fakeModels = {
    sequelize: { async transaction(cb) { return cb(fakeTx); } },
    Role: { async findAll() { return [{ roleId: 3 }]; } },
    Hostel: {
      async findAll() {
        return [
          { id: 1, name: 'Hostel A', is_active: true },
          { id: 2, name: 'Hostel B', is_active: true, auto_allocate_on_transfer: true, room_allocation_strategy: 'fill_first', room_department_rule: 'any', room_batch_rule: 'same_batch', room_rule_enforcement: 'prefer' },
        ];
      },
      async findByPk(id) {
        return { id, name: 'Hostel B', is_active: true, auto_allocate_on_transfer: true, room_allocation_strategy: 'fill_first', room_department_rule: 'any', room_batch_rule: 'same_batch', room_rule_enforcement: 'prefer' };
      },
    },
    User: {
      async findOne() {
        return {
          userId: 45, userName: 'Kavya', roll_number: '24109', gender: 'female', hostel_id: 1, department_name: 'CSE',
          async update(v) { userUpdates.push(v); },
        };
      },
      async findByPk() {
        return { userId: 45, userName: 'Kavya', roll_number: '24109', department_name: 'CSE' };
      },
    },
    Enrollment: {
      async findOne() {
        return {
          id: 30, student_id: 45, hostel_id: 1, session_id: 4, erp_batch_year: 2024, department: 'CSE',
          async update(v) { enrollmentUpdates.push(v); },
        };
      },
    },
    Session: {
      async findOne() { return { id: 7, name: '2024-2028-B' }; },
      async findByPk() { return { id: 7, default_room_type_id: null }; },
    },
    HostelRoom: {
      async findAll({ where }) {
        if (where?.hostel_id === 2) return [destRoom];
        return [sourceRoom];
      },
    },
    RoomAllotment: {
      async findAll(opts) {
        if (opts?.where?.student_id === 45) return activeStudentAllotments;
        return [];
      },
      async count() { return 0; },
      async update() { activeStudentAllotments = []; },
      async create(payload) { createdAllotments.push(payload); },
    },
    RoomRequest: { async update() {} },
  };

  const result = await transferStudentHostel({
    studentId: 45,
    fromHostelId: 1,
    targetHostelId: 2,
    actorId: 99,
    models: fakeModels,
  });

  assert.equal(result.targetHostelId, 2);
  assert.equal(result.previousRoom, '101');
  assert.equal(result.newRoom.room_number, '201');
  assert.deepEqual(userUpdates, [{ hostel_id: 2 }]);
  assert.deepEqual(enrollmentUpdates, [{ hostel_id: 2, session_id: 7 }]);
  assert.equal(createdAllotments[0].allocation_source, 'hostel_transfer');
});

test('bulkAutoAllocateRooms dryRun previews without writing to DB', async () => {
  let createCalled = false;
  const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
  const fakeModels = {
    sequelize: { async transaction(cb) { return cb(fakeTx); } },
    Role: { async findAll() { return [{ roleId: 3 }]; } },
    Hostel: {
      async findByPk(id) {
        return { id, name: 'Hostel One', is_active: true, room_allocation_strategy: 'fill_first', room_department_rule: 'different_departments', room_batch_rule: 'same_batch', room_rule_enforcement: 'strict' };
      },
    },
    Enrollment: {
      async findAll() {
        return [
          { student_id: 1, session_id: 10, roll_number: '01', department: 'CSE', Student: { userId: 1, userName: 'S1', roll_number: '01', department_name: 'CSE' }, Session: { id: 10, name: '2024', default_room_type_id: null } },
          { student_id: 2, session_id: 10, roll_number: '02', department: 'ECE', Student: { userId: 2, userName: 'S2', roll_number: '02', department_name: 'ECE' }, Session: { id: 10, name: '2024', default_room_type_id: null } },
        ];
      },
    },
    HostelRoom: {
      async findAll() {
        return [{ id: 50, hostel_id: 1, room_number: '101', floor: 1, room_type_id: 2, is_active: true, RoomType: { id: 2, name: 'Double', capacity: 2, is_active: true } }];
      },
    },
    RoomAllotment: {
      async findAll() { return []; },
      async create() { createCalled = true; },
    },
  };

  const preview = await bulkAutoAllocateRooms({ hostelId: 1, dryRun: true, models: fakeModels });
  assert.equal(createCalled, false);
  assert.equal(preview.summary.assignedCount, 2);
  assert.deepEqual(preview.assignments.map(a => a.room_number), ['101', '101']);
});

test('room range starts at the start room, moves to higher floors and never goes below it', () => {
  const rooms = [
    makeRoom({ id: 1, room_number: 'G01', floor: 0, capacity: 2 }),
    makeRoom({ id: 2, room_number: 'S100', floor: 1, capacity: 2 }),
    makeRoom({ id: 3, room_number: 'S101', floor: 1, capacity: 2 }),
    makeRoom({ id: 4, room_number: 'S102', floor: 1, capacity: 2 }),
    makeRoom({ id: 5, room_number: 'S201', floor: 2, capacity: 2 }),
    makeRoom({ id: 6, room_number: 'X1', floor: null, capacity: 2 }),
  ];
  const roomRange = resolveRoomRange(rooms, { startRoomId: 3 });
  assert.deepEqual(rooms.filter(r => isRoomInRange(r, roomRange)).map(r => r.room_number), ['S101', 'S102', 'S201']);

  const students = Array.from({ length: 6 }, (_, i) => ({ student_id: 100 + i, session_id: 5, department: 'CSE', roll_number: String(i) }));
  const plan = planAutoAllocations({ students, rooms, policy: { fill_strategy: 'sequential' }, options: { roomRange } });
  assert.deepEqual(plan.assignments.map(a => a.room_number), ['S101', 'S101', 'S102', 'S102', 'S201', 'S201']);
  assert.equal(plan.unassigned.length, 0);
});

test('room range respects the end room and explains students who do not fit', () => {
  const rooms = [
    makeRoom({ id: 1, room_number: 'G01', floor: 0, capacity: 2 }),
    makeRoom({ id: 3, room_number: 'S101', floor: 1, capacity: 1 }),
    makeRoom({ id: 4, room_number: 'S102', floor: 1, capacity: 1 }),
    makeRoom({ id: 5, room_number: 'S201', floor: 2, capacity: 1 }),
  ];
  const roomRange = resolveRoomRange(rooms, { startRoomId: 3, endRoomId: 4 });
  const students = [1, 2, 3].map(id => ({ student_id: id, session_id: 5, department: 'CSE' }));
  const plan = planAutoAllocations({ students, rooms, policy: { fill_strategy: 'sequential', rule_enforcement: 'prefer' }, options: { roomRange } });
  assert.deepEqual(plan.assignments.map(a => a.room_number), ['S101', 'S102']);
  assert.equal(plan.unassigned.length, 1);
  assert.equal(plan.unassigned[0].reason, 'No available beds from room S101 to S102.');
  assert.equal(evaluateRoomForStudent(rooms[0], students[0], {}, { roomRange }), null);
});

test('resolveRoomRange rejects unknown rooms, rooms without a floor and reversed ranges', () => {
  const rooms = [
    makeRoom({ id: 3, room_number: 'S101', floor: 1 }),
    makeRoom({ id: 5, room_number: 'S201', floor: 2 }),
    makeRoom({ id: 6, room_number: 'X1', floor: null }),
  ];
  assert.equal(resolveRoomRange(rooms, {}), null);
  assert.throws(() => resolveRoomRange(rooms, { startRoomId: 99 }), /not an active room/);
  assert.throws(() => resolveRoomRange(rooms, { startRoomId: 6 }), /no floor set/);
  assert.throws(() => resolveRoomRange(rooms, { startRoomId: 5, endRoomId: 3 }), /must come after/);
});

test('range endpoints exclude unavailable rooms and allow staff rooms only in staff mode', () => {
  const rooms = [
    { id: 1, floor: 0, room_number: '101' },
    { id: 2, floor: 0, room_number: '102', room_category: 'staff' },
    { id: 3, floor: 0, room_number: '103', availability: 'unavailable' },
  ];
  assert.throws(() => resolveRoomRange(rooms, { startRoomId: 2 }), { status: 400 });
  assert.throws(() => resolveRoomRange(rooms, { startRoomId: 1, endRoomId: 3 }), { status: 400 });
  assert.equal(resolveRoomRange(rooms, { residentType: 'staff', startRoomId: 2 }).start.id, 2);
  assert.throws(() => resolveRoomRange(rooms, { residentType: 'staff', startRoomId: 3 }), { status: 400 });
});
