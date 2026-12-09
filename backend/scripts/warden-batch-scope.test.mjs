import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import { Enrollment, Hostel, RoomAllotment, RoomRequest, Session, User } from '../models/index.js';
import { transferBatchToHostel, vacateStudents } from '../services/wardenBatchActions.js';

const transaction = { LOCK: { UPDATE: 'UPDATE' } };

test('both individual vacate scopes reject a mixed-hostel selection before changing records', async t => {
  t.mock.method(Enrollment, 'findAll', async ({ where, include }) => {
    assert.equal(where.hostel_id, 1);
    assert.deepEqual(where.student_id[Op.in], [10, 20]);
    assert.equal(include[0].where.hostel_id, 1);
    return [{ id: 100, student_id: 10 }];
  });
  t.mock.method(RoomAllotment, 'findAll', () => assert.fail('Room release should not start'));
  for (const vacateScope of ['hostel', 'room_only']) {
    await assert.rejects(vacateStudents({
      hostelId: 1, mode: 'individual', studentIds: [10, 20], vacateScope, transaction
    }), /Every selected student/);
  }
});

test('checkout scopes enrollment, account, room, and request changes to the same hostel', async t => {
  const enrollment = { id: 100, student_id: 10 };
  t.mock.method(Enrollment, 'findAll', async ({ lock }) => {
    assert.equal(lock, transaction.LOCK.UPDATE);
    return [enrollment];
  });
  t.mock.method(RoomAllotment, 'findAll', async ({ include }) => {
    assert.equal(include[0].where.hostel_id, 1);
    return [];
  });
  t.mock.method(RoomRequest, 'update', async (_, { where }) => {
    assert.equal(where.hostel_id, 1);
    return [0];
  });
  t.mock.method(Enrollment, 'update', async (_, { where }) => assert.equal(where.hostel_id, 1));
  t.mock.method(User, 'update', async (_, { where }) => assert.equal(where.hostel_id, 1));
  const result = await vacateStudents({ hostelId: 1, mode: 'individual', studentIds: [10], transaction });
  assert.equal(result.studentsAffected, 1);
});

test('transfer rejects another hostel’s batch and a local batch with a mismatched student', async t => {
  const batch = { update: () => assert.fail('Batch assignment should not change') };
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, is_active: true }, { id: 2, is_active: true }]);
  t.mock.method(Session, 'findOne', async ({ where }) => {
    assert.equal(where.hostel_id, 1);
    return where.id === 100 ? batch : null;
  });
  t.mock.method(Enrollment, 'findAll', async () => [{ hostel_id: 1, Student: { hostel_id: 2 } }]);
  t.mock.method(User, 'update', () => assert.fail('Student assignment should not change'));
  const options = { fromHostelId: 1, targetHostelId: 2, transaction };
  await assert.rejects(transferBatchToHostel({ ...options, batchId: 200 }), /not found in your current hostel/);
  await assert.rejects(transferBatchToHostel({ ...options, batchId: 100 }), /active students outside your hostel/);
});

test('transfer changes eligible source-hostel records to the selected destination', async t => {
  const batch = { id: 100, name: '2024-2028', update: t.mock.fn() };
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, is_active: true }, { id: 2, is_active: true }]);
  t.mock.method(Session, 'findOne', async () => batch);
  t.mock.method(Enrollment, 'findAll', async () => [{ id: 50, student_id: 10, hostel_id: 1, Student: { hostel_id: 1 } }]);
  const cancelRequests = t.mock.method(RoomRequest, 'update', async () => [1]);
  t.mock.method(RoomAllotment, 'count', async () => {
    assert.equal(cancelRequests.mock.callCount(), 1);
    return 0;
  });
  const userUpdate = t.mock.method(User, 'update', async () => [1]);
  const enrollmentUpdate = t.mock.method(Enrollment, 'update', async () => [1]);
  const result = await transferBatchToHostel({ batchId: 100, fromHostelId: 1, targetHostelId: 2, transaction });
  assert.equal(result.studentsTransferred, 1);
  assert.deepEqual(cancelRequests.mock.calls[0].arguments, [
    { status: 'cancelled' }, { where: { student_id: { [Op.in]: [10] }, hostel_id: 1, status: 'pending' }, transaction }
  ]);
  assert.deepEqual(userUpdate.mock.calls[0].arguments, [
    { hostel_id: 2 }, { where: { userId: { [Op.in]: [10] }, hostel_id: 1 }, transaction }
  ]);
  assert.deepEqual(enrollmentUpdate.mock.calls[0].arguments, [
    { hostel_id: 2 }, { where: { id: { [Op.in]: [50] }, hostel_id: 1 }, transaction }
  ]);
  assert.deepEqual(batch.update.mock.calls[0].arguments, [{ hostel_id: 2 }, { transaction }]);
});
