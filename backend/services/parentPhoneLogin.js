import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import { normalizeRole } from '../../shared/roles.js';
import { normalizeStudentDob } from '../../shared/studentDob.js';
import { Enrollment, ParentStudent, Role, User, sequelize } from '../models/index.js';
import { GuardianLoginOverride, ParentPhoneAccount } from '../models/parentPhoneAccount.js';
import {
  findImsStudent, isGuardianRelationship, isTutorApproved, listImsHostellersByDob, listImsRelatives, normalizeRoll,
} from './imsStudentRecords.js';

export function normalizeParentPhone(value) {
  if (typeof value !== 'string' || value.length > 30 || !/^[+\d\s()-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  return digits.match(/^(?:0091|91|0)?([6-9]\d{9})$/)?.[1] ?? null;
}

const guardianKey = id => `relation:${id}`;
const guardianWithPhone = relative => isGuardianRelationship(relative.relationship) && normalizeParentPhone(relative.phone);
const overrideMatches = (override, relationId, phone) => String(override.relation_id) === String(relationId) && override.phone === phone;

function registeredGuardians(row, relatives, phone) {
  const withPhones = relatives.filter(guardianWithPhone);
  if (!withPhones.length && isTutorApproved(row) && normalizeParentPhone(row.parents_phone) === phone) {
    return [{ key: 'parent-contact', approved: true }];
  }
  return withPhones.filter(relative => normalizeParentPhone(relative.phone) === phone).map(relative => ({
    id: relative.id, key: guardianKey(relative.id), name: relative.name?.trim(), approved: isTutorApproved(relative),
  }));
}

export function parseParentSignIn(rawPhone, rawDob) {
  if (rawPhone == null || (typeof rawPhone === 'string' && !rawPhone.trim())) {
    return { message: 'Enter your registered mobile number.' };
  }
  const phone = normalizeParentPhone(rawPhone);
  if (!phone) return { message: 'Enter a valid 10-digit Indian mobile number.' };
  if (rawDob == null || (typeof rawDob === 'string' && !rawDob.trim())) {
    return { message: 'Enter the student’s date of birth.' };
  }
  if (typeof rawDob === 'string' && rawDob.length <= 10) {
    try { return { phone, dob: normalizeStudentDob(rawDob) }; } catch { /* Report the expected formats below. */ }
  }
  return { message: 'Enter a valid student date of birth in DDMMYYYY, DD/MM/YYYY, or YYYY-MM-DD format.' };
}

export async function authenticateParentByPhone(rawPhone, rawDob) {
  const { phone, dob } = parseParentSignIn(rawPhone, rawDob);
  if (!dob) return null;

  const rows = await listImsHostellersByDob(dob);
  const relatives = await listImsRelatives(rows.map(row => row.ims_user_id).filter(Boolean));
  const candidates = rows.flatMap(row => {
    const roll = normalizeRoll(row.roll_number);
    if (!roll) return [];
    return registeredGuardians(row, relatives.filter(relative => relative.ims_user_id === row.ims_user_id), phone)
      .map(guardian => ({ roll, guardian }));
  });
  if (!candidates.length) return null;

  return sequelize.transaction(async transaction => {
    const students = await User.findAll({
      where: { roll_number: { [Op.in]: candidates.map(({ roll }) => roll) }, status: true, resident_type: 'student' },
      order: [['userId', 'ASC']], transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!students.length) return null;
    const roles = await Role.findAll({ where: { roleId: { [Op.in]: students.map(student => student.roleId) } }, transaction });
    const studentRoleIds = new Set(roles.filter(role => normalizeRole(role.roleName) === 'student').map(role => role.roleId));
    const enrollments = await Enrollment.findAll({
      where: { student_id: { [Op.in]: students.map(student => student.userId) }, status: 'active', college: { [Op.or]: ['nec', null] } },
      transaction, lock: transaction.LOCK.UPDATE,
    });
    const enrolledMatches = candidates.flatMap(candidate => students.filter(student => studentRoleIds.has(student.roleId) &&
      normalizeRoll(student.roll_number) === candidate.roll && enrollments.some(enrollment =>
        enrollment.student_id === student.userId && normalizeRoll(enrollment.roll_number) === candidate.roll &&
        enrollment.hostel_id === student.hostel_id)).map(student => ({ student, guardian: candidate.guardian })));
    const pendingMatches = enrolledMatches.filter(({ guardian }) => !guardian.approved);
    const overrides = pendingMatches.length ? await GuardianLoginOverride.findAll({ where: {
      student_id: { [Op.in]: pendingMatches.map(({ student }) => student.userId) }, phone, enabled: true,
    }, transaction, lock: transaction.LOCK.UPDATE }) : [];
    const matches = enrolledMatches.filter(({ student, guardian }) => guardian.approved || overrides.some(override =>
      override.student_id === student.userId && override.hostel_id === student.hostel_id && overrideMatches(override, guardian.id, phone)));
    if (matches.length !== 1) return null;

    const { student, guardian } = matches[0];
    const parentRole = await Role.findOne({ where: { roleName: { [Op.like]: 'parent' }, status: 'Active' }, transaction });
    if (!parentRole) return null;
    const key = { student_id: student.userId, guardian_key: guardian.key };
    const account = await ParentPhoneAccount.findOne({ where: key, transaction });
    if (account) {
      if (!account.parent_id) return null;
      const parent = await User.findByPk(account.parent_id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!parent?.status || parent.roleId !== parentRole.roleId || parent.must_change_password) return null;
      const links = await ParentStudent.findAll({ where: { parent_id: parent.userId }, transaction });
      return links.length === 1 && links[0].student_id === student.userId ? parent : null;
    }

    const parent = await User.create({
      userName: guardian.name || `Parent of ${student.userName}`.slice(0, 255),
      roleId: parentRole.roleId,
      password: await bcrypt.hash(randomBytes(32).toString('hex'), 10),
    }, { transaction });
    await ParentStudent.create({ parent_id: parent.userId, student_id: student.userId }, { transaction });
    await ParentPhoneAccount.create({ ...key, parent_id: parent.userId }, { transaction });
    return parent;
  });
}

export async function decorateGuardianLoginOverrides(profile, { studentId, hostelId, canEdit }) {
  if (profile?.admission?.type !== 'Hosteller' || !profile.relatives.length) return profile;
  const overrides = await GuardianLoginOverride.findAll({ where: { student_id: studentId, hostel_id: hostelId, enabled: true } });
  return { ...profile, relatives: profile.relatives.map(relative => guardianLoginOverrideStatus(relative, overrides, canEdit)) };
}

export function guardianLoginOverrideStatus(relative, overrides, canEdit) {
  const phone = guardianWithPhone(relative);
  if (!phone) return relative;
  const loginOverride = overrides.some(override => overrideMatches(override, relative.id, phone));
  return { ...relative, loginOverride, canOverrideLogin: canEdit && (!relative.approved || loginOverride) };
}

const overrideError = (status, message) => Object.assign(new Error(message), { status });

export async function setGuardianLoginOverride({ studentId, hostelId, studentRoleIds, relationId, expectedPhone, enabled, actorId }) {
  return sequelize.transaction(async transaction => {
    const lock = transaction.LOCK.UPDATE;
    const student = await User.findOne({ where: {
      userId: studentId, hostel_id: hostelId, status: true, resident_type: 'student', roleId: { [Op.in]: studentRoleIds },
    }, transaction, lock });
    const enrollment = student && await Enrollment.findOne({ where: {
      student_id: studentId, hostel_id: hostelId, status: 'active', college: { [Op.or]: ['nec', null] }, roll_number: student.roll_number,
    }, transaction, lock });
    if (!enrollment) throw overrideError(404, 'Active IMS enrollment not found in your hostel.');
    const ims = await findImsStudent(enrollment.roll_number);
    if (!ims?.ims_user_id || ims.student_type !== 'Hosteller') {
      throw overrideError(409, 'No unique IMS hosteller record matches this enrollment.');
    }
    const relatives = await listImsRelatives([ims.ims_user_id]);
    return saveGuardianLoginOverride({ studentId, hostelId, ims, relatives, relationId, expectedPhone, enabled, actorId, transaction });
  });
}

// Call with the student and enrollment locked by the same transaction.
export async function saveGuardianLoginOverride({ studentId, hostelId, ims, relatives, relationId, expectedPhone,
  enabled, actorId, transaction, allowTutorApproved = false }) {
  const phone = normalizeParentPhone(expectedPhone);
  if (!phone) throw overrideError(400, 'A valid registered guardian mobile number is required.');
  const relative = relatives.find(row => String(row.id) === relationId);
  if (!relative || guardianWithPhone(relative) !== phone) {
    throw overrideError(409, 'The registered guardian details have changed. Refresh the IMS records and try again.');
  }
  if (enabled && isTutorApproved(relative)) {
    if (allowTutorApproved) return false;
    throw overrideError(409, 'The tutor has already approved this guardian.');
  }

  const lock = transaction.LOCK.UPDATE;
  const key = { student_id: studentId, relation_id: relationId };
  const previous = await GuardianLoginOverride.findOne({ where: key, transaction, lock });
  if (enabled) {
    try { normalizeStudentDob(ims.date_of_birth); } catch {
      throw overrideError(409, 'The student needs a valid date of birth in IMS.');
    }
    const samePhone = relatives.filter(row => String(row.id) !== relationId && guardianWithPhone(row) === phone);
    if (samePhone.length) {
      const otherOverride = await GuardianLoginOverride.findOne({ where: {
        student_id: studentId, hostel_id: hostelId, relation_id: { [Op.in]: samePhone.map(row => String(row.id)) },
        phone, enabled: true,
      }, transaction, lock });
      if (otherOverride || samePhone.some(isTutorApproved)) {
        throw overrideError(409, 'This number is already enabled for another guardian of the same student.');
      }
    }
  }
  if (previous?.enabled && (!enabled || previous.phone !== phone || previous.hostel_id !== hostelId)) {
    const account = await ParentPhoneAccount.findOne({ where: { student_id: studentId, guardian_key: guardianKey(relationId) }, transaction });
    if (account?.parent_id) await User.update({ password: await bcrypt.hash(randomBytes(32).toString('hex'), 10) }, {
      where: { userId: account.parent_id }, transaction,
    });
  }
  if (enabled || previous) await GuardianLoginOverride.upsert({ ...key, hostel_id: hostelId, phone, enabled, updated_by: actorId }, { transaction });
  return enabled;
}
