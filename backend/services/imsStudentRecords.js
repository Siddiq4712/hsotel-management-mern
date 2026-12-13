import { QueryTypes } from 'sequelize';
import sequelize from '../config/database.js';

const imsDatabase = process.env.IMS_DB_NAME || 'ims';
if (!/^[A-Za-z0-9_]+$/.test(imsDatabase)) throw new Error('Invalid IMS database name.');
const ims = `\`${imsDatabase}\``;
const select = (sql, replacements) => sequelize.query(sql, { type: QueryTypes.SELECT, replacements });

const studentSelect = `
  SELECT s.studentId AS id, s.Userid AS ims_user_id, s.registerNumber AS roll_number,
         s.studentName AS name, s.gender, s.batch AS erp_batch_year, s.student_type,
         s.course, s.semester, s.section, s.date_of_joining,
         DATE_FORMAT(s.date_of_birth, '%Y-%m-%d') AS date_of_birth,
         s.tutor_approval_status, s.pending, s.approved_at, s.staffId, s.tutorEmail,
         s.personal_phone, s.personal_email, s.parents_phone, s.blood_group,
         s.present_address, s.permanent_address,
         d.departmentName AS department, u.userMail AS email, u.profileImage AS photo
    FROM ${ims}.student_details s
    LEFT JOIN ${ims}.users u ON u.userId = s.Userid
    LEFT JOIN ${ims}.departments d ON d.departmentId = s.departmentId
`;

export const normalizeRoll = value => String(value ?? '').trim().toUpperCase();
export const isTutorApproved = row => Number(row?.pending) === 0 && row?.pending != null &&
  Number(row?.tutor_approval_status) === 1;

export const isGuardianRelationship = relationship => /^(father|mother|parent|(?:legal\s+)?guardian)$/i.test(String(relationship ?? '').trim());

export function listImsHostellersByDob(dob) {
  return select(`SELECT s.Userid AS ims_user_id, s.registerNumber AS roll_number,
      s.parents_phone, s.pending, s.tutor_approval_status
    FROM ${ims}.student_details s
    WHERE s.date_of_birth >= :dob AND s.date_of_birth < DATE_ADD(:dob, INTERVAL 1 DAY)
      AND s.student_type = 'Hosteller'
      AND NOT EXISTS (
        SELECT 1 FROM ${ims}.student_details duplicate_student
        WHERE UPPER(TRIM(duplicate_student.registerNumber)) = UPPER(TRIM(s.registerNumber))
          AND duplicate_student.studentId <> s.studentId
      )`, { dob });
}

export async function findImsStudent(roll) {
  const rows = await select(`${studentSelect}
    WHERE UPPER(TRIM(s.registerNumber)) = :roll LIMIT 2`, { roll: normalizeRoll(roll) });
  return rows.length === 1 ? rows[0] : null;
}

export async function findImsStudentByEmail(email) {
  const rows = await select(`${studentSelect}
    WHERE LOWER(TRIM(u.userMail)) = :email LIMIT 2`, { email });
  return rows.length === 1 ? rows[0] : null;
}

export function listImsHostellers() {
  return select(`${studentSelect} WHERE s.student_type = 'Hosteller'
    ORDER BY s.registerNumber`);
}

export async function findImsStudentsByRolls(rolls) {
  const normalized = [...new Set(rolls.map(normalizeRoll).filter(Boolean))];
  if (!normalized.length) return new Map();
  const rows = await select(`${studentSelect} WHERE UPPER(TRIM(s.registerNumber)) IN (:rolls)`, { rolls: normalized });
  const matches = new Map();
  for (const row of rows) {
    const roll = normalizeRoll(row.roll_number);
    matches.set(roll, matches.has(roll) ? null : row);
  }
  return matches;
}

export async function readImsAcademicOverview(rolls, start, through) {
  const keys = [...new Set(rolls.map(normalizeRoll).filter(Boolean))];
  if (!keys.length) return { students: [], attendance: [] };
  // Only academic fields for the students included in the caller's scoped roster.
  const candidates = await select(`
    SELECT s.registerNumber AS roll, s.course, d.departmentName AS department, s.batch AS admissionYear
    FROM ${ims}.student_details s
    LEFT JOIN ${ims}.departments d ON d.departmentId = s.departmentId
    WHERE UPPER(TRIM(s.registerNumber)) IN (:keys)
  `, { keys });
  const matches = new Map();
  for (const student of candidates) {
    const key = normalizeRoll(student.roll);
    matches.set(key, matches.has(key) ? null : student);
  }
  const students = [...matches.values()].filter(Boolean);
  if (!students.length) return { students, attendance: [] };

  const attendance = await select(`
    SELECT roll, SUM(dayStatus = 'P') AS present, SUM(dayStatus = 'A') AS absent,
      DATE_FORMAT(MAX(day), '%Y-%m-%d') AS latest
    FROM (
      SELECT UPPER(TRIM(regno)) AS roll, DATE(attendanceDate) AS day, MIN(status) AS dayStatus
      FROM ${ims}.dayattendance
      WHERE regno IN (:registeredRolls)
        AND attendanceDate >= :start AND attendanceDate < DATE_ADD(:through, INTERVAL 1 DAY)
        AND status IN ('P', 'A')
      GROUP BY UPPER(TRIM(regno)), DATE(attendanceDate)
      HAVING COUNT(DISTINCT status) = 1
    ) confirmed
    GROUP BY roll
  `, { registeredRolls: students.map(student => student.roll.trim()), start, through })
    .catch(error => {
      console.warn('IMS campus attendance overview unavailable:', error.name);
      return null;
    });
  return { students, attendance };
}

export function listImsRelatives(userIds) {
  if (!userIds.length) return [];
  return select(`SELECT id, Userid AS ims_user_id, relationship, relation_name AS name,
    relation_email AS email, relation_phone AS phone, pending, tutor_approval_status, approved_at
    FROM ${ims}.relation_details WHERE Userid IN (:userIds) ORDER BY id`, { userIds });
}

export function listApprovedImsRelationships(email) {
  return select(`SELECT s.registerNumber AS roll_number, r.relationship, r.relation_name AS name
    FROM ${ims}.relation_details r JOIN ${ims}.student_details s ON s.Userid = r.Userid
    WHERE LOWER(TRIM(r.relation_email)) = :email AND r.pending = 0 AND r.tutor_approval_status = 1
      AND s.student_type = 'Hosteller' AND s.pending = 0 AND s.tutor_approval_status = 1`, { email });
}

async function findTutor(row, includePhone) {
  const tutorQuery = `SELECT u.userId AS staffId, u.userName AS name, u.userMail AS email
    ${includePhone ? ', (SELECT MAX(NULLIF(TRIM(t.mobileNumber), \'\')) FROM ' + ims +
      '.staff_details t WHERE t.Userid = u.userId AND t.deletedAt IS NULL) AS phone' : ''}
    FROM ${ims}.users u
    WHERE EXISTS (SELECT 1 FROM ${ims}.staff_details t WHERE t.Userid = u.userId AND t.deletedAt IS NULL)`;
  if (row.staffId) {
    const [assigned] = await select(`${tutorQuery} AND u.userId = :id`, { id: row.staffId });
    if (assigned) return assigned;
  }
  const email = row.tutorEmail?.trim();
  if (!email) return null;
  const candidates = await select(`${tutorQuery} AND LOWER(TRIM(u.userMail)) = LOWER(:email) LIMIT 2`, { email });
  return candidates.length === 1 ? candidates[0] : { email };
}

export async function findTutorForRoll(roll, includePhone = true) {
  if (!normalizeRoll(roll)) return null;
  const row = await findImsStudent(roll);
  if (!row) return null;
  return findTutor(row, includePhone);
}

export async function findImsStaffByEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  const rows = await select(`
    SELECT u.userId AS staffId, u.userName AS name, u.userMail AS email
      FROM ${ims}.users u
     WHERE LOWER(TRIM(u.userMail)) = :email
       AND EXISTS (SELECT 1 FROM ${ims}.staff_details t WHERE t.Userid = u.userId AND t.deletedAt IS NULL)
     LIMIT 2
  `, { email: clean });
  return rows.length === 1 ? rows[0] : null;
}

export async function listImsTutorRolls(email, staffId = null) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean && !staffId) return [];
  const clauses = [];
  const replacements = {};
  if (staffId) {
    clauses.push('s.staffId = :staffId');
    replacements.staffId = staffId;
  }
  if (clean) {
    clauses.push('LOWER(TRIM(s.tutorEmail)) = :email');
    replacements.email = clean;
  }
  const rows = await select(`
    SELECT DISTINCT s.registerNumber AS roll_number
      FROM ${ims}.student_details s
     WHERE s.student_type = 'Hosteller'
       AND (${clauses.join(' OR ')})
  `, replacements);
  return rows.map(r => normalizeRoll(r.roll_number)).filter(Boolean);
}

async function campusAttendance(roll) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const monthStart = `${today.slice(0, 7)}-01`;
  const [row] = await select(`
    SELECT DATE_FORMAT(MAX(day), '%Y-%m-%d') AS lastAvailableDate,
      SUM(day >= :monthStart AND dayStatus = 'P') AS present,
      SUM(day >= :monthStart AND dayStatus = 'A') AS absent
    FROM (
      SELECT DATE(attendanceDate) AS day, MIN(status) AS dayStatus
      FROM ${ims}.dayattendance
      WHERE regno = :roll AND attendanceDate < DATE_ADD(:today, INTERVAL 1 DAY) AND status IN ('A', 'P')
      GROUP BY DATE(attendanceDate) HAVING COUNT(DISTINCT status) = 1
    ) confirmed
  `, { roll, today, monthStart });
  return row?.lastAvailableDate ? {
    lastAvailableDate: row.lastAvailableDate, monthStart, present: Number(row.present), absent: Number(row.absent)
  } : null;
}

export async function getImsProfile(roll, audience) {
  if (!normalizeRoll(roll)) return null;
  const row = await findImsStudent(roll);
  if (!row) return null;
  const [tutor, relations, attendance] = await Promise.all([
    findTutor(row, audience === 'warden'),
    listImsRelatives(row.ims_user_id ? [row.ims_user_id] : []),
    campusAttendance(row.roll_number)
  ]);
  const relatives = relations.filter(relative => relative.name?.trim() || relative.phone?.trim() || relative.email?.trim())
    .map(({ id, name, relationship, email, phone, ...details }) => ({
      id, name, relationship, email, phone, approved: isTutorApproved(details)
    }));
  return {
    academic: {
      department: row.department, course: row.course, admissionYear: row.erp_batch_year,
      semester: row.semester, section: row.section
    },
    photo: /^https:\/\//i.test(row.photo || '') && !/default|placeholder/i.test(row.photo) ? row.photo : null,
    contact: { imsEmail: row.email, phone: row.personal_phone, personalEmail: audience === 'student' ? row.personal_email : null },
    tutor, relatives, parentPhone: relatives.some(relative => relative.phone) ? null : row.parents_phone,
    attendance,
    admission: { type: row.student_type, joinedAt: row.date_of_joining, approved: isTutorApproved(row), approvedAt: row.approved_at },
    ...(audience === 'student' && {
      personal: { bloodGroup: row.blood_group, presentAddress: row.present_address, permanentAddress: row.permanent_address }
    })
  };
}
