import test from 'node:test';
import assert from 'node:assert/strict';
import { Enrollment, Hostel, ParentStudent, Role, Session, User, sequelize } from '../models/index.js';
import { previewImsAdmissions, provisionImsStudent } from '../services/imsAdmission.js';
import { GuardianLoginOverride } from '../models/parentPhoneAccount.js';

test('IMS preview distinguishes new students, current records and importable changes', async ({ mock }) => {
  const batch = { id: 3, hostel_id: 2, is_active: true, erp_batch_year: 2024, college: 'nec', gender: 'male' };
  mock.method(Session, 'findAll', async () => [batch]);
  mock.method(Hostel, 'findByPk', async () => ({ id: 2, name: 'Boys Hostel', is_active: true }));
  const students = [
    { id: 1, name: 'Current Student' },
    { id: 2, name: 'Corrected Student', department: 'ECE' },
    { id: 3, name: 'New Student' },
    { id: 4, name: 'Guardian Update' },
    { id: 5, name: 'Pending Update', pending: 1 },
  ].map(({ id, ...fields }) => ({
    id, ims_user_id: id, roll_number: `2410000${id}`, student_type: 'Hosteller',
    date_of_birth: '2006-02-01', erp_batch_year: 2024, gender: 'Male', department: 'CSE',
    pending: 0, tutor_approval_status: 1, ...fields,
  }));
  const enrollment = (id, userName) => ({
    roll_number: `2410000${id}`, college: 'nec', status: 'active', session_id: 3, hostel_id: 2, department: 'CSE',
    Student: { userId: id, userName, status: true, department_name: 'CSE' },
  });
  mock.method(Enrollment, 'findAll', async () => [
    enrollment(1, 'Current Student'), enrollment(2, 'Old Name'),
    enrollment(4, 'Guardian Update'), enrollment(5, 'Previous Name'),
  ]);
  const linkedGuardian = { id: 11, ims_user_id: 1, name: 'Linked Guardian', relationship: 'Parent',
    email: 'linked@example.invalid', pending: 0, tutor_approval_status: 1 };
  const pendingGuardian = { id: 13, ims_user_id: 3, name: 'Pending Guardian', relationship: 'Mother',
    phone: '9876543210', pending: 1, tutor_approval_status: 0 };
  mock.method(sequelize, 'query', async sql => {
    if (sql.includes('.student_details s')) return students;
    if (sql.includes('.relation_details')) return [linkedGuardian, {
      ...linkedGuardian, id: 12, ims_user_id: 4, name: 'New Guardian', email: 'new@example.invalid',
    }, pendingGuardian, { ...pendingGuardian, id: 14, ims_user_id: 5 }];
    assert.fail('Unexpected IMS query');
  });
  mock.method(Role, 'findOne', async () => ({ roleId: 8 }));
  mock.method(User, 'findAll', async () => [{
    userId: 20, userName: linkedGuardian.name, roleId: 8, status: true,
    userMail: linkedGuardian.email, verified_email: linkedGuardian.email,
  }]);
  mock.method(ParentStudent, 'findAll', async () => [{ parent_id: 20, student_id: 1 }]);
  mock.method(GuardianLoginOverride, 'findAll', async () => [{ student_id: 5, hostel_id: 2, relation_id: '14', phone: '9876543210' }]);

  const records = await previewImsAdmissions(2, { includeRelatives: true, canOverrideGuardians: true });
  assert.deepEqual(records.map(({ existing, changes, blocked }) => ({ existing, changes, blocked })), [
    { existing: true, changes: [], blocked: undefined },
    { existing: true, changes: ['Name', 'Department'], blocked: undefined },
    { existing: false, changes: [], blocked: undefined },
    { existing: true, changes: ['Guardian link'], blocked: undefined },
    { existing: true, changes: ['Name'], blocked: 'Waiting for tutor approval' },
  ]);
  assert.equal(records[2].relatives[0].canOverrideLogin, true);
  assert.equal(records[2].relatives[0].loginOverride, false);
  assert.equal(records[4].relatives[0].loginOverride, true);
});

test('applying an IMS update keeps the same student account and enrollment', async ({ mock }) => {
  const transaction = { LOCK: { UPDATE: 'UPDATE', SHARE: 'SHARE' } };
  mock.method(sequelize, 'transaction', async work => work(transaction));
  mock.method(Session, 'findAll', async () => [
    { id: 3, hostel_id: 2, is_active: true, erp_batch_year: 2024, college: 'nec', gender: 'male' },
  ]);
  mock.method(Hostel, 'findAll', async () => []);
  mock.method(Hostel, 'findByPk', async () => ({ id: 2, is_active: true, auto_allocate_on_enroll: true }));
  mock.method(Role, 'findOne', async () => ({ roleId: 8 }));
  const student = { userId: 42, userName: 'Old Name', roleId: 8, status: true, resident_type: 'student', hostel_id: 2,
    department_name: 'CSE', update: mock.fn(async fields => Object.assign(student, fields)) };
  const enrollment = { student_id: student.userId, status: 'active', college: 'nec', session_id: 3,
    department: 'CSE', update: mock.fn(async fields => Object.assign(enrollment, fields)) };
  mock.method(User, 'findOne', async () => student);
  mock.method(Enrollment, 'findOne', async () => enrollment);

  const result = await provisionImsStudent({
    roll_number: '24100042', name: 'Corrected Name', department: 'ECE', student_type: 'Hosteller',
    erp_batch_year: 2024, gender: 'Male', pending: 0, tutor_approval_status: 1,
  }, { hostelId: 2, sessionId: 3, updateName: true, allocateExistingRoom: false });

  assert.equal(result, student);
  assert.equal(student.userName, 'Corrected Name');
  assert.equal(student.department_name, 'ECE');
  assert.equal(enrollment.department, 'ECE');
  assert.equal(student.allottedRoom, undefined);
});
