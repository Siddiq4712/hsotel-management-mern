import { randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import { Hostel, Enrollment, ParentStudent, Role, Session, User, sequelize } from '../models/index.js';
import { GuardianLoginOverride } from '../models/parentPhoneAccount.js';
import { lockBatchConfiguration, matchBatch, resolveStudentBatch } from './batchAllocation.js';
import { allocateStudentRoom } from './autoRoomAllocation.js';
import { normalizeDepartment } from '../../shared/roomAllocationRules.js';
import { findImsStudent, isGuardianRelationship, isTutorApproved, listApprovedImsRelationships, listImsHostellers, listImsRelatives, normalizeRoll } from './imsStudentRecords.js';
import { normalizeEmail, validEmail } from './passwordSecurity.js';
import { passwordFromDob } from '../../shared/studentDob.js';
import { guardianLoginOverrideStatus, normalizeParentPhone, saveGuardianLoginOverride } from './parentPhoneLogin.js';

const hasHostellerIdentity = row => row?.student_type === 'Hosteller' && Boolean(row.name?.trim());
const hasApprovedAdmission = row => hasHostellerIdentity(row) && isTutorApproved(row);
const roleByName = (roleName, transaction) => Role.findOne({ where: { roleName: { [Op.like]: roleName } }, transaction });
const eligibleGuardians = relatives => relatives.filter(row => isTutorApproved(row) && isGuardianRelationship(row.relationship) &&
  row.name?.trim() && validEmail(normalizeEmail(row.email)));
const matchesVerifiedGuardian = (parent, relative, roleId) => parent.roleId === roleId && parent.status &&
  normalizeEmail(parent.verified_email) === normalizeEmail(relative.email) &&
  parent.userName.trim().toLowerCase() === relative.name.trim().toLowerCase();

export function admissionScope(req) {
  const hostel = req.user.role === 'admin'
    ? req.staffWorkspace?.hostel?.id : req.user.hostel_id ?? req.user.hostelId;
  return Number(hostel) || null;
}

async function prepareParentAccounts(student, relatives, transaction) {
  const candidates = eligibleGuardians(relatives);
  if (!candidates.length) return;
  const parentRole = await roleByName('parent', transaction);
  if (!parentRole) throw new Error('The Parent role is missing.');
  for (const relative of candidates) {
    const email = normalizeEmail(relative.email);
    const name = relative.name.trim();
    let parent = await User.findOne({ where: { userMail: email }, transaction, lock: transaction.LOCK.UPDATE });
    if (parent && !matchesVerifiedGuardian(parent, relative, parentRole.roleId)) continue;
    if (!parent) {
      parent = await User.create({
        userName: name, userMail: email, roleId: parentRole.roleId,
        password: await bcrypt.hash(randomBytes(32).toString('hex'), 10)
      }, { transaction });
    }
    await ParentStudent.findOrCreate({
      where: { parent_id: parent.userId, student_id: student.userId }, transaction
    });
  }
}

export async function linkVerifiedParent(userId, email) {
  const parent = await User.findByPk(userId, { include: [{ model: Role, as: 'role', attributes: ['roleName'] }] });
  if (parent?.role?.roleName?.toLowerCase() !== 'parent' || !parent.status ||
    normalizeEmail(parent.userMail) !== email || normalizeEmail(parent.verified_email) !== email) return;
  const relatives = await listApprovedImsRelationships(email);
  const rolls = [...new Set(relatives.filter(row => isGuardianRelationship(row.relationship) &&
    row.name?.trim().toLowerCase() === parent.userName.trim().toLowerCase()).map(row => normalizeRoll(row.roll_number)).filter(Boolean))];
  if (!rolls.length) return;
  // Use the same lock order as admission for parent links created by more than one request.
  await sequelize.transaction(async transaction => {
    await lockBatchConfiguration(transaction);
    const enrollments = await Enrollment.findAll({
      where: { roll_number: { [Op.in]: rolls }, status: 'active', college: 'nec' }, transaction
    });
    const verified = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!verified?.status || verified.roleId !== parent.roleId || verified.userName !== parent.userName ||
      normalizeEmail(verified.userMail) !== email || normalizeEmail(verified.verified_email) !== email) return;
    for (const enrollment of enrollments) {
      await ParentStudent.findOrCreate({
        where: { parent_id: userId, student_id: enrollment.student_id }, transaction
      });
    }
  });
}

export async function provisionImsStudent(row, {
  hostelId,
  sessionId,
  requiresBed,
  googleId,
  verifiedEmail,
  updateName = false,
  overrideTutorApproval = false,
  guardianLoginOverrides = [],
  guardianOverridesOnly = false,
  autoAllocateRoom = null,
  allocateExistingRoom = true,
  roomTypeId = null,
  preferredFloor = null,
  policyOverrides = {},
  actorId = null,
} = {}) {
  const roll = normalizeRoll(row?.roll_number);
  if (!roll || !hasHostellerIdentity(row)) {
    throw new Error('An active IMS hosteller with a valid name is required.');
  }
  const departmentName = normalizeDepartment(row?.department);
  const relatives = row.ims_user_id ? await listImsRelatives([row.ims_user_id]) : [];
  return sequelize.transaction(async transaction => {
    // Batch allocation takes the shared hostel locks before we check or create the account.
    const batch = await resolveStudentBatch(row.erp_batch_year, { role: 'admin' }, transaction, row.gender);
    if ((hostelId && Number(hostelId) !== Number(batch.hostel_id)) ||
      (sessionId && Number(sessionId) !== Number(batch.id))) {
      throw new Error('The batch or destination hostel changed. Refresh the admission preview.');
    }
    const role = await roleByName('student', transaction);
    if (!role) throw new Error('The Student role is missing.');
    let student = await User.findOne({ where: { roll_number: roll }, transaction, lock: transaction.LOCK.UPDATE });
    const existingStudent = Boolean(student);
    const enrollment = await Enrollment.findOne({ where: { roll_number: roll }, transaction, lock: transaction.LOCK.UPDATE });
    if (guardianOverridesOnly && !student) throw new Error('This student must be enrolled before applying a guardian-only change.');
    const allowExistingGoogleLogin = Boolean(googleId && student);
    if (!guardianOverridesOnly && !overrideTutorApproval && !allowExistingGoogleLogin && !hasApprovedAdmission(row)) {
      throw new Error('An IMS hosteller approved by their tutor is required.');
    }
    if (student) {
      if (student.roleId !== role.roleId || student.resident_type !== 'student' || !student.status ||
        Number(student.hostel_id) !== Number(batch.hostel_id) || !enrollment ||
        Number(enrollment.student_id) !== Number(student.userId) || enrollment.status !== 'active' ||
        enrollment.college !== 'nec' || Number(enrollment.session_id) !== Number(batch.id)) {
        throw new Error('The existing hostel account or enrollment needs staff review.');
      }
      if (!guardianOverridesOnly && departmentName && (updateName || !student.department_name)) {
        await student.update({ department_name: departmentName }, { transaction });
      }
      if (!guardianOverridesOnly && departmentName && (updateName || !enrollment.department) && enrollment.department !== departmentName) {
        await enrollment.update({ department: departmentName }, { transaction });
      }
    } else {
      if (enrollment) throw new Error('An enrollment already exists for this roll number. Review it before admitting.');
      const password = await bcrypt.hash(passwordFromDob(row.date_of_birth), 10);
      student = await User.create({
        userName: row.name.trim(), roll_number: roll, userMail: null, password,
        must_change_password: true, roleId: role.roleId, gender: batch.gender, hostel_id: batch.hostel_id,
        department_name: departmentName,
      }, { transaction });
      await Enrollment.create({
        student_id: student.userId, roll_number: roll, hostel_id: batch.hostel_id, session_id: batch.id,
        erp_batch_year: batch.erp_batch_year, requires_bed: Boolean(requiresBed), college: 'nec',
        department: departmentName, status: 'active'
      }, { transaction });
    }
    if (guardianLoginOverrides.length) {
      student.guardianOverrideIds = [];
      for (const { relationId, phone } of guardianLoginOverrides) {
        const applied = await saveGuardianLoginOverride({
          studentId: student.userId, hostelId: Number(batch.hostel_id), ims: row, relatives,
          relationId, expectedPhone: phone, enabled: true, actorId, transaction, allowTutorApproved: true,
        });
        if (applied) student.guardianOverrideIds.push(relationId);
      }
    }
    if (guardianOverridesOnly) return student;
    if (googleId) {
      if (student.google_id && student.google_id !== googleId) throw new Error('This student already has a linked Google account.');
      await student.update({ google_id: googleId, userMail: verifiedEmail, verified_email: verifiedEmail }, { transaction });
    }
    if (updateName && row.name.trim() !== student.userName) await student.update({ userName: row.name.trim() }, { transaction });
    await prepareParentAccounts(student, relatives, transaction);

    const hostel = await Hostel.findByPk(batch.hostel_id, {
      attributes: ['id', 'auto_allocate_on_enroll'],
      transaction,
    });
    const shouldAutoAllocate = autoAllocateRoom === null
      ? Boolean(hostel?.auto_allocate_on_enroll)
      : Boolean(autoAllocateRoom);
    if (shouldAutoAllocate && (!existingStudent || allocateExistingRoom)) {
      student.allottedRoom = await allocateStudentRoom({
        studentId: student.userId,
        hostelId: batch.hostel_id,
        sessionId: batch.id,
        department: departmentName ?? student.department_name,
        policyOverrides,
        roomTypeId,
        preferredFloor,
        allocationSource: 'auto_enroll',
        actorId,
        capacityMode: 'best_effort',
        transaction,
      });
    }
    return student;
  });
}

export async function admitWithBirthPassword(identifier, password) {
  if (!/^[\w-]{1,50}$/.test(identifier) || !/^\d{8}$/.test(password)) return null;
  const row = await findImsStudent(identifier);
  if (!hasApprovedAdmission(row) || !row.date_of_birth) return null;
  let temporaryPassword;
  try { temporaryPassword = passwordFromDob(row.date_of_birth); } catch { return null; }
  if (!timingSafeEqual(Buffer.from(temporaryPassword), Buffer.from(password))) return null;
  try {
    return await provisionImsStudent(row);
  } catch (error) {
    if (error.name?.startsWith('Sequelize') && error.name !== 'SequelizeUniqueConstraintError') throw error;
    return null;
  }
}

export async function previewImsAdmissions(hostelId, { includeRelatives = false, canOverrideGuardians = false } = {}) {
  const [students, batches, hostelOrHostels] = await Promise.all([
    listImsHostellers(),
    Session.findAll(),
    hostelId ? Hostel.findByPk(hostelId) : Hostel.findAll()
  ]);
  const hostelsById = hostelId
    ? new Map(hostelOrHostels ? [[Number(hostelOrHostels.id), hostelOrHostels]] : [])
    : new Map(hostelOrHostels.map(row => [Number(row.id), row]));
  const rolls = [...new Set(students.map(row => normalizeRoll(row.roll_number)).filter(Boolean))];
  const enrollments = rolls.length ? await Enrollment.findAll({
    where: { roll_number: { [Op.in]: rolls } },
    include: [{ model: User, as: 'Student', attributes: ['userId', 'userName', 'status', 'department_name'] }]
  }) : [];
  const byRoll = new Map(enrollments.map(row => [normalizeRoll(row.roll_number), row]));
  const rollCounts = new Map();
  for (const row of students) {
    const roll = normalizeRoll(row.roll_number);
    rollCounts.set(roll, (rollCounts.get(roll) || 0) + 1);
  }
  const candidates = students.flatMap(row => {
    let batch, blocked;
    try { batch = matchBatch(row.erp_batch_year, batches, row.gender); } catch { return []; }
    if (hostelId && batch && Number(batch.hostel_id) !== Number(hostelId)) return [];
    const targetHostel = batch ? hostelsById.get(Number(batch.hostel_id)) : (hostelId ? hostelsById.get(Number(hostelId)) : null);
    const roll = normalizeRoll(row.roll_number);
    const current = byRoll.get(roll);
    const tutorApproved = isTutorApproved(row);
    if (!blocked && (!roll || rollCounts.get(roll) !== 1 || !row.name?.trim())) blocked = 'Student identity needs review';
    if (!blocked && !targetHostel?.is_active) blocked = 'Assigned hostel is inactive';
    if (!blocked && current && (current.college !== 'nec' || current.status !== 'active' || !current.Student?.status ||
      Number(current.session_id) !== Number(batch.id) || Number(current.hostel_id) !== Number(targetHostel?.id))) {
      blocked = 'Existing enrollment needs staff review';
    }
    if (!blocked && !current) {
      try { passwordFromDob(row.date_of_birth); } catch { blocked = 'Missing or invalid date of birth'; }
    }
    if (!blocked && !hasApprovedAdmission(row)) blocked = 'Waiting for tutor approval';
    return [{ ...row, roll_number: roll, current, batch, blocked, tutor_approved: tutorApproved, assigned_hostel: batch && targetHostel?.name }];
  });
  const relatives = includeRelatives
    ? await listImsRelatives([...new Set(candidates.map(row => row.ims_user_id).filter(Boolean))]) : [];
  const relativesByStudent = new Map();
  for (const relative of relatives) {
    if (!relativesByStudent.has(relative.ims_user_id)) relativesByStudent.set(relative.ims_user_id, []);
    relativesByStudent.get(relative.ims_user_id).push(relative);
  }
  const guardianEmails = [...new Set(eligibleGuardians(relatives).map(row => normalizeEmail(row.email)))];
  const existingStudents = candidates.flatMap(row => row.current?.Student ? [row.current.Student.userId] : []);
  const loginOverrides = existingStudents.length && relatives.some(relative => normalizeParentPhone(relative.phone))
    ? await GuardianLoginOverride.findAll({ where: { student_id: { [Op.in]: existingStudents }, enabled: true } }) : [];
  const [parentRole, parents, links] = guardianEmails.length && existingStudents.length
    ? await Promise.all([
        roleByName('parent'),
        User.findAll({ where: { userMail: { [Op.in]: guardianEmails } },
          attributes: ['userId', 'userName', 'userMail', 'roleId', 'status', 'verified_email'] }),
        ParentStudent.findAll({ where: { student_id: { [Op.in]: existingStudents } }, attributes: ['parent_id', 'student_id'] }),
      ]) : [null, [], []];
  const parentsByEmail = new Map(parents.map(parent => [normalizeEmail(parent.userMail), parent]));
  const parentLinks = new Set(links.map(link => `${link.parent_id}:${link.student_id}`));
  return candidates.map(({ id, ims_user_id, roll_number, name, email, erp_batch_year, gender, course, department,
    current, batch, blocked, tutor_approved, assigned_hostel }) => {
    const studentRelatives = relativesByStudent.get(ims_user_id) ?? [];
    const studentOverrides = current?.Student ? loginOverrides.filter(record =>
      record.student_id === current.Student.userId && record.hostel_id === current.hostel_id) : [];
    const changes = [];
    if (includeRelatives && current?.Student) {
      const saved = current.Student;
      const departmentName = normalizeDepartment(department);
      if (name?.trim() && name.trim() !== saved.userName) changes.push('Name');
      if (departmentName && (departmentName !== saved.department_name || departmentName !== current.department)) changes.push('Department');
      if (parentRole && eligibleGuardians(studentRelatives).some(relative => {
        const parent = parentsByEmail.get(normalizeEmail(relative.email));
        return !parent || (matchesVerifiedGuardian(parent, relative, parentRole.roleId) &&
          !parentLinks.has(`${parent.userId}:${saved.userId}`));
      })) changes.push('Guardian link');
    }
    return {
      id, roll_number, registerNumber: roll_number, name, username: name, email, erp_batch_year, gender,
      course, department, student_type: 'Hosteller', college: 'nec', assigned_hostel, blocked, tutor_approved,
      session_id: batch?.id, hostel_id: batch?.hostel_id, batch: batch?.name,
      existing: Boolean(current), changes, oldName: current?.Student?.userName,
      relatives: studentRelatives.map(({ id, name, relationship, email, phone, ...row }) =>
        guardianLoginOverrideStatus({ id, name, relationship, email, phone, approved: isTutorApproved(row) }, studentOverrides, canOverrideGuardians))
    };
  });
}
