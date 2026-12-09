import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import { createStaffResident } from '../services/staffResidentEnrollment.js';

const input = {
  userName: ' Staff Resident ', email: ' STAFF@Example.test ', roll_number: 'EMP45', department: ' Facilities ',
  password: 'Temporary123', confirm_password: 'Temporary123', roleId: 1, hostel_id: 3,
};

test('staff enrollment creates a scoped resident account with a temporary password and no academic enrollment', async () => {
  const transaction = {};
  const models = {
    Hostel: { findOne: async query => {
      assert.deepEqual(query, { where: { id: 8, is_active: true }, transaction });
      return { id: 8 };
    } },
    Role: { findOne: async () => ({ roleId: 4 }) },
    User: {
      findOne: async () => null,
      create: async (values, options) => {
        assert.equal(options.transaction, transaction);
        const { password, ...account } = values;
        assert.equal(await bcrypt.compare(input.password, password), true);
        assert.deepEqual(account, {
          userName: 'Staff Resident', userMail: 'staff@example.test', roll_number: 'EMP45', department_name: 'Facilities',
          resident_type: 'staff', hostel_id: 8, roleId: 4, must_change_password: true, status: true,
        });
        return { userId: 36 };
      },
    },
  };
  assert.deepEqual(await createStaffResident({ input, hostelId: 8, models, transaction }), { userId: 36 });
});

test('staff enrollment rejects unscoped requests and duplicate accounts', async () => {
  await assert.rejects(createStaffResident({ input, hostelId: null }), /Select a hostel/);
  const models = {
    Hostel: { findOne: async () => ({ id: 8 }) },
    Role: { findOne: async () => ({ roleId: 4 }) },
    User: { findOne: async () => ({ userId: 20 }), create: async () => assert.fail('Duplicate account was created') },
  };
  await assert.rejects(createStaffResident({ input, hostelId: 8, models, transaction: {} }), /already in use/);
});
