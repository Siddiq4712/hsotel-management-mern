import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import sequelize from '../config/database.js';
import { getImsProfile } from '../services/imsStudentRecords.js';
import { imsProfileSections } from '../../shared/imsProfile.js';

const originalQuery = sequelize.query;
after(() => {
  sequelize.query = originalQuery;
});

function mockImsQueries() {
  sequelize.query = async sql => {
    if (sql.includes('FROM `ims`.student_details s')) {
      return [{
        id: 1,
        ims_user_id: 10,
        roll_number: '24100001',
        name: 'Example Student',
        gender: 'Male',
        erp_batch_year: 2024,
        student_type: 'Hosteller',
        course: 'BE',
        semester: 4,
        section: 'A',
        date_of_joining: '2024-08-01',
        date_of_birth: '2006-02-01',
        tutor_approval_status: 1,
        pending: 0,
        approved_at: '2024-08-02',
        staffId: null,
        tutorEmail: null,
        personal_phone: '9876543210',
        personal_email: 'personal@example.invalid',
        parents_phone: '9123456780',
        blood_group: 'O+',
        present_address: '12 College Road, Kovilpatti',
        permanent_address: '45 Main Street, Madurai',
        department: 'CSE',
        email: '24100001@nec.edu.in',
        photo: null,
      }];
    }
    if (sql.includes('FROM `ims`.dayattendance')) {
      return [{ lastAvailableDate: null, present: 0, absent: 0 }];
    }
    return [];
  };
}

test('getImsProfile exposes present and permanent address from IMS DB for warden profile view', async () => {
  mockImsQueries();

  const wardenProfile = await getImsProfile('24100001', 'warden');
  assert.deepEqual(wardenProfile.personal, {
    presentAddress: '12 College Road, Kovilpatti',
    permanentAddress: '45 Main Street, Madurai',
  });
  assert.equal(wardenProfile.contact.personalEmail, null);

  const sections = Object.fromEntries(imsProfileSections(wardenProfile, value => value));
  assert.deepEqual(sections['Personal details'], [
    ['Present address', '12 College Road, Kovilpatti'],
    ['Permanent address', '45 Main Street, Madurai'],
  ]);
});

test('getImsProfile retains full personal details for student audience', async () => {
  mockImsQueries();

  const studentProfile = await getImsProfile('24100001', 'student');
  assert.deepEqual(studentProfile.personal, {
    bloodGroup: 'O+',
    presentAddress: '12 College Road, Kovilpatti',
    permanentAddress: '45 Main Street, Madurai',
  });
  assert.equal(studentProfile.contact.personalEmail, 'personal@example.invalid');
});
