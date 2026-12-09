import test from 'node:test';
import assert from 'node:assert/strict';
import { assignStudentsToRoom, unassignStudentFromRoom } from '../services/roomAllotment.js';

function createModels({
  room = { id: 10, hostel_id: 2, room_number: 'A-101', occupancy_count: 0, is_active: true, RoomType: { id: 4, name: 'Double', capacity: 2 } },
  currentAllotments = [],
  students = [{ userId: 21, userName: 'Arun', hostel_id: 2 }],
  existingAllotments = [],
  activeAfterUnassign = 0,
  targetAllotment = null,
} = {}) {
  const writes = [];
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const roomRecord = room
    ? {
        ...room,
        update: async (data, options) => {
          assert.equal(options.transaction, transaction);
          writes.push({ model: 'HostelRoom.update', data });
        },
      }
    : null;

  const allotmentRecord = targetAllotment
    ? {
        ...targetAllotment,
        update: async (data, options) => {
          assert.equal(options.transaction, transaction);
          writes.push({ model: 'RoomAllotment.update', data });
        },
      }
    : null;

  const models = {
    sequelize: {
      transaction: async callback => callback(transaction),
    },
    Role: {
      findAll: async () => [{ roleId: 3 }],
    },
    HostelRoom: {
      findOne: async ({ lock }) => {
        assert.equal(lock, 'UPDATE');
        return roomRecord;
      },
    },
    User: {
      findAll: async ({ lock }) => {
        assert.equal(lock, 'UPDATE');
        return students;
      },
    },
    RoomAllotment: {
      findAll: async ({ where, lock, include }) => {
        // Occupant resident-type lookup for the staff/student room rule (read-only, room already locked).
        if (include) return currentAllotments.map(a => ({ ...a, AllotmentStudent: { userId: a.student_id, resident_type: a.resident_type || 'student' } }));
        assert.equal(lock, 'UPDATE');
        if (Object.hasOwn(where, 'room_id')) return currentAllotments;
        return existingAllotments;
      },
      findOne: async ({ lock }) => {
        assert.equal(lock, 'UPDATE');
        return allotmentRecord;
      },
      create: async (data, options) => {
        assert.equal(options.transaction, transaction);
        writes.push({ model: 'RoomAllotment.create', data });
        return data;
      },
      count: async () => activeAfterUnassign,
    },
    RoomRequest: {
      update: async (data, options) => {
        assert.equal(options.transaction, transaction);
        writes.push({ model: 'RoomRequest.update', data, where: options.where });
        return [1];
      },
    },
  };

  return { models, writes };
}

test('an allotment scoped to a warden hostel cannot select a room in another hostel', async () => {
  const { models, writes } = createModels();
  models.HostelRoom.findOne = async ({ where, include }) => {
    assert.deepEqual(where, { id: 10, is_active: true, hostel_id: 3 });
    assert.deepEqual(include[0].where, { is_active: true });
    return null;
  };
  await assert.rejects(assignStudentsToRoom({
    roomId: 10, studentIds: [21], hostelId: 3, actorId: 100, models,
  }), { status: 404 });
  assert.deepEqual(writes, []);
});

test('assignStudentsToRoom assigns eligible students, cancels pending requests, and updates occupancy', async () => {
  const { models, writes } = createModels({
    students: [
      { userId: 21, userName: 'Arun', hostel_id: 2 },
      { userId: 22, userName: 'Bala', hostel_id: 2 },
    ],
  });

  const result = await assignStudentsToRoom({ roomId: 10, studentIds: [22, 21, 21], models });
  assert.deepEqual(result, {
    room_id: 10,
    room_number: 'A-101',
    assigned_count: 2,
    occupancy_count: 2,
    capacity: 2,
  });

  const created = writes.filter(entry => entry.model === 'RoomAllotment.create').map(entry => entry.data);
  assert.equal(created.length, 2);
  assert.deepEqual(created.map(entry => entry.student_id), [21, 22]);
  assert.ok(created.every(entry => entry.room_id === 10 && entry.is_active === true));
  assert.ok(writes.some(entry => entry.model === 'RoomRequest.update' && entry.data.status === 'cancelled'));
  assert.ok(writes.some(entry => entry.model === 'HostelRoom.update' && entry.data.occupancy_count === 2 && entry.data.is_occupied === true));
});

test('assignStudentsToRoom rejects missing rooms, over-capacity requests, wrong hostel, and existing allotments', async () => {
  const missingRoom = createModels({ room: null });
  await assert.rejects(assignStudentsToRoom({ roomId: 10, studentIds: [21], models: missingRoom.models }), /Active room not found/);

  const fullRoom = createModels({
    room: { id: 10, hostel_id: 2, room_number: 'A-101', occupancy_count: 2, is_active: true, RoomType: { capacity: 2 } },
    currentAllotments: [{ id: 1, student_id: 99 }, { id: 2, student_id: 98 }],
  });
  await assert.rejects(assignStudentsToRoom({ roomId: 10, studentIds: [21], models: fullRoom.models }), /already at full capacity/);

  const exceedsBeds = createModels({
    room: { id: 10, hostel_id: 2, room_number: 'A-101', occupancy_count: 1, is_active: true, RoomType: { capacity: 2 } },
    currentAllotments: [{ id: 1, student_id: 99 }],
    students: [{ userId: 21, userName: 'Arun', hostel_id: 2 }, { userId: 22, userName: 'Bala', hostel_id: 2 }],
  });
  await assert.rejects(assignStudentsToRoom({ roomId: 10, studentIds: [21, 22], models: exceedsBeds.models }), /Only 1 bed available/);

  const wrongHostel = createModels({
    students: [{ userId: 21, userName: 'Arun', hostel_id: 9 }],
  });
  await assert.rejects(assignStudentsToRoom({ roomId: 10, studentIds: [21], models: wrongHostel.models }), /does not belong to this room's hostel/);

  const alreadyAllotted = createModels({
    existingAllotments: [{ id: 5, student_id: 21 }],
  });
  await assert.rejects(assignStudentsToRoom({ roomId: 10, studentIds: [21], models: alreadyAllotted.models }), /already has an active room allotment/);
});

test('unassignStudentFromRoom ends allotment and recalculates room occupancy', async () => {
  const { models, writes } = createModels({
    targetAllotment: { id: 55, room_id: 10, student_id: 21, is_active: true },
    activeAfterUnassign: 0,
  });

  const result = await unassignStudentFromRoom({ roomId: 10, studentId: 21, models });
  assert.deepEqual(result, { room_id: 10, student_id: 21, occupancy_count: 0 });
  assert.ok(writes.some(entry => entry.model === 'RoomAllotment.update' && entry.data.is_active === false && entry.data.vacation_date instanceof Date));
  assert.ok(writes.some(entry => entry.model === 'HostelRoom.update' && entry.data.occupancy_count === 0 && entry.data.is_occupied === false));
});
