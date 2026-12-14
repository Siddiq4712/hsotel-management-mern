import { resolveStudentBatch, assertCanMove, listBatches } from '../services/batchAllocation.js';
import {
  getBatchTransferPreview,
  promoteBatchWithinHostel,
  transferBatchToHostel,
  vacateStudents
} from '../services/wardenBatchActions.js';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import moment from 'moment';
import { getHistoricalBilling } from '../utils/historicalBilling.js';
import { 
  User, Enrollment, RoomAllotment, HostelRoom, RoomType, Session,
  Attendance, GPSAttendance, Leave, Complaint, ComplaintEvent, Suspension, Holiday, Fee, MessBill, Hostel, RoomRequest,
  DayReductionRequest, ReductionDay, Rebate, DailyRateLog, HostelLayout, AdditionalCollection, AdditionalCollectionType, Role, sequelize,
  Outpass, StudentFee
} from '../models/index.js';
import { findImsStudent, findImsStudentsByRolls, getImsProfile, normalizeRoll } from '../services/imsStudentRecords.js';
import { admissionScope, previewImsAdmissions, provisionImsStudent } from '../services/imsAdmission.js';
import { decorateGuardianLoginOverrides, setGuardianLoginOverride } from '../services/parentPhoneLogin.js';
import { importStudentRoom } from '../services/importStudentRoom.js';
import { assertRoomOccupancy, assignStudentsToRoom, resolveRoomCategory } from '../services/roomAllotment.js';
import { createStaffResident } from '../services/staffResidentEnrollment.js';

const occupancyModels = { RoomAllotment, User };
import { archiveRoomTemplate } from '../services/roomTemplates.js';
import {
  computeHostelCapacity,
  getDetailedRoomOccupancyAnalysis,
  listRoomOccupancyDetails,
  occupancyAllotments,
  roomState,
} from '../services/roomOccupancy.js';
import { importedStudentPassword, studentImportSettings } from '../services/studentImportPassword.js';
import { normalizeCollege, assertAdmissionSource } from '../../shared/colleges.js';
import {
  FILL_STRATEGIES,
  DEPARTMENT_RULES,
  BATCH_RULES,
  RULE_ENFORCEMENTS,
  normalizeDepartment,
  normalizeAllocationPolicy,
} from '../../shared/roomAllocationRules.js';
import {
  allocateStudentRoom,
  bulkAutoAllocateRooms,
  orderStudentsForAllocation,
  transferStudentHostel,
  transferStudentRoom,
} from '../services/autoRoomAllocation.js';
import { withBatchInventory } from '../services/batchInventory.js';
import { readPermissionPolicy } from '../services/permissions.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { createOutpassRequest, leaveOutpassRequest, OutpassPolicyError } from '../services/outpassRequests.js';
import {
  assertPreApprovalsSatisfied,
  attachWorkflowSteps,
  dispatchStageNotifications,
  notifyOverrideParties,
} from '../services/workflowEngine.js';
import { isLeavePendingStatus, PENDING_LEAVE_STATUSES } from '../../shared/workflowSettings.js';
import { can } from '../../shared/permissions.js';

export const getHostelId = (user) => {
  const hId = user?.hostelId || user?.hostel_id;
  return (hId && hId !== 0) ? hId : null;
};

const canOverrideGuardianLogin = (role, grants) => role === 'admin' || (role === 'warden' && can(grants, role, 'students', 'edit'));

const getStudentRoleIds = async (transaction = null) => {
  const roleRows = await Role.findAll({
    where: {
      [Op.or]: [
        { roleName: { [Op.like]: 'student' } },
        { roleName: { [Op.like]: 'lapc' } }
      ]
    },
    attributes: ['roleId'],
    transaction: transaction || undefined
  });
  return roleRows.map((r) => Number(r.roleId)).filter((id) => Number.isFinite(id));
};

// ==========================================
// STUDENT ENROLLMENT
// ==========================================
// 1. ENROLL STUDENT: This creates the login credentials in tbl_users
export const enrollStudent = async (req, res) => {
   const transaction = await sequelize.transaction();
   try {
      if (req.body?.resident_type === 'staff') {
         const resident = await createStaffResident({
            input: req.body, hostelId: getHostelId(req.user), models: { Hostel, Role, User }, transaction,
         });
         await transaction.commit();
         return res.status(201).json({
            success: true, message: 'Staff resident enrolled successfully.', data: { resident_id: resident.userId },
         });
      }
      const { 
         userName: userNameRaw,
         username,
         email, 
         requires_bed, 
         paid_initial_emi,
         college,
         roll_number,
         password,
         create_with_default_password,
         student_type,
         studentType,
         type,
         department: departmentRaw,
         department_name: departmentNameRaw,
         auto_allocate_room,
         room_id,
         room_type_id,
         preferred_floor,
         strict_filter,
         fill_strategy,
         department_rule,
         batch_rule,
         rule_enforcement
      } = req.body;
      const userName = userNameRaw || username;
      const studentDepartment = normalizeDepartment(departmentRaw ?? departmentNameRaw);
      const studentCollege = assertAdmissionSource(college, 'manual');

      const rawType = String(student_type || studentType || type || 'hosteller').trim().toLowerCase();
      if (rawType && rawType !== 'hosteller') {
         throw new Error("Only students with type 'hosteller' can be stored in the database.");
      }
      
      const normalizedRollNumber = String(roll_number || '').trim();
      const defaultDomain = String(college || 'nec').toLowerCase() === 'lapc' ? 'lapc.edu.in' : 'nec.edu.in';
      const generatedEmail = normalizedRollNumber ? `${normalizedRollNumber}@${defaultDomain}` : '';
      const normalizedEmail = String(email || generatedEmail).trim().toLowerCase();

      if (!userName) throw new Error("Student name is required.");
      if (!normalizedEmail) throw new Error("Email is required (or provide roll number for auto-email).");
      if (!normalizedRollNumber) throw new Error("Roll number is required.");
      if (studentCollege === 'nec' && (await findImsStudentsByRolls([normalizedRollNumber])).size) {
         throw new Error('This roll number is in IMS. Use Student Register → Fetch from IMS to review and admit the student.');
      }

      // ERP admission year is authoritative; roll numbers never determine the batch.
      const matchedBatch = await resolveStudentBatch(req.body.erp_batch_year ?? req.body.batch, req.user, transaction, req.body.gender, studentCollege);
      const studentGender = matchedBatch.gender;
      const resolvedSessionId = matchedBatch.id;
      const hostel_id = matchedBatch.hostel_id;
      if (req.adminWorkspaceSelection && Number(req.staffWorkspace.hostel.id) !== Number(hostel_id)) {
         throw new Error('This batch is assigned to a different hostel. Switch hostels before enrolling.');
      }

      // DYNAMIC ROLE RETRIEVAL: Find 'student' role ID
      const studentRole = await Role.findOne({ 
         where: { roleName: { [Op.like]: 'student' } },
         transaction 
      });
      if (!studentRole) throw new Error("Role 'student' not defined in roles table.");

      const studentRoleIds = await getStudentRoleIds(transaction);
      if (studentRoleIds.length === 0) throw new Error("Student/LAPC roles not defined in roles table.");

      let student = await User.findOne({ 
         where: { [Op.or]: [{ userMail: normalizedEmail }, { roll_number: normalizedRollNumber }] },
         transaction
      });

      if (student) {
         if (student.resident_type === 'staff') throw new Error('Staff residents do not use academic student admission or batch allocation.');
         await assertCanMove(student.userId, hostel_id, transaction);
         if (!studentRoleIds.includes(Number(student.roleId))) {
            throw new Error('This email/roll belongs to a non-student account. Use a different email/roll number.');
         }
         await student.update({
            gender: studentGender,
            hostel_id: hostel_id, 
            roleId: studentRole.roleId, // Use dynamic ID
            status: true,
            roll_number: normalizedRollNumber,
            ...(studentDepartment ? { department_name: studentDepartment } : {})
         }, { transaction });
      } else {
         const salt = await bcrypt.genSalt(10);
         const defaultPassword =
            create_with_default_password === false && password
               ? password
               : (password || '12345678');
         const hashedPassword = await bcrypt.hash(defaultPassword, salt);

         student = await User.create({
            gender: studentGender,
            userName,
            userMail: normalizedEmail,
            password: hashedPassword,
            must_change_password: true,
            roleId: studentRole.roleId, // Use dynamic ID
            hostel_id: hostel_id,
            roll_number: normalizedRollNumber,
            department_name: studentDepartment,
            status: true 
         }, { transaction });
      }

      // Check if enrollment exists and update or create
      let existingEnrollment = await Enrollment.findOne({
         where: {
            student_id: student.userId
         },
         transaction
      });

      if (!existingEnrollment) {
         await Enrollment.create({
            student_id: student.userId,
            hostel_id,
            session_id: resolvedSessionId,
            erp_batch_year: matchedBatch.erp_batch_year,
            requires_bed: !!requires_bed,
            college: studentCollege,
            department: studentDepartment,
            roll_number: normalizedRollNumber,
            status: 'active'
         }, { transaction });
      } else {
         if (normalizeCollege(existingEnrollment.college) !== studentCollege) throw new Error('The existing enrollment belongs to another college. Review it before importing or admitting this roll number.');
         await existingEnrollment.update({
            hostel_id,
            session_id: resolvedSessionId,
            erp_batch_year: matchedBatch.erp_batch_year,
            requires_bed: !!requires_bed,
            college: studentCollege,
            ...(studentDepartment ? { department: studentDepartment } : {}),
            roll_number: normalizedRollNumber,
            status: 'active'
         }, { transaction });
      }

      let allottedRoom = null;
      const hostelConfig = await Hostel.findByPk(hostel_id, {
         attributes: ['id', 'auto_allocate_on_enroll'],
         transaction
      });
      const shouldAutoAllocate = auto_allocate_room !== undefined
         ? Boolean(auto_allocate_room)
         : Boolean(hostelConfig?.auto_allocate_on_enroll);

      if (room_id) {
         const room = await HostelRoom.findOne({
            where: { id: room_id, hostel_id, is_active: true },
            include: [{ model: RoomType, attributes: ['id', 'name', 'capacity', 'is_active'], where: { is_active: true }, required: true }],
            transaction,
            lock: transaction.LOCK.UPDATE
         });
         if (!room) throw new Error('Selected room is not active in this hostel.');
         const occupants = await RoomAllotment.count({ where: { room_id: room.id, is_active: true }, transaction });
         const capacity = Number(room.RoomType?.capacity) || 0;
         if (occupants >= capacity) throw new Error(`Room ${room.room_number} is already at full capacity.`);
         await assertRoomOccupancy({ room, residents: [student], models: occupancyModels, transaction });
         const existingAllotment = await RoomAllotment.findOne({ where: { student_id: student.userId, is_active: true }, transaction });
         if (!existingAllotment) {
            await RoomAllotment.create({
               student_id: student.userId,
               room_id: room.id,
               allocation_source: 'manual',
               allotted_by: req.user?.userId || null,
               is_active: true
            }, { transaction });
            const nextCount = occupants + 1;
            await room.update({ occupancy_count: nextCount, is_occupied: nextCount > 0 }, { transaction });
            allottedRoom = { status: 'allotted', room_id: room.id, room_number: room.room_number, floor: room.floor ?? null, room_type_name: room.RoomType?.name || null };
         }
      } else if (shouldAutoAllocate) {
         allottedRoom = await allocateStudentRoom({
            studentId: student.userId,
            hostelId: hostel_id,
            sessionId: resolvedSessionId,
            department: studentDepartment ?? student.department_name,
            policyOverrides: { fill_strategy, department_rule, batch_rule, rule_enforcement },
            roomTypeId: room_type_id,
            preferredFloor: preferred_floor,
            strictFilter: Boolean(strict_filter),
            allocationSource: 'auto_enroll',
            actorId: req.user?.userId || null,
            capacityMode: 'best_effort',
            transaction
         });
      }

      await transaction.commit();
      const message = allottedRoom?.status === 'allotted'
         ? `Student registered and allotted Room ${allottedRoom.room_number}`
         : allottedRoom?.status === 'unassigned'
            ? `Student registered successfully (no room auto-assigned: ${allottedRoom.reason})`
            : 'Student registered successfully';
      res.status(201).json({
         success: true,
         message,
         data: { student_id: student.userId, allotted_room: allottedRoom }
      });
   } catch (error) {
      if (transaction) await transaction.rollback();
      res.status(400).json({ success: false, message: error.message });
   }
};

// Student roster: saved enrollments by default; explicitly requested ERP candidates are batch-scoped.
export const getStudents = async (req, res) => {
   try {
      const warden_hostel_id = getHostelId(req.user);
      if (['ims', 'erp'].includes(req.query.source)) {
         const hostelId = admissionScope(req);
         if (req.user.role !== 'admin' && !hostelId) return res.status(403).json({ success: false, message: 'Select a hostel before reviewing IMS admissions.' });
         const candidates = await previewImsAdmissions(hostelId, {
           includeRelatives: true, canOverrideGuardians: canOverrideGuardianLogin(req.user.role, req.screenPermissions?.grants),
         });
         return res.json({ success: true, data: candidates });
      }
      if (req.user.role !== 'admin' && !warden_hostel_id) return res.status(403).json({ success: false, message: 'Assign a hostel before fetching students.' });

      // Saved local enrollments provide stable user IDs and the current batch/hostel roster.
      const enrollmentYear = req.query.enrollment_year?.toString().trim();
      const studentRoleIds = await getStudentRoleIds();

      const numericYear = /^\d{4}$/.test(enrollmentYear || '') ? Number(enrollmentYear) : null;
      // Staff residents have no academic enrollment; ?resident=staff lists them instead of students.
      const staffOnly = req.query.resident === 'staff';
      // ?include=staff lists enrolled students plus staff residents in one roster.
      const withStaff = !staffOnly && req.query.include === 'staff';
      const enrollmentInclude = {
         model: Enrollment,
         as: 'tbl_Enrollment',
         where: { status: 'active', ...(warden_hostel_id ? { hostel_id: warden_hostel_id } : {}) },
         required: !staffOnly && !withStaff,
         include: [
            {
              model: Session,
              attributes: ['name', 'erp_batch_year'],
              where: enrollmentYear
                ? {
                    [Op.or]: [
                      { name: enrollmentYear },
                      ...(numericYear
                        ? [{ erp_batch_year: numericYear }, { name: { [Op.like]: `${enrollmentYear}-%` } }]
                        : [])
                    ]
                  }
                : undefined,
              required: Boolean(enrollmentYear)
            }
         ]
      };


      const studentsWithModels = await User.findAll({
         where: { 
            ...(warden_hostel_id ? { hostel_id: warden_hostel_id } : {}),
            status: true,
            roleId: { [Op.in]: studentRoleIds },
            ...(staffOnly ? { resident_type: 'staff' } : {})
         },
         attributes: { exclude: ['password'] },
         include: [
            enrollmentInclude,
            {
                model: RoomAllotment,
                as: 'tbl_RoomAllotments',
                where: { is_active: true },
                required: false,
                include: [{ model: HostelRoom, attributes: ['id', 'room_number', 'floor', 'room_type_id'],
                  include: [{ model: RoomType, attributes: ['name'] }] }]
            }
         ],
         order: [['userName', 'ASC']] 
      });

      const roster = withStaff
         ? studentsWithModels.filter(s => s.resident_type === 'staff' || s.tbl_Enrollment?.length)
         : studentsWithModels;
      const formattedData = roster.map(s => {
         const plain = s.get({ plain: true });
         const activeRoom = plain.tbl_RoomAllotments && plain.tbl_RoomAllotments.length > 0 
            ? plain.tbl_RoomAllotments[0].HostelRoom 
            : null;
         const enrollmentSessionName = plain.tbl_Enrollment?.[0]?.Session?.name || null;

         return {
            ...plain,
            id: plain.userId, 
            userId: plain.userId,
            username: plain.userName,
            registerNumber: plain.roll_number,
            session: enrollmentSessionName || 'N/A',
            enrollment_year: enrollmentSessionName,
            session_id: plain.tbl_Enrollment?.[0]?.session_id || null,
            erp_batch_year: plain.tbl_Enrollment?.[0]?.erp_batch_year ?? null,
            college: plain.tbl_Enrollment?.[0]?.college || 'N/A',
            department: plain.department_name || plain.tbl_Enrollment?.[0]?.department || null,
            room_number: activeRoom ? activeRoom.room_number : null
         };
      });

      // Send the response
      return res.status(200).json({
         success: true,
         data: formattedData
      });

   } catch (error) {
      console.error('Warden GetStudents Error:', error);
      res.status(500).json({ success: false, message: error.message });
   }
};

// backend/controllers/wardenController.js

export const bulkEnrollStudents = async (req, res) => {
  const autoAllocateOverride = req.body.auto_allocate_room !== undefined ? Boolean(req.body.auto_allocate_room) : null;
  const studentOrder = req.body.student_order ?? req.body.policy_overrides?.student_order ?? 'default';
  const departmentOrder = req.body.department_order ?? req.body.policy_overrides?.department_order ?? 'none';
  const ordering = { student_order: studentOrder, department_order: departmentOrder };
  try {
    normalizeAllocationPolicy(ordering);
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
  const policyOverrides = {
    ...ordering,
    fill_strategy: req.body.fill_strategy ?? req.body.policy_overrides?.fill_strategy,
    department_rule: req.body.department_rule ?? req.body.policy_overrides?.department_rule,
    batch_rule: req.body.batch_rule ?? req.body.policy_overrides?.batch_rule,
    rule_enforcement: req.body.rule_enforcement ?? req.body.policy_overrides?.rule_enforcement,
  };
  if (['ims', 'api'].includes(req.body.import_source ?? 'ims')) {
    const hostelId = admissionScope(req);
    if (req.user.role !== 'admin' && !hostelId) return res.status(403).json({ success: false, message: 'Select a hostel before importing from IMS.' });
    const overrideTutorApproval = req.user.role === 'admin' && Boolean(req.body.override_tutor_approval);
    const { students } = req.body;
    if (!Array.isArray(students) || !students.length || students.length > 250) {
      return res.status(400).json({ success: false, message: 'Select between 1 and 250 students.' });
    }
    const results = { successful: 0, skipped: 0, roomsAllocated: 0, unassignedStudents: [], errors: [] };
    let orderedStudents = students;
    let imsRows;
    if (studentOrder !== 'default' || departmentOrder !== 'none') {
      try {
        imsRows = await findImsStudentsByRolls(students.map(student => student?.roll_number));
      } catch (error) {
        console.error('Unable to load IMS students for room allocation:', error.message);
        return res.status(500).json({ success: false, message: 'Unable to load IMS students for import.' });
      }
      orderedStudents = orderStudentsForAllocation(students.map((student, index) => {
        const roll = normalizeRoll(student?.roll_number);
        const row = imsRows.get(roll);
        return { student, student_id: index + 1, roll_number: roll, name: row?.name, department: row?.department };
      }), ordering).map(item => item.student);
    }
    for (const student of orderedStudents) {
      const roll = normalizeRoll(student?.roll_number);
      try {
        const selections = student?.guardian_login_overrides ?? [];
        const guardianOverridesOnly = student?.guardian_overrides_only === true;
        if (!Array.isArray(selections) || selections.some(selection =>
          (!Number.isSafeInteger(selection?.relation_id) && typeof selection?.relation_id !== 'string') ||
          !/^\d{1,32}$/.test(String(selection.relation_id)) || typeof selection.phone !== 'string') ||
          new Set(selections.map(selection => String(selection.relation_id))).size !== selections.length ||
          (guardianOverridesOnly && !selections.length)) {
          throw new Error('Select valid, distinct IMS guardian records to override.');
        }
        if (selections.length && !canOverrideGuardianLogin(req.user.role, req.screenPermissions?.grants)) {
          throw new Error('Students edit permission is required to override guardian sign-in.');
        }
        const row = imsRows ? imsRows.get(roll) : await findImsStudent(roll);
        const provisioned = await provisionImsStudent(row, {
          hostelId: hostelId || (student?.hostel_id ? Number(student.hostel_id) : null),
          sessionId: student?.session_id,
          requiresBed: student?.requires_bed,
          updateName: true,
          overrideTutorApproval,
          guardianLoginOverrides: selections.map(selection => ({ relationId: String(selection.relation_id), phone: selection.phone })),
          guardianOverridesOnly,
          allocateExistingRoom: req.body.import_source !== 'ims',
          autoAllocateRoom: autoAllocateOverride,
          roomTypeId: student?.room_type_id ?? req.body.room_type_id ?? null,
          preferredFloor: student?.preferred_floor ?? req.body.preferred_floor ?? null,
          policyOverrides,
          actorId: req.user?.userId || null,
        });
        results.successful++;
        if (provisioned.guardianOverrideIds?.length) {
          (results.guardianOverrides ??= []).push({ roll_number: roll, relation_ids: provisioned.guardianOverrideIds });
        }
        if (provisioned?.allottedRoom?.status === 'allotted') results.roomsAllocated++;
        else if (provisioned?.allottedRoom?.status === 'unassigned') {
          results.unassignedStudents.push({ roll_number: roll, reason: provisioned.allottedRoom.reason });
        }
      } catch (error) {
        results.errors.push({ name: roll, error: error.name?.startsWith('Sequelize') ? 'Unable to save admission.' : error.message });
      }
    }
    return res.json({ success: true, data: results });
  }
  const transaction = await sequelize.transaction();
  try {
    const { students = [], college: defaultCollege } = req.body;
    const importSettings = studentImportSettings(req.body);

    if (!Array.isArray(students) || students.length === 0) {
      throw new Error("No student records provided for bulk enrollment.");
    }

    const necRolls = students.filter(student => {
      try { return normalizeCollege(student.college ?? defaultCollege) === 'nec'; } catch { return false; }
    }).map(student => student.roll_number || student.roll);
    const imsCandidates = await findImsStudentsByRolls(necRolls);

    // Get Student Role ID dynamically
    const studentRole = await Role.findOne({ 
       where: { roleName: { [Op.like]: 'student' } },
       transaction 
    });
    if (!studentRole) throw new Error("Role 'student' not defined in roles table.");

    const studentRoleIds = await getStudentRoleIds(transaction);
    if (studentRoleIds.length === 0) throw new Error("Student/LAPC roles not defined in roles table.");

    const actorHostelId = getHostelId(req.user);
    const actorHostel = actorHostelId
      ? await Hostel.findByPk(actorHostelId, { transaction })
      : null;
    const effectiveBulkPolicy = (() => {
      try { return normalizeAllocationPolicy(policyOverrides, actorHostel); }
      catch { return {}; }
    })();
    const orderedStudents = orderStudentsForAllocation(
      students.map((s, idx) => ({
        ...s,
        student_id: idx + 1,
        department: normalizeDepartment(s.department ?? s.department_name),
        session_id: s.session_id ?? null,
      })),
      effectiveBulkPolicy
    );

    const results = { successful: 0, skipped: 0, roomsAllocated: 0, unassignedStudents: [], errors: [] };
    for (const studentData of orderedStudents) {
      try {
        const outcome = await sequelize.transaction({ transaction }, async transaction => {
          const rawType = String(studentData.student_type || studentData.studentType || studentData.type || 'hosteller').trim().toLowerCase();
          if (rawType && rawType !== 'hosteller') {
            results.skipped++;
            return { imported: false };
          }

          const rawName = studentData.userName || studentData.name || '';
          const studentName = rawName.trim().toUpperCase();
          const normalizedRollNumber = String(studentData.roll_number || studentData.roll || '').trim();
          const studentDepartment = normalizeDepartment(studentData.department ?? studentData.department_name);
          const studentCollege = assertAdmissionSource(studentData.college ?? defaultCollege, importSettings.source);
          if (studentCollege === 'nec' && imsCandidates.has(normalizeRoll(normalizedRollNumber))) {
            throw new Error('This roll number is in IMS. Review and admit the student from Student Register → Fetch from IMS.');
          }
          const defaultDomain = studentCollege === 'lapc' ? 'lapc.edu.in' : 'nec.edu.in';
          const generatedEmail = normalizedRollNumber ? `${normalizedRollNumber}@${defaultDomain}`.toLowerCase() : '';
          const normalizedEmail = String(studentData.email || studentData.userMail || generatedEmail).trim().toLowerCase();
          const matchedBatch = await resolveStudentBatch(studentData.erp_batch_year ?? studentData.batch, req.user, transaction, studentData.gender, studentCollege);
          const studentGender = matchedBatch.gender;
          const resolvedSessionId = matchedBatch.id;
          const hostel_id = matchedBatch.hostel_id;
          if (req.adminWorkspaceSelection && Number(req.staffWorkspace.hostel.id) !== Number(hostel_id)) {
             throw new Error('This batch is assigned to a different hostel. Switch hostels before enrolling.');
          }
          const roomNumber = String(studentData.room_number ?? '').trim();
          const requiresBed = Boolean(studentData.requires_bed) || Boolean(roomNumber);

          if (!studentName) {
            throw new Error(`Student name is required for roll ${normalizedRollNumber || 'unknown'}`);
          }
          if (!normalizedRollNumber) {
            throw new Error(`Roll number is required for student ${studentName}`);
          }

          // 1. Create/Update User (Login Credentials)
          let user = await User.findOne({
            where: { [Op.or]: [{ roll_number: normalizedRollNumber }, { userMail: normalizedEmail }] },
            transaction
          });

          if (!user) {
            const studentPass = await bcrypt.hash(importedStudentPassword(studentData, importSettings), 10);
            user = await User.create({
              gender: studentGender,
              userName: studentName,
              userMail: normalizedEmail,
              password: studentPass,
              must_change_password: true,
              roleId: studentRole.roleId,
              hostel_id,
              roll_number: normalizedRollNumber,
              department_name: studentDepartment,
              status: true
            }, { transaction });
          } else if (!studentRoleIds.includes(Number(user.roleId))) {
            throw new Error(`Existing account for ${normalizedRollNumber} is not a student account`);
          } else {
            if (user.resident_type === 'staff') throw new Error('Staff residents do not use academic student admission or batch allocation.');
            await assertCanMove(user.userId, hostel_id, transaction);
            await user.update({
              gender: studentGender,
              hostel_id,
              roleId: studentRole.roleId,
              status: true,
              roll_number: normalizedRollNumber,
              ...(studentDepartment ? { department_name: studentDepartment } : {})
            }, { transaction });
          }

          // 2. Create/Update Enrollment Record (The Batch/Session link)
          let existingEnrollment = await Enrollment.findOne({
            where: { student_id: user.userId },
            transaction
          });

          if (!existingEnrollment) {
            await Enrollment.create({
              student_id: user.userId,
              hostel_id,
              session_id: resolvedSessionId,
              erp_batch_year: matchedBatch.erp_batch_year,
              roll_number: normalizedRollNumber,
              college: studentCollege || 'nec',
              department: studentDepartment,
              requires_bed: requiresBed,
              status: 'active'
            }, { transaction });
          } else {
            if (normalizeCollege(existingEnrollment.college) !== studentCollege) throw new Error('The existing enrollment belongs to another college. Review it before importing this roll number.');
            await existingEnrollment.update({
              hostel_id,
              session_id: resolvedSessionId,
              erp_batch_year: matchedBatch.erp_batch_year,
              requires_bed: requiresBed,
              college: studentCollege || 'nec',
              ...(studentDepartment ? { department: studentDepartment } : {}),
              roll_number: normalizedRollNumber,
              status: 'active'
            }, { transaction });
          }
          let roomResult = null;
          if (roomNumber) {
            await importStudentRoom({
              studentId: user.userId,
              hostelId: hostel_id,
              roomNumber,
              transaction,
              HostelRoom,
              RoomType,
              RoomAllotment,
              User
            });
          } else {
            const targetHostel = Number(hostel_id) === Number(actorHostel?.id)
              ? actorHostel
              : await Hostel.findByPk(hostel_id, { attributes: ['id', 'auto_allocate_on_enroll'], transaction });
            const shouldAuto = autoAllocateOverride !== null
              ? autoAllocateOverride
              : Boolean(targetHostel?.auto_allocate_on_enroll);
            if (shouldAuto) {
              roomResult = await allocateStudentRoom({
                studentId: user.userId,
                hostelId: hostel_id,
                sessionId: resolvedSessionId,
                department: studentDepartment ?? user.department_name,
                policyOverrides,
                roomTypeId: studentData.room_type_id ?? req.body.room_type_id ?? null,
                preferredFloor: studentData.preferred_floor ?? req.body.preferred_floor ?? null,
                allocationSource: 'auto_enroll',
                actorId: req.user?.userId || null,
                capacityMode: 'best_effort',
                transaction
              });
            }
          }
          return { imported: true, roomResult, roll: normalizedRollNumber };
        });
        if (outcome?.imported) {
          results.successful++;
          if (outcome.roomResult?.status === 'allotted') results.roomsAllocated++;
          else if (outcome.roomResult?.status === 'unassigned') {
            results.unassignedStudents.push({ roll_number: outcome.roll, reason: outcome.roomResult.reason });
          }
        }
      } catch (err) {
        results.errors.push({ name: studentData.userName || studentData.name || studentData.roll_number, error: err.message });
      }
    }

    await transaction.commit();
    res.status(200).json({ success: true, data: results });
  } catch (error) {
    if (transaction) await transaction.rollback();
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// ==========================================
// ATTENDANCE SUMMARY
// ==========================================
export const getAttendanceSummary = async (req, res) => {
  try {
    const date = req.query.date;
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const totalStudents = await User.count({
      where: { roleId: { [Op.in]: await getStudentRoleIds() }, hostel_id, status: 'Active' }
    });

    const presentCount = await Attendance.count({
      where: { date, status: 'P', hostel_id }
    });

    res.json({
      success: true,
      data: {
        date,
        totalStudents,
        present: presentCount,
        absent: Math.max(0, totalStudents - presentCount)
      }
    });
  } catch (error) {
    console.error('Attendance summary error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==========================================
// ROOM MANAGEMENT
// ==========================================
export const getAvailableRooms = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);
      
      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const rooms = await HostelRoom.findAll({
         where: { hostel_id, is_active: true, availability: 'available' },
         include: [
            { model: RoomType, attributes: ['name', 'capacity'], required: true },
            occupancyAllotments({ RoomAllotment, User }),
         ],
         order: [
            [sequelize.literal('`HostelRoom`.`occupancy_count` > 0'), 'DESC'], // Use direct column reference for literal
            ['room_number', 'ASC']
         ]
      });
      const data = rooms.map(room => {
         const { tbl_RoomAllotments, ...plain } = room.toJSON();
         return { ...plain, occupancy: roomState(room) };
      }).filter(room => room.occupancy.openSlots > 0);
      res.json({ success: true, data });
   } catch (error) {
      console.error('Error fetching rooms for allotment:', error);
      res.status(500).json({ success: false, message: 'Server error: ' + error.message });
   }
};

export const allotRoom = async (req, res) => {
   try {
      const { student_id, room_id } = req.body;
      const hostelId = getHostelId(req.user);
      if (!hostelId) throw new Error('Hostel binding missing.');
      await assignStudentsToRoom({
         roomId: room_id, studentIds: [student_id], hostelId, actorId: req.user?.userId || null,
         models: { HostelRoom, RoomType, RoomAllotment, RoomRequest, User, Role, sequelize },
      });
      res.status(201).json({ success: true, message: 'Room allotted successfully.' });
   } catch (error) {
      console.error('Error in room allotment:', error);
      res.status(400).json({ success: false, message: error.message });
   }
};

export const getRoomOccupants = async (req, res) => {
   try {
      const { id } = req.params;
      const hostel_id = getHostelId(req.user);
      if (!hostel_id) return res.status(403).json({ success: false, message: 'Hostel binding missing.' });

      const roomAllotments = await RoomAllotment.findAll({
         where: { 
            room_id: id, 
            is_active: true 
         },
         include: [
            { model: HostelRoom, where: { hostel_id }, attributes: [], required: true },
            {
               model: User,
               as: 'AllotmentStudent',
               where: { hostel_id },
               required: true,
               attributes: ['userId', 'userName', 'userMail', 'profile_picture', 'roll_number']
            }
         ]
      });

      const occupants = roomAllotments.map(allotment => allotment.AllotmentStudent);

      res.json({ 
         success: true, 
         data: occupants 
      });
   } catch (error) {
      console.error('Error fetching room occupants:', error);
      res.status(500).json({ 
         success: false, 
         message: 'Server error: ' + error.message 
      });
   }
};

export const fetchAvailableRooms = async () => {
   // This function appears to be client-side code, not a backend controller.
   // Assuming `wardenAPI` and `setRoomsLoading`/`setAvailableRooms`/`setMessage` are defined in the frontend context.
   // If this is intended to be run in Node.js, these external dependencies would need to be mocked or replaced.
   try {
      // Assuming setRoomsLoading is defined in the calling context
      // setRoomsLoading(true); 
      // const response = await wardenAPI.getAvailableRooms();
      // console.log('Available rooms from API:', response.data.data);
      
      // const roomsData = response.data.data || [];
      
      // const roomsWithOccupants = await Promise.all(
      //    roomsData.map(async (room) => {
      //       try {
      //          const occupantsResponse = await wardenAPI.getRoomOccupants(room.id);
      //          const occupants = occupantsResponse.data.data || [];
               
      //          const capacity = room.RoomType?.capacity || 0;
      //          const occupantCount = occupants.length;
               
      //          return {
      //             ...room,
      //             current_occupants: occupantCount,
      //             spacesLeft: Math.max(0, capacity - occupantCount),
      //             occupants
      //          };
      //       } catch (error) {
      //          console.error(`Error fetching occupants for room ${room.id}:`, error);
      //          return {
      //             ...room,
      //             current_occupants: room.occupancy_count || 0,
      //             spacesLeft: Math.max(0, (room.RoomType?.capacity || 0) - (room.occupancy_count || 0)),
      //             occupants: []
      //          };
      //       }
      //    })
      // );

      // console.log('Rooms with occupants data:', roomsWithOccupants);
      // setAvailableRooms(roomsWithOccupants);
      console.warn("fetchAvailableRooms is a client-side function and cannot be executed on the server.");
   } catch (error) {
      console.error('Error fetching available rooms:', error);
      // Assuming setMessage is defined in the calling context
      // setMessage({ 
      //    type: 'error', 
      //    text: 'Failed to fetch available rooms. Please try again.' 
      // });
   } finally {
      // Assuming setRoomsLoading is defined in the calling context
      // setRoomsLoading(false);
   }
};

// ==========================================
// ROOM TYPE MANAGEMENT
// ==========================================
export const createRoomTypeWarden = async (req, res) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const capacity = Number(req.body.capacity);
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    if (!name || name.length > 100 || !Number.isInteger(capacity) || capacity < 1 || capacity > 1000 || typeof req.body.capacity === 'boolean' || description.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Enter a template name (up to 100 characters), a whole-number capacity from 1 to 1000, and a description of at most 2000 characters.'
      });
    }

    const exists = await RoomType.findOne({ where: { name, hostel_id, is_active: true } });
    if (exists) {
      return res.json({ success: true, data: exists });
    }

    const roomType = await RoomType.create({
      name,
      capacity,
      description,
      hostel_id
    });

    return res.status(201).json({
      success: true,
      data: roomType,
      message: 'Room type created successfully'
    });

  } catch (error) {
    console.error('Warden room type creation error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

export const getLayout = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    
    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const layout = await HostelLayout.findOne({
      where: { hostel_id }
    });
    res.json({ success: true, data: layout });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const saveLayout = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    
    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const body = { ...req.body, hostel_id };

    let row = await HostelLayout.findOne({ where: { hostel_id } });

    if (row) {
      await row.update(body);
    } else {
      row = await HostelLayout.create(body);
    }

    res.json({ success: true, data: row });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getRoomTypesWarden = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    const { search } = req.query;

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    let whereClause = { hostel_id, is_active: true };

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    const roomTypes = await RoomType.findAll({
      where: whereClause,
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: roomTypes });
  } catch (error) {
    console.error('Warden room types fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateRoomTypeWarden = async (req, res) => {
  try {
    const { id } = req.params;
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const capacity = Number(req.body.capacity);
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    if (!name || name.length > 100 || !Number.isInteger(capacity) || capacity < 1 || capacity > 1000 || typeof req.body.capacity === 'boolean' || description.length > 2000) {
      return res.status(400).json({ success: false, message: 'Enter a template name (up to 100 characters), a whole-number capacity from 1 to 1000, and a description of at most 2000 characters.' });
    }

    const roomType = await sequelize.transaction(async transaction => {
      // Serialize template changes with bulk room creation in this hostel.
      await Hostel.findByPk(hostel_id, { transaction, lock: transaction.LOCK.UPDATE });
      const template = await RoomType.findOne({ where: { id, hostel_id, is_active: true }, transaction, lock: transaction.LOCK.UPDATE });
      if (!template) throw Object.assign(new Error('Room type not found'), { status: 404 });
      const duplicate = await RoomType.findOne({ where: { hostel_id, name, is_active: true, id: { [Op.ne]: id } }, transaction });
      if (duplicate) throw Object.assign(new Error('A room template with this name already exists in your hostel.'), { status: 400 });
      const rooms = await HostelRoom.findAll({ where: { room_type_id: id, hostel_id }, transaction, lock: transaction.LOCK.UPDATE });
      for (const room of rooms) {
        const occupants = await RoomAllotment.count({ where: { room_id: room.id, is_active: true }, transaction });
        const occupied = Math.max(occupants, Number(room.occupancy_count) || 0);
        if (capacity < occupied) throw Object.assign(new Error(`Capacity cannot be below ${occupied}: room ${room.room_number} already has that many occupied beds.`), { status: 400 });
      }
      await template.update({ name, capacity, description }, { transaction });
      return template;
    });

    res.json({
      success: true,
      data: roomType,
      message: 'Room type updated successfully'
    });
  } catch (error) {
    console.error('Warden room type update error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error' });
  }
};

export const deleteRoomTypeWarden = async (req, res) => {
  try {
    const { id } = req.params;
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    await archiveRoomTemplate(id, hostel_id, { sequelize, Hostel, RoomType, HostelRoom });
    
    res.json({
      success: true,
      message: 'Room type deleted successfully'
    });
  } catch (error) {
    console.error('Warden room type deletion error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error' });
  }
};

// ==========================================
// ROOM CRUD (WARDEN)
// ==========================================
export const createRoomWarden = async (req, res) => {
  try {
    const { room_type_id, room_number, floor, layout_slot, is_active } = req.body;
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    if (!room_type_id || !room_number) {
      return res.status(400).json({
        success: false,
        message: 'Room type and room number are required'
      });
    }
    
    if (layout_slot) {
      const conflict = await HostelRoom.findOne({
        where: { hostel_id, layout_slot }
      });
      if (conflict) {
        return res.status(400).json({
          success: false,
          message: 'Another room already occupies this layout slot',
        });
      }
    }

    const existingRoom = await HostelRoom.findOne({
      where: { hostel_id, room_number }
    });

    if (existingRoom) {
      return res.status(400).json({
        success: false,
        message: 'Room number already exists in this hostel'
      });
    }

    const roomType = await RoomType.findOne({ where: { id: room_type_id, hostel_id, is_active: true } });
    if (!roomType) {
      return res.status(404).json({
        success: false,
        message: 'Invalid room type for this hostel'
      });
    }

    let roomCategory;
    try {
      roomCategory = await resolveRoomCategory({ value: req.body.room_category, models: occupancyModels });
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message });
    }

    const room = await HostelRoom.create({
      ...(roomCategory ? { room_category: roomCategory } : {}),
      hostel_id,
      room_type_id,
      room_number,
      floor,
      layout_slot,
      is_active: is_active ?? true,
    });

    const roomWithDetails = await HostelRoom.findByPk(room.id, {
      include: [
        { model: Hostel, attributes: ['id', 'name'] },
        { model: RoomType, attributes: ['id', 'name', 'capacity'] }
      ]
    });

    res.status(201).json({
      success: true,
      data: roomWithDetails,
      message: 'Room created successfully'
    });
  } catch (error) {
    console.error('Warden room creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getRoomsWarden = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    const { room_type_id, search, is_occupied } = req.query;

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    let whereClause = { hostel_id };

    if (search) {
      whereClause.room_number = { [Op.like]: `%${search}%` };
    }

    const rooms = await HostelRoom.findAll({
      where: whereClause,
      include: [
        { model: Hostel, attributes: ['id', 'name'] },
        { model: RoomType, attributes: ['id', 'name', 'capacity'] },
        occupancyAllotments({ RoomAllotment, User }),
      ],
      order: [['createdAt', 'DESC']]
    });

    const data = rooms.map(room => {
      const { tbl_RoomAllotments, ...plain } = room.toJSON();
      return { ...plain, occupancy: roomState(room) };
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Warden rooms fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateRoomWarden = async (req, res) => {
  try {
    const { id } = req.params;
    const { room_type_id, room_number, floor, layout_slot, is_active } = req.body;
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const room = await HostelRoom.findOne({ where: { id, hostel_id } });

    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Room not found'
      });
    }

    // Reactivate if inactive
    if (!room.is_active) {
      await room.update({ is_active: true });
    }

    if (room_type_id) {
      const roomType = await RoomType.findOne({ where: { id: room_type_id, hostel_id, is_active: true } });
      if (!roomType) {
        return res.status(404).json({
          success: false,
          message: 'Invalid room type for this hostel'
        });
      }
    }

    if (room_number && room_number !== room.room_number) {
      const existingRoom = await HostelRoom.findOne({
        where: { hostel_id, room_number }
      });
      if (existingRoom) {
        return res.status(400).json({
          success: false,
          message: 'Room number already exists in this hostel'
        });
      }
    }
    
    if (layout_slot) {
      const conflict = await HostelRoom.findOne({
        where: {
          hostel_id,
          layout_slot,
          id: { [Op.ne]: id },
        },
      });
      if (conflict) {
        return res.status(400).json({
          success: false,
          message: 'Another room already occupies this layout slot',
        });
      }
    }

    let roomCategory;
    try {
      roomCategory = await resolveRoomCategory({ value: req.body.room_category, room, models: occupancyModels });
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message });
    }

    await room.update({
      room_type_id,
      room_number,
      floor,
      layout_slot,
      is_active: is_active ?? room.is_active,
      ...(roomCategory ? { room_category: roomCategory } : {}),
    });

    const updatedRoom = await HostelRoom.findByPk(id, {
      include: [
        { model: Hostel, attributes: ['id', 'name'] },
        { model: RoomType, attributes: ['id', 'name', 'capacity'] }
      ]
    });

    res.json({
      success: true,
      data: updatedRoom,
      message: 'Room updated successfully'
    });
  } catch (error) {
    console.error('Warden room update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteRoomWarden = async (req, res) => {
  try {
    const { id } = req.params;
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const room = await HostelRoom.findOne({ where: { id, hostel_id } });

    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Room not found'
      });
    }

    if (room.is_occupied) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete occupied room'
      });
    }

    await room.update({ is_active: false });

    res.json({
      success: true,
      message: 'Room deactivated successfully'
    });
  } catch (error) {
    console.error('Warden room deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ==========================================
// DASHBOARD STATISTICS
// ==========================================
export const getDashboardStats = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);
      
      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      // Resolve configured Student/LAPC roles rather than assuming a numeric role ID.
      const totalStudents = await User.count({ 
         where: { roleId: { [Op.in]: await getStudentRoleIds() }, hostel_id, status: 'Active' }
      });

      // Room Occupancy Stats
      const roomAnalysis = await getDetailedRoomOccupancyAnalysis({
        Hostel,
        HostelRoom,
        RoomType,
        Enrollment,
        RoomAllotment,
        User,
        RoomRequest,
        Session,
        hostelId: hostel_id,
      });
      const {
        totalRooms,
        occupiedRooms,
        availableRooms,
        emptyRooms,
        fullRooms,
        partiallyOccupiedRooms,
        roomsWithVacancy,
        roomOccupancyRate,
        totalBeds: totalCapacity,
        occupiedBeds,
        availableBeds,
      } = roomAnalysis.summary;

      // Leave Request Stats for Chart
      const leaveCounts = await Leave.findAll({
         attributes: ['status', [sequelize.fn('COUNT', sequelize.col('Leave.id')), 'count']],
         include: [{
            model: User,
            as: 'Student',
            where: { hostel_id },
            attributes: [],
            required: true
         }],
         group: ['status'],
         raw: true
      });
      const leaveStatus = leaveCounts.reduce((acc, curr) => {
         acc[curr.status] = parseInt(curr.count) || 0;
         return acc;
      }, { pending: 0, approved: 0, rejected: 0 });
      const totalLeaves = leaveCounts.reduce((sum, curr) => sum + (parseInt(curr.count) || 0), 0);

      // Complaint Status Stats for Chart
      const complaintCounts = await Complaint.findAll({
         attributes: ['status', [sequelize.fn('COUNT', sequelize.col('Complaint.id')), 'count']],
         include: [{
            model: User,
            as: 'Student',
            where: { hostel_id },
            attributes: [],
            required: true
         }],
         group: ['status'],
         raw: true
      });
      const complaintStatus = complaintCounts.reduce((acc, curr) => {
         acc[curr.status] = parseInt(curr.count) || 0;
         return acc;
      }, { submitted: 0, in_progress: 0, resolved: 0, closed: 0 });
      const totalComplaints = complaintCounts.reduce((sum, curr) => sum + (parseInt(curr.count) || 0), 0);

      // Quick Actions
      const pendingLeaves = PENDING_LEAVE_STATUSES.reduce((sum, key) => sum + (leaveStatus[key] || 0), 0);
      const pendingComplaints = (complaintStatus.submitted || 0) + (complaintStatus.in_progress || 0);

      const recentLeaves = await Leave.findAll({
         where: { 
            createdAt: { [Op.gte]: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
         },
         include: [{ 
            model: User, 
            as: 'Student', 
            where: { hostel_id },
            attributes: ['userId', 'userName'], 
            required: true 
         }],
         order: [['createdAt', 'DESC']],
         limit: 5
      });
      
      const recentComplaints = await Complaint.findAll({
         where: { 
            createdAt: { [Op.gte]: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
         },
         include: [{ 
            model: User, 
            as: 'Student', 
            where: { hostel_id },
            attributes: ['userId', 'userName'], 
            required: true 
         }],
         order: [['createdAt', 'DESC']],
         limit: 5
      });

      const today = moment.utc().format('YYYY-MM-DD');
      const firstAttendanceDay = moment.utc(today, 'YYYY-MM-DD').subtract(6, 'days').format('YYYY-MM-DD');

      const attendanceCounts = await Attendance.findAll({
         attributes: ['date', 'status', [sequelize.fn('COUNT', sequelize.col('Attendance.id')), 'count']],
         where: {
            date: { [Op.between]: [firstAttendanceDay, today] },
            hostel_id,
            [Op.or]: [{ is_monthly: false }, { is_monthly: null }]
         },
         include: [{
            model: User,
            as: 'Student',
            where: { hostel_id },
            attributes: [],
            required: true
         }],
         group: ['Attendance.date', 'Attendance.status'],
         raw: true
      });

      const countsByDate = new Map();
      for (const { date, status, count } of attendanceCounts) {
         const counts = countsByDate.get(date) || { P: 0, A: 0, OD: 0 };
         counts[status] = Number(count) || 0;
         countsByDate.set(date, counts);
      }
      const attendanceStatus = countsByDate.get(today) || { P: 0, A: 0, OD: 0 };
      const totalTodayAttendance = Object.values(attendanceStatus).reduce((sum, count) => sum + count, 0);
      const attendanceTrend = Array.from({ length: 7 }, (_, index) => {
         const date = moment.utc(firstAttendanceDay, 'YYYY-MM-DD').add(index, 'days').format('YYYY-MM-DD');
         const counts = countsByDate.get(date);
         const total = counts ? counts.P + counts.A + counts.OD : 0;
         return { date, presentRate: total ? Math.round(counts.P / total * 100) : null };
      });

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const pendingReductions = await DayReductionRequest.count({ where: { hostel_id, status: 'pending_admin' } });
      const pendingOutpasses = await Outpass.count({ where: { hostel_id, status: 'pending' } });
      const outsideOutpasses = await Outpass.count({ where: { hostel_id, status: 'outside' } });
      const completedTodayOutpasses = await Outpass.count({
        where: {
          hostel_id,
          status: { [Op.in]: ['completed', 'late_return'] },
          return_time: { [Op.gte]: todayStart }
        }
      });
      const lateReturnOutpasses = await Outpass.count({ where: { hostel_id, status: 'late_return' } });

      res.json({
         success: true,
         data: {
            totalStudents,
            totalRooms,
            occupiedRooms,
            availableRooms,
            emptyRooms,
            fullRooms,
            partiallyOccupiedRooms,
            roomsWithVacancy,
            roomOccupancyRate,
            roomAnalysis,
            totalCapacity,
            occupiedBeds,
            availableBeds,
            
            pendingLeaves,
            pendingReductions,
            totalLeaves,
            leaveStatus,

            pendingComplaints,
            totalComplaints,
            complaintStatus,

            recentLeaves,
            recentComplaints,

            attendanceStatus,
            totalTodayAttendance,
            attendanceTrend,

            outpasses: {
              pending: pendingOutpasses,
              outside: outsideOutpasses,
              completedToday: completedTodayOutpasses,
              lateReturn: lateReturnOutpasses
            }
         }
      });
   } catch (error) {
      console.error('Dashboard stats error:', error);
      res.status(500).json({ success: false, message: 'Server error: ' + error.message });
   }
};

export const getWardenRoomOccupancyDetails = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);
      if (!hostel_id) {
         return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }
      const { floor, room_type_id, status, search, category, availability } = req.query;
      const result = await listRoomOccupancyDetails({
         Hostel,
         HostelRoom,
         RoomType,
         RoomAllotment,
         User,
         hostelId: hostel_id,
         floor,
         roomTypeId: room_type_id,
         status,
         search,
         category,
         availability,
      });
      res.json({ success: true, data: result.rooms, summary: result.summary });
   } catch (error) {
      if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
      console.error('Warden room occupancy details error:', error);
      res.status(500).json({ success: false, message: 'Server error: ' + error.message });
   }
};

// ==========================================
// BULK MONTH-END MANDAYS
// ==========================================
export const bulkMonthEndMandays = async (req, res) => res.status(410).json({ success: false, message: 'Manual month-end reductions are retired. Submit a documented reduction request for warden or admin approval.' });

// ==========================================
// MONTHLY ATTENDANCE
// ==========================================
export const getMonthlyAttendance = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    const threeMonthsAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const totalStudents = await User.count({ 
      where: { roleId: { [Op.in]: await getStudentRoleIds() }, hostel_id, status: 'Active' }
    });
    
    if (totalStudents === 0) {
      return res.json({ success: true, data: [] });
    }

    // Fetch holidays in the period to calculate operational days per month
    const holidays = await Holiday.findAll({
      where: {
        hostel_id,
        date: { [Op.gte]: threeMonthsAgo }
      },
      raw: true
    });

    // Group holiday counts by year-month
    const holidayCounts = {};
    holidays.forEach(holiday => {
      const date = new Date(holiday.date);
      const year = date.getFullYear();
      const month = date.getMonth() + 1;
      const key = `${year}-${month}`;
      holidayCounts[key] = (holidayCounts[key] || 0) + 1;
    });

    // Retrieve attendance counts per month
    const monthlyAttendanceRaw = await Attendance.findAll({
      attributes: [
        [sequelize.fn('YEAR', sequelize.col('date')), 'year'],
        [sequelize.fn('MONTH', sequelize.col('date')), 'month'],
        [sequelize.fn('SUM', sequelize.col('totalManDays')), 'totalPresentDays']
      ],
      where: {
        date: { [Op.gte]: threeMonthsAgo },
        hostel_id,
        totalManDays: { [Op.ne]: null } 
      },
      include: [{ model: User, as: 'Student', where: { hostel_id }, attributes: [], required: true }],
      group: ['year', 'month'],
      order: [['year', 'ASC'], ['month', 'ASC']],
      raw: true
    });

    const result = monthlyAttendanceRaw.map(record => {
      const daysInMonth = new Date(record.year, record.month, 0).getDate();
      const holidayKey = `${record.year}-${record.month}`;
      const holidayCount = holidayCounts[holidayKey] || 0;
      const operationalDays = daysInMonth - holidayCount;
      const maxPossibleMandays = totalStudents * operationalDays;
      const monthName = new Date(record.year, record.month - 1, 1).toLocaleString('default', { month: 'short' });
       
      const presentMandays = Number(record.totalPresentDays) || 0;
       
      const presentPercentage = maxPossibleMandays > 0 
        ? Math.round((presentMandays / maxPossibleMandays) * 100)
        : 0;
       
      const absentPercentage = 100 - presentPercentage;

      return {
        month: monthName, 
        present: presentPercentage,
        absent: absentPercentage,
        operationalDays,
        presentMandays
      };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Monthly attendance error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getMonthlyComplaints = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);
      const threeMonthsAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const monthlyComplaintsRaw = await Complaint.findAll({
         attributes: [
            [sequelize.fn('YEAR', sequelize.col('createdAt')), 'year'],
            [sequelize.fn('MONTH', sequelize.col('createdAt')), 'month'],
            [sequelize.fn('COUNT', sequelize.col('Complaint.id')), 'total']
         ],
         where: {
            createdAt: { [Op.gte]: threeMonthsAgo }
         },
         include: [{ model: User, as: 'Student', where: { hostel_id }, attributes: [], required: true }],
         group: ['year', 'month'],
         order: [['year', 'ASC'], ['month', 'ASC']],
         raw: true
      });

      const result = monthlyComplaintsRaw.map(record => {
         const monthName = new Date(record.year, record.month - 1, 1).toLocaleString('default', { month: 'short' });
         return {
            month: monthName,
            total: Number(record.total) || 0
         };
      });

      res.json({ success: true, data: result });
   } catch (error) {
      console.error('Monthly complaints error:', error);
      res.status(500).json({ success: false, message: 'Server error: ' + error.message });
   }
};

// ==========================================
// SESSIONS
// ==========================================
export const getSessions = async (req, res) => {
  try { res.json({ success: true, data: await withBatchInventory((await listBatches()).filter(batch => batch.is_active && (req.user.role === 'admin' || Number(batch.hostel_id) === Number(getHostelId(req.user))))) }); }
  catch (error) { res.status(500).json({ success: false, message: error.message }); }
};

// ==========================================
// ATTENDANCE MANAGEMENT
// ==========================================
export { markAttendance } from './attendanceController.js';

export { updateAttendance } from './attendanceController.js';

export { bulkMarkAttendance } from './attendanceController.js';

export { getAttendance } from './attendanceController.js';

// ==========================================
// LEAVE MANAGEMENT
// ==========================================
export const getLeaveRequests = async (req, res) => {
   try {
      const { status, from_date, to_date } = req.query;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      let whereClause = {};
      if (status && status !== 'all') {
         whereClause.status = status === 'pending' ? { [Op.in]: PENDING_LEAVE_STATUSES } : status;
      }
      if (from_date && to_date) {
         whereClause.createdAt = {
            [Op.between]: [from_date, to_date]
         };
      }

      const leaveRequests = await Leave.findAll({
         where: whereClause,
         include: [
            {
               model: User,
               as: 'Student',
               where: { hostel_id },
               attributes: ['userId', 'userName', 'userMail', 'roll_number']
            },
            {
               model: User,
               as: 'ApprovedBy',
               attributes: ['userId', 'userName'],
               required: false
            }
         ],
         order: [
            ['createdAt', 'DESC']
         ]
      });

      const withSteps = (await attachWorkflowSteps(leaveRequests, 'leave')).map(row => ({
         ...row,
         document: row.document ? { name: row.document.name, mime: row.document.mime, size: row.document.size } : null
      }));
      res.json({ success: true, data: withSteps });
   } catch (error) {
      console.error('Leave requests fetch error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const getPendingLeaves = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const leaves = await Leave.findAll({
         where: { status: { [Op.in]: PENDING_LEAVE_STATUSES } },
         include: [
            {
               model: User,
               as: 'Student',
               attributes: ['userId', 'userName', 'userMail', 'roll_number', 'hostel_id'],
               where: { hostel_id }
            }
         ],
         order: [['createdAt', 'ASC']]
      });

      const withSteps = (await attachWorkflowSteps(leaves, 'leave')).map(row => ({
         ...row,
         document: row.document ? { name: row.document.name, mime: row.document.mime, size: row.document.size } : null
      }));
      res.json({ success: true, data: withSteps });
   } catch (error) {
      console.error('Pending leaves fetch error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const approveLeave = async (req, res) => {
   try {
      const { id } = req.params;
      const { status, remarks } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      if (!['approved', 'rejected'].includes(status)) {
         return res.status(400).json({ 
            success: false, 
            message: 'Invalid status. Must be approved or rejected' 
         });
      }

      let overrideInfo = null;
      let studentRecord = null;
      let gatePassNotification = null;
      let gatePassMessage = null;
      await sequelize.transaction(async transaction => {
         const leave = await Leave.findOne({
            where: { id },
            include: [
               {
                  model: User,
                  as: 'Student',
                  attributes: ['userId', 'userName', 'userMail', 'roll_number', 'hostel_id', 'resident_type'],
                  where: { hostel_id }
               }
            ],
            transaction,
            lock: transaction.LOCK.UPDATE
         });

         if (!leave) {
            throw Object.assign(new Error('Leave request not found'), { status: 404 });
         }

         if (!isLeavePendingStatus(leave.status)) {
            throw Object.assign(new Error('Leave request has already been processed'), { status: 400 });
         }

         studentRecord = leave.Student;
         const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(hostel_id, { transaction });
         if (status === 'approved') {
            overrideInfo = await assertPreApprovalsSatisfied({
               entityType: 'leave',
               entityId: leave.id,
               settings,
               reqBody: req.body,
               actor: req.user,
               transaction
            });
         }

         let linkedOutpassId = leave.linked_outpass_id || null;
         if (status === 'approved' && settings.leave.auto_create_outpass_on_approve && !linkedOutpassId) {
            try {
               const { outpass, notification } = await createOutpassRequest({
                  values: leaveOutpassRequest(leave, settings.outpass),
                  student: studentRecord,
                  settings,
                  hostelName,
                  transaction,
                  leaveApproval: { leaveId: leave.id, wardenId: req.user.userId }
               });
               linkedOutpassId = outpass.id;
               gatePassNotification = notification;
               gatePassMessage = outpass.status === 'pending' ? 'Gate Pass is awaiting its required approvals.' : 'Gate Pass approved.';
            } catch (error) {
               if (!(error instanceof OutpassPolicyError)) throw error;
               gatePassMessage = `Gate Pass could not be created. ${error.message}`;
            }
         }

         const finalRemarks = overrideInfo?.overridden
            ? `${remarks ? `${remarks} — ` : ''}[Override: ${overrideInfo.overrideReason}]`
            : remarks;

         await leave.update({
            status,
            approved_by: req.user.userId,
            approved_date: new Date(),
            remarks: finalRemarks,
            linked_outpass_id: linkedOutpassId
         }, { transaction });
      });

      if (gatePassNotification) await dispatchStageNotifications(gatePassNotification);
      if (overrideInfo?.overridden && studentRecord) {
         await notifyOverrideParties({
            student: studentRecord,
            entityType: 'leave',
            entityId: Number(id),
            overriddenStages: overrideInfo.overriddenStages,
            reason: overrideInfo.overrideReason
         });
      }

      const updatedLeave = await Leave.findByPk(id, {
         include: [
            {
               model: User,
               as: 'Student',
               attributes: ['userId', 'userName', 'userMail']
            },
            {
               model: User,
               as: 'ApprovedBy',
               attributes: ['userId', 'userName']
            }
         ]
      });

      res.json({ 
         success: true, 
         data: await attachWorkflowSteps(updatedLeave, 'leave'),
         gate_pass_message: gatePassMessage,
         message: [`Leave request ${status} successfully.`, gatePassMessage].filter(Boolean).join(' ')
      });
   } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message });
      console.error('Leave approval error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

// ==========================================
// COMPLAINT MANAGEMENT
// ==========================================
export const getComplaints = async (req, res) => {
   try {
      const { status, category, priority, from_date, to_date } = req.query;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      let whereClause = {};
      if (status && status !== 'all') {
         whereClause.status = status === 'open' ? { [Op.in]: ['submitted', 'in_progress'] } : status;
      }
      if (category && category !== 'all') {
         whereClause.category = category;
      }
      if (priority && priority !== 'all') {
         whereClause.priority = priority;
      }
      if (from_date && to_date) {
         whereClause.createdAt = {
            [Op.between]: [from_date, to_date]
         };
      }

      if (req.query.id) whereClause.id = Number(req.query.id);
      const complaints = await Complaint.findAll({
         where: whereClause,
         include: [
            {
               model: User,
               as: 'Student',
               where: { hostel_id },
               attributes: ['userId', 'userName', 'userMail', 'roll_number']
            },
            {
               model: User,
               as: 'AssignedTo',
               attributes: ['userId', 'userName'],
               required: false
            }
         ],
         order: [
            ['priority', 'DESC'],
            ['createdAt', 'DESC']
         ]
      });

      if(req.query.id && complaints.length){
        const latest=await ComplaintEvent.findOne({where:{complaint_id:complaints[0].id},order:[['id','DESC']]});
        if(latest?.status==='submitted')complaints[0].setDataValue('reopen_note',latest.note);
      }
      res.json({ success: true, data: complaints });
   } catch (error) {
      console.error('Complaints fetch error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const getPendingComplaints = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const complaints = await Complaint.findAll({
         where: { 
            status: ['submitted', 'in_progress']
         },
         include: [
            {
               model: User,
               as: 'Student',
               attributes: ['userId', 'userName', 'userMail', 'hostel_id'],
               where: { hostel_id }
            },
            {
               model: User,
               as: 'AssignedTo',
               attributes: ['userId', 'userName'],
               required: false
            }
         ],
         order: [
            ['priority', 'DESC'],
            ['createdAt', 'ASC']
         ]
      });

      res.json({ success: true, data: complaints });
   } catch (error) {
      console.error('Pending complaints fetch error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const updateComplaint = async (req, res) => {
   try {
      const { id } = req.params;
      const { status, resolution, assigned_to } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const complaint = await Complaint.findOne({
         where: { id },
         include: [
            {
               model: User,
               as: 'Student',
               where: { hostel_id }
            }
         ]
      });

      if (!complaint) {
         return res.status(404).json({ 
            success: false, 
            message: 'Complaint not found' 
         });
      }

      const updateData = { status };
      
      if (assigned_to) {
         updateData.assigned_to = assigned_to;
      }
      
      const note = typeof resolution === 'string' ? resolution.trim() : '';
      if (['resolved','closed'].includes(status)) {
         if (!note) return res.status(400).json({ success:false, message:'Enter a resolution note.' });
         updateData.resolution = note;
         if (status === 'resolved') updateData.resolved_date = new Date();
      }
      await sequelize.transaction(async transaction => {
         await complaint.update(updateData,{transaction});
         if (status) await ComplaintEvent.create({ complaint_id:id, actor_id:req.user.userId, status,
            note:updateData.resolution || null },{transaction});
      });

      const updatedComplaint = await Complaint.findByPk(id, {
         include: [
            {
               model: User,
               as: 'Student',
               attributes: ['userId', 'userName', 'userMail']
            },
            {
               model: User,
               as: 'AssignedTo',
               attributes: ['userId', 'userName'],
               required: false
            }
         ]
      });

      res.json({ 
         success: true, 
         data: updatedComplaint,
         message: 'Complaint updated successfully' 
      });
   } catch (error) {
      console.error('Complaint update error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

// ==========================================
// SUSPENSION MANAGEMENT
// ==========================================
export const createSuspension = async (req, res) => {
   try {
      const { student_id, reason, start_date, end_date, remarks } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const student = await User.findOne({
         where: { userId: student_id, roleId: { [Op.in]: await getStudentRoleIds() }, hostel_id, status: 'Active' }
      });

      if (!student) {
         return res.status(400).json({ 
            success: false, 
            message: 'Student not found in this hostel' 
         });
      }

      const suspension = await Suspension.create({
         student_id,
         reason,
         start_date,
         end_date,
         issued_by: req.user.userId,
         remarks
      });

      res.status(201).json({ 
         success: true, 
         data: suspension,
         message: 'Suspension created successfully'
      });
   } catch (error) {
      console.error('Suspension creation error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const getSuspensions = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const suspensions = await Suspension.findAll({
      include: [
        {
          model: User,
          as: 'Student',
          where: { hostel_id },
          attributes: ['userId', 'userName', 'roll_number']
        },
        {
          model: User,
          as: 'IssuedBy',
          attributes: ['userId', 'userName']
        }
      ],
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: suspensions });
  } catch (error) {
    console.error('Suspensions fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateSuspension = async (req, res) => {
   try {
      const { id } = req.params;
      const { status, remarks } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const suspension = await Suspension.findOne({
         where: { id },
         include: [{
            model: User,
            as: 'Student',
            where: { hostel_id },
            attributes: ['userId', 'userName', 'roll_number']
         }]
      });

      if (!suspension) {
         return res.status(404).json({ 
            success: false, 
            message: 'Suspension not found' 
         });
      }

      await suspension.update({
         status,
         remarks
      });

      res.json({ 
         success: true, 
         data: suspension,
         message: 'Suspension updated successfully'
      });
   } catch (error) {
      console.error('Suspension update error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

// ==========================================
// HOLIDAY MANAGEMENT
// ==========================================
export const createHoliday = async (req, res) => {
   try {
      const { name, date, type, description } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const holiday = await Holiday.create({
         hostel_id,
         name,
         date,
         type,
         description
      });

      res.status(201).json({ 
         success: true, 
         data: holiday,
         message: 'Holiday created successfully'
      });
   } catch (error) {
      console.error('Holiday creation error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const getHolidays = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const holidays = await Holiday.findAll({
         where: { hostel_id },
         order: [['date', 'ASC']]
      });

      res.json({ success: true, data: holidays });
   } catch (error) {
      console.error('Holidays fetch error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const updateHoliday = async (req, res) => {
   try {
      const { id } = req.params;
      const { name, date, type, description } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const holiday = await Holiday.findOne({
         where: { id, hostel_id }
      });

      if (!holiday) {
         return res.status(404).json({ 
            success: false, 
            message: 'Holiday not found' 
         });
      }

      await holiday.update({
         name,
         date,
         type,
         description
      });

      res.json({ 
         success: true, 
         data: holiday,
         message: 'Holiday updated successfully'
      });
   } catch (error) {
      console.error('Holiday update error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

export const deleteHoliday = async (req, res) => {
   try {
      const { id } = req.params;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const holiday = await Holiday.findOne({
         where: { id, hostel_id }
      });

      if (!holiday) {
         return res.status(404).json({ 
            success: false, 
            message: 'Holiday not found' 
         });
      }

      await holiday.destroy();
      res.json({ 
         success: true, 
         message: 'Holiday deleted successfully' 
      });
   } catch (error) {
      console.error('Holiday deletion error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

// ==========================================
// ADDITIONAL COLLECTIONS
// ==========================================
export const createAdditionalCollection = async (req, res) => {
   try {
      const { student_id, collection_type_id, amount, reason } = req.body;
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const student = await User.findOne({
         where: { userId: student_id, roleId: { [Op.in]: await getStudentRoleIds() }, hostel_id, status: 'Active' }
      });

      if (!student) {
         return res.status(400).json({ 
            success: false, 
            message: 'Student not found in this hostel' 
         });
      }

      const collection = await AdditionalCollection.create({
         student_id,
         collection_type_id,
         amount,
         reason,
         collected_by: req.user.userId
      });

      res.status(201).json({ 
         success: true, 
         data: collection,
         message: 'Additional collection created successfully'
      });
   } catch (error) {
      console.error('Additional collection creation error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};


export const getAdditionalCollections = async (req, res) => {
   try {
      const hostel_id = getHostelId(req.user);

      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      const collections = await AdditionalCollection.findAll({
         include: [
            {
               model: User,
               as: 'CollectionStudent',
               where: { hostel_id },
               attributes: ['userId', 'userName']
            },
            {
               model: AdditionalCollectionType,
               attributes: ['id', 'name']
            },
            {
               model: User,
               as: 'CollectedBy',
               attributes: ['userId', 'userName']
            }
         ],
         order: [['collection_date', 'DESC']]
      });

      res.json({ success: true, data: collections });
   } catch (error) {
      console.error('Additional collections fetch error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
   }
};

// ==========================================
// MESS BILL MANAGEMENT
// ==========================================
export { generateMessBills } from './messController.js';

export const getMessBills = async (req, res) => {
   try {
      const { month, year } = req.query;
      const hostel_id = getHostelId(req.user);
      
      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      if (!month || !year) {
         return res.status(400).json({ 
            success: false, 
            message: 'Month and year are required' 
         });
      }
      
      const bills = await MessBill.findAll({
         where: { 
            hostel_id,
            month,
            year
         },
         include: [{
            model: User,
            as: 'MessBillStudent',
            attributes: ['userId', 'userName', 'userMail'],
            required: false
         }],
         order: [['status', 'ASC'], ['createdAt', 'DESC']]
      });

      const missingStudentIds = bills.filter(bill => !bill.MessBillStudent?.userName).map(bill => bill.student_id);
      const missingEnrollments = missingStudentIds.length ? await Enrollment.findAll({
        where: { student_id: { [Op.in]: missingStudentIds }, hostel_id, college: 'nec' },
        attributes: ['student_id', 'roll_number'], raw: true
      }) : [];
      const rolls = new Map(missingEnrollments.map(row => [String(row.student_id), normalizeRoll(row.roll_number)]));
      const imsStudents = await findImsStudentsByRolls([...rolls.values()]).catch(() => new Map());
      const enrichedBills = bills.map(b => {
        const plain = b.get({ plain: true });
        if (!plain.MessBillStudent || !plain.MessBillStudent.userName) {
          const erpStudent = imsStudents.get(rolls.get(String(plain.student_id)));
          if (erpStudent) {
            plain.MessBillStudent = {
              userId: plain.student_id,
              userName: erpStudent.name,
              userMail: erpStudent.email,
              roll_number: erpStudent.roll_number
            };
          }
        }
        return plain;
      });
      
      const totalBills = enrichedBills.length;
      const totalAmount = enrichedBills.reduce((sum, bill) => sum + parseFloat(bill.amount || 0), 0);
      const pendingBills = enrichedBills.filter(bill => bill.status === 'pending').length;
      const pendingAmount = enrichedBills
         .filter(bill => bill.status === 'pending')
         .reduce((sum, bill) => sum + parseFloat(bill.amount || 0), 0);
      const paidBills = enrichedBills.filter(bill => bill.status === 'paid').length;
      const paidAmount = enrichedBills
         .filter(bill => bill.status === 'paid')
         .reduce((sum, bill) => sum + parseFloat(bill.amount || 0), 0);
      
      res.json({
         success: true,
         data: {
            month,
            year,
            totalBills,
            totalAmount,
            pendingBills,
            pendingAmount,
            paidBills,
            paidAmount,
            bills: enrichedBills
         }
      });
      
   } catch (error) {
      console.error('Mess bills fetch error:', error);
      res.status(500).json({ 
         success: false, 
         message: 'Server error: ' + error.message 
      });
   }
};

export const updateMessBillStatus = async (req, res) => {
   try {
      const { id } = req.params;
      const { status, payment_date } = req.body;
      const hostel_id = getHostelId(req.user);
      
      if (!hostel_id) {
        return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
      }

      if (!status || !['pending', 'paid', 'overdue'].includes(status)) {
         return res.status(400).json({ 
            success: false, 
            message: 'Valid status is required (pending, paid, or overdue)' 
         });
      }
      
      const bill = await MessBill.findOne({
         where: { 
            id,
            hostel_id
         },
         include: [{
            model: User,
            as: 'MessBillStudent',
            attributes: ['userId', 'userName', 'userMail']
         }]
      });
      
      if (!bill) {
         return res.status(404).json({ 
            success: false, 
            message: 'Mess bill not found' 
         });
      }
      
      await bill.update({
         status,
         payment_date: status === 'paid' ? (payment_date || new Date()) : null
      });
      
      res.json({
         success: true,
         data: bill,
         message: `Mess bill status updated to ${status}`
      });
      
   } catch (error) {
      console.error('Mess bill status update error:', error);
      res.status(500).json({ 
         success: false, 
         message: 'Server error: ' + error.message 
      });
   }
};

export const fetchDailyCosts = async (month, year) => {
   // This function appears to be client-side code, not a backend controller.
   // Assuming `messAPI` and `setCalculatingCosts`/`setDailyCosts`/`setSummary`/`message` are defined in the frontend context.
   // If this is intended to be run in Node.js, these external dependencies would need to be mocked or replaced.
   try {
      // Assuming setCalculatingCosts is defined in the calling context
      // setCalculatingCosts(true);
      // const startDate = moment({ year, month: month - 1, day: 1 }).format('YYYY-MM-DD');
      // const endDate = moment({ year, month: month - 1, day: 1 }).endOf('month').format('YYYY-MM-DD');
      
      // const response = await messAPI.getMenuSchedule({ start_date: startDate, end_date: endDate });
      
      // const servedMenus = response.data.data.filter(schedule => schedule.status === 'served');
      
      // const dailyCostsMap = {};
      
      // const daysInMonth = moment({ year, month: month - 1 }).daysInMonth();
      // for (let day = 1; day <= daysInMonth; day++) {
      //    const dateString = moment({ year, month: month - 1, day }).format('YYYY-MM-DD');
      //    dailyCostsMap[dateString] = {
      //       total: 0,
      //       meals: []
      //    };
      // }
      
      // servedMenus.forEach(menu => {
      //    const dateString = moment(menu.scheduled_date).format('YYYY-MM-DD');
      //    const costPerServing = parseFloat(menu.cost_per_serving || 0);
         
      //    if (dailyCostsMap[dateString]) {
      //       dailyCostsMap[dateString].total += costPerServing;
      //       dailyCostsMap[dateString].meals.push({
      //          meal_time: menu.meal_time,
      //          cost: costPerServing,
      //          menu_name: menu.Menu?.name || 'Unknown menu'
      //       });
      //    }
      // });
      
      // const dailyCostsArray = Object.keys(dailyCostsMap).map(date => ({
      //    date,
      //    total_cost: dailyCostsMap[date].total,
      //    meals: dailyCostsMap[date].meals
      // })).sort((a, b) => moment(a.date).diff(moment(b.date)));
      
      // setDailyCosts(dailyCostsArray);
      
      // const daysWithMeals = dailyCostsArray.filter(day => day.total_cost > 0).length;
      // const totalMonthCost = dailyCostsArray.reduce((sum, item) => sum + item.total_cost, 0);
      // const averageDailyCost = daysWithMeals > 0 ? totalMonthCost / daysWithMeals : 0;
      
      // setSummary(prevSummary => ({
      //    ...prevSummary,
      //    averageDailyCost,
      //    daysWithMeals,
      //    totalMonthCost
      // }));
      
      console.warn("fetchDailyCosts is a client-side function and cannot be executed on the server.");
   } catch (error) {
      console.error('Error fetching daily costs:', error);
      // Assuming message is defined in the calling context
      // message.error('Failed to calculate daily costs');
   } finally {
      // Assuming setCalculatingCosts is defined in the calling context
      // setCalculatingCosts(false);
   }
};

// ==========================================
// ROOM REQUESTS
// ==========================================
export const getRoomRequestsWarden = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    const { status } = req.query;

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const whereClause = { hostel_id };
    if (status && status !== "all") whereClause.status = status;

    const requests = await RoomRequest.findAll({
      where: whereClause,
      order: [
        ["status", "ASC"],
        ["requested_at", "DESC"],
      ],
      include: [
        {
          model: User,
          as: "Student",
          attributes: ["userId", "userName", "userMail", "roll_number", "profile_picture"],
        },
        {
          model: HostelRoom,
          as: "Room",
          attributes: ["id", "room_number", "occupancy_count"],
          include: [
            {
              model: RoomType,
              attributes: ["name", "capacity"],
            },
          ],
        },
        {
          model: User,
          as: "ProcessedBy",
          attributes: ["userId", "userName"],
          required: false,
        },
      ],
    });

    res.json({ success: true, data: requests });
  } catch (error) {
    console.error("Room request fetch error:", error);
    res.status(500).json({ success: false, message: "Server error: " + error.message });
  }
};

export const decideRoomRequest = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const hostel_id = getHostelId(req.user);
    const { id } = req.params;
    const { decision, remarks } = req.body;

    if (!hostel_id) {
      throw new Error('Hostel binding missing.');
    }

    if (!["approved", "rejected", "cancelled"].includes(decision)) {
      throw new Error("Invalid decision. Use approved, rejected, or cancelled.");
    }

    const request = await RoomRequest.findOne({
      where: { id, hostel_id },
      lock: transaction.LOCK.UPDATE,
      transaction,
      include: [
        {
          model: HostelRoom,
          as: "Room",
          include: [{ model: RoomType, attributes: ["capacity"] }],
        },
      ],
    });

    if (!request) throw new Error("Request not found for this hostel.");
    if (request.status !== "pending") throw new Error("Request has already been processed.");

    if (decision === "approved") {
      const { room_id, student_id } = request;
      const student = await User.findOne({
        where: { userId: student_id, hostel_id, status: true },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!student) throw new Error("This student is no longer active in this hostel.");
      const room = request.Room;
      if (!room) throw new Error("Room no longer exists.");

      const capacity = room.RoomType?.capacity ?? 0;

      const activeAllotments = await RoomAllotment.count({
        where: { room_id, is_active: true },
        transaction,
      });

      if (activeAllotments >= capacity) throw new Error("Cannot approve. Room is already full.");
      await assertRoomOccupancy({ room, residents: [student], models: occupancyModels, transaction });

      const existingAllotment = await RoomAllotment.findOne({
        where: { student_id, is_active: true },
        transaction,
      });
      if (existingAllotment) throw new Error("Student already has an active allotment.");

      await RoomAllotment.create(
        {
          student_id,
          room_id,
          allotment_date: new Date(),
          allocation_source: "student_request",
          allotted_by: req.user.userId,
          is_active: true,
        },
        { transaction },
      );

      const nextCount = activeAllotments + 1;
      await HostelRoom.update(
        { occupancy_count: nextCount, is_occupied: nextCount > 0 },
        { where: { id: room_id }, transaction },
      );

      await request.update(
        {
          status: "approved",
          processed_at: new Date(),
          approved_by: req.user.userId,
          remarks,
        },
        { transaction },
      );
    } else {
      await request.update(
        {
          status: decision,
          processed_at: new Date(),
          approved_by: req.user.userId,
          remarks,
        },
        { transaction },
      );
    }

    await transaction.commit();
    res.json({ success: true, message: `Request ${decision}.`, data: request });
  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error("Room request decision error:", error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// ==========================================
// DAY REDUCTION REQUESTS
// ==========================================
export { listReductions as getDayReductionRequestsForWarden } from './reductionController.js';

export { decideReduction as updateDayReductionRequestStatusByWarden } from './reductionController.js';

// ==========================================
// REBATES
// ==========================================
export const getRebates = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);
    const { status } = req.query;
    
    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    let whereClause = {};
    if (status && status !== 'all') whereClause.status = status;

    const rebates = await Rebate.findAll({
      where: whereClause,
      include: [{
        model: User,
        as: 'RebateStudent',
        where: { hostel_id },
        attributes: ['userId', 'userName', 'roll_number']
      }],
      order: [['createdAt', 'DESC']]
    });

    const processedRebates = [];

    for (const rebate of rebates) {
      const start = moment(rebate.from_date).startOf('day');
      const end = moment(rebate.to_date).startOf('day');
      
      let totalCalculatedAmount = 0;
      let monthlySplit = [];
      let current = moment(start);

      while (current.isSameOrBefore(end)) {
        const month = current.month() + 1;
        const year = current.year();

        const rateLog = await DailyRateLog.findOne({
          where: { hostel_id, month, year }
        });

        const dailyRate = rateLog ? parseFloat(rateLog.daily_rate) : 0;
        totalCalculatedAmount += dailyRate;

        const monthKey = current.format('MMMM YYYY');
        let monthEntry = monthlySplit.find(m => m.label === monthKey);

        if (monthEntry) {
          monthEntry.daysCount += 1;
          monthEntry.subTotal += dailyRate;
        } else {
          monthlySplit.push({ 
            label: monthKey, 
            daysCount: 1, 
            ratePerDay: dailyRate.toFixed(2),
            subTotal: dailyRate,
            isAudited: !!rateLog 
          });
        }
        current.add(1, 'day');
      }

      processedRebates.push({
        ...rebate.toJSON(),
        calculationDetail: {
          total: totalCalculatedAmount.toFixed(2),
          totalDays: moment(end).diff(start, 'days') + 1,
          monthlySplit
        }
      });
    }

    res.json({ success: true, data: processedRebates });
  } catch (error) {
    console.error('Rebates fetch error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateRebateStatus = async (req, res) => res.status(410).json({ message: 'Legacy rebate decisions are read-only. Use the documented mess reduction workflow.' });

export const getLatestDailyRate = async (req, res) => {
  try {
    const hostel_id = getHostelId(req.user);

    if (!hostel_id) {
      return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    }

    const latest = await DailyRateLog.findOne({
      where: { hostel_id },
      order: [['year', 'DESC'], ['month', 'DESC']]
    });
    res.json({ success: true, data: latest });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==========================================
// CHATBOT SUMMARY (INDIVIDUAL STUDENT)
// ==========================================
export async function updateGuardianLoginOverride(req, res) {
  if (!['warden', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Only a warden or administrator can override guardian sign-in.' });
  }
  const hostelId = Number(getHostelId(req.user));
  const studentId = Number(req.params.student_id);
  const relationId = req.params.relation_id;
  const { enabled, phone } = req.body ?? {};
  if (!hostelId || !Number.isSafeInteger(studentId) || studentId < 1 || !/^\d{1,32}$/.test(relationId) || typeof enabled !== 'boolean') {
    return res.status(400).json({ message: 'A valid student, guardian and override decision are required.' });
  }
  try {
    const loginOverride = await setGuardianLoginOverride({
      studentId, hostelId, studentRoleIds: await getStudentRoleIds(), relationId, expectedPhone: phone,
      enabled, actorId: req.user.userId,
    });
    return res.json({ success: true, data: { loginOverride } });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Guardian sign-in override failed:', error.name);
    return res.status(500).json({ message: 'Could not save the guardian sign-in override.' });
  }
}

export async function getStudentProfileRecords(req, res) {
  const hostel_id = Number(getHostelId(req.user));
  const student_id = Number(req.params.student_id);
  if (!hostel_id || !Number.isSafeInteger(student_id) || student_id < 1) {
    return res.status(400).json({ message: 'A valid student and hostel are required.' });
  }
  try {
    const { grants } = req.user.role === 'admin' ? {} : await readPermissionPolicy();
    const allowed = screen => req.user.role === 'admin' || can(grants, req.user.role, screen);
    if (!allowed('students')) return res.status(403).json({ message: 'Student profiles are unavailable to this account.' });
    const student = await User.findOne({ where: { userId: student_id, hostel_id, roleId: { [Op.in]: await getStudentRoleIds() } }, attributes: ['userId', 'status'] });
    if (!student) return res.status(404).json({ message: 'Student not found in this hostel.' });

    const data = await readStudentProfileRecords({
      hostel_id, student_id, allowed, guardianEdit: student.status && canOverrideGuardianLogin(req.user.role, grants),
    });
    return res.json({ success: true, data });
  } catch {
    return res.status(500).json({ message: 'Could not load student activity.' });
  }
}

export async function readStudentProfileRecords({ hostel_id, student_id, allowed, guardianEdit = false, enrollment }) {
  const schoolDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const today = moment.parseZone(`${schoolDate}T00:00:00+05:30`);
  const tomorrow = today.clone().add(1, 'day').toDate();
  const monthStart = today.clone().startOf('month');
  const nextMonth = monthStart.clone().add(1, 'month');
  const scoped = { hostel_id, student_id };
  const billingPeriod = { ...scoped, year: today.year(), month: today.month() + 1 };
  const leaveScope = enrollment ? { student_id, hostel_id } : { student_id };
  const lookups = [
    ['leaves', 'leave-approvals', Leave, leaveScope, ['id', 'status', 'leave_type', 'from_date', 'to_date']],
    ['outpasses', 'outpass-approvals', Outpass, scoped, ['id', 'status', 'purpose', 'destination', 'from_date', 'to_date', 'exit_time', 'return_time']],
    ['suspensions', 'suspensions', Suspension, { student_id }, ['id', 'status', 'start_date', 'end_date']],
    ['complaints', 'complaint-management', Complaint, { student_id }, ['id', 'status', 'subject', 'createdAt']],
    ['roomRequests', 'room-requests', RoomRequest, scoped, ['id', 'status', 'requested_at']],
    ['rebates', 'rebate-approvals', Rebate, { student_id, status: 'approved' }, ['id', 'rebate_type', 'amount', 'from_date', 'to_date']],
    ['messBills', 'mess-fees', MessBill, billingPeriod, ['id', 'status', 'amount', 'due_date']],
  ];
  const metrics = [
    ['pendingLeaves', 'leave-approvals', () => Leave.count({ where: { ...leaveScope, status: { [Op.in]: PENDING_LEAVE_STATUSES } } })],
    ['pendingGatePasses', 'outpass-approvals', () => Outpass.count({ where: { ...scoped, status: 'pending' } })],
    ['openComplaints', 'complaint-management', () => Complaint.count({ where: { student_id, status: { [Op.in]: ['submitted', 'in_progress'] } } })],
    ['pendingRoomRequests', 'room-requests', () => RoomRequest.count({ where: { ...scoped, status: 'pending' } })],
    ['lateReturnsThisMonth', 'outpass-approvals', () => Outpass.count({ where: { ...scoped, status: 'late_return',
      return_time: { [Op.gte]: monthStart.toDate(), [Op.lt]: nextMonth.toDate() } } })],
    ['approvedReductionDaysThisMonth', 'warden-reductions', () => ReductionDay.count({ distinct: true, col: 'date',
      where: { ...scoped, active: true, date: { [Op.gte]: monthStart.format('YYYY-MM-DD'), [Op.lt]: nextMonth.format('YYYY-MM-DD') } } })],
    ['currentGatePass', 'outpass-approvals', () => Outpass.findOne({ where: { ...scoped, status: 'outside' },
      attributes: ['purpose', 'to_date'], order: [['exit_time', 'DESC']], raw: true })],
    ['currentLeave', 'leave-approvals', () => Leave.findOne({ where: { ...leaveScope, status: 'approved',
      from_date: { [Op.lt]: tomorrow }, to_date: { [Op.gte]: today.toDate() } }, attributes: ['to_date'], order: [['to_date', 'DESC']], raw: true })],
    ['currentSuspension', 'suspensions', () => Suspension.findOne({ where: { student_id, status: 'active', start_date: { [Op.lt]: tomorrow },
      [Op.or]: [{ end_date: null }, { end_date: { [Op.gte]: today.toDate() } }] }, attributes: ['end_date'], order: [['start_date', 'DESC']], raw: true })],
  ];
  const fees = allowed('mess-fees') ? Promise.all([
    Hostel.findByPk(hostel_id, { attributes: ['annual_fee_amount'], raw: true }),
    Fee.findAll({ where: { student_id, fee_type: { [Op.in]: ['hostel', 'security'] } },
      include: [{ model: Enrollment, as: 'Enrollment', attributes: [], required: true, where: { hostel_id, student_id, status: 'active' } }],
      attributes: ['fee_type', 'status', [sequelize.fn('SUM', sequelize.col('Fee.amount')), 'amount']],
      group: ['Fee.fee_type', 'Fee.status'], raw: true }),
    StudentFee.findAll({ where: billingPeriod,
      attributes: ['fee_type', 'status', [sequelize.fn('SUM', sequelize.col('StudentFee.amount')), 'amount']],
      group: ['StudentFee.fee_type', 'StudentFee.status'], order: [['fee_type', 'ASC'], ['status', 'ASC']], raw: true }),
  ]).then(([hostel, hostelCharges, messCharges]) => ({ annualHostelRate: hostel?.annual_fee_amount, hostelCharges, messCharges })) : null;
  const imsEnrollment = enrollment ? Promise.resolve(enrollment.college === 'nec' ? enrollment : null) : Enrollment.findOne({
    where: { student_id, hostel_id, college: { [Op.or]: ['nec', null] }, status: { [Op.in]: ['active', 'suspended'] } },
    attributes: ['roll_number', 'status']
  });
  const imsProfile = imsEnrollment.then(async entry => {
    const profile = await getImsProfile(entry?.roll_number, 'warden');
    return decorateGuardianLoginOverrides(profile, {
      studentId: student_id, hostelId: hostel_id,
      canEdit: guardianEdit && entry?.status === 'active',
    });
  }).catch(error => {
    console.warn('IMS Warden profile unavailable:', error.name);
    return null;
  });
  const [data, computed, feeRecords, ims] = await Promise.all([
    Promise.all(lookups.filter(([, screen]) => allowed(screen)).map(async ([key, , model, where, attributes]) => [
      key, await model.findAll({ where, attributes, order: [['id', 'DESC']], limit: key === 'messBills' ? 1 : 3, raw: true }),
    ])),
    Promise.all(metrics.filter(([, screen]) => allowed(screen)).map(async ([key, , read]) => [key, await read()])),
    fees, imsProfile,
  ]);
  return { ...Object.fromEntries(data), metrics: Object.fromEntries(computed), ...(feeRecords && { fees: feeRecords }), ...(ims && { ims }) };
}

export const getStudentSummaryForWarden = async (req, res) => {
  try {
    const { student_id } = req.params;
    const hostel_id = getHostelId(req.user);

    if (!hostel_id || !student_id) {
      return res.status(400).json({ success: false, message: 'Hostel ID or Student ID missing.' });
    }

    const studentRoleIds = await getStudentRoleIds();
    const student = await User.findOne({
      where: { userId: student_id, hostel_id, roleId: { [Op.in]: studentRoleIds } }
    });

    if (!student) {
      return res.status(404).json({ success: false, message: 'Student not found.' });
    }

    const currentMonth = new Date().getMonth() + 1;
    const currentYear = new Date().getFullYear();

    // 1. Attendance (Current Month)
    const totalDays = await Attendance.count({
      where: { 
        student_id, 
        hostel_id,
        [Op.and]: [
          sequelize.where(sequelize.fn('MONTH', sequelize.col('date')), currentMonth),
          sequelize.where(sequelize.fn('YEAR', sequelize.col('date')), currentYear)
        ]
      }
    });

    const presentDays = await Attendance.count({
      where: { 
        student_id, 
        hostel_id,
        status: 'P',
        [Op.and]: [
          sequelize.where(sequelize.fn('MONTH', sequelize.col('date')), currentMonth),
          sequelize.where(sequelize.fn('YEAR', sequelize.col('date')), currentYear)
        ]
      }
    });

    // 2. Complaints
    const totalComplaints = await Complaint.count({ where: { student_id, hostel_id } });
    const pendingComplaints = await Complaint.count({ where: { student_id, hostel_id, status: 'Pending' } });
    
    // 3. Leaves / Outpasses
    const leaveScope = { student_id, [Op.or]: [{ hostel_id }, { hostel_id: null }] };
    const totalLeaves = await Leave.count({ where: leaveScope });
    const pendingLeaves = await Leave.count({ where: { ...leaveScope, status: { [Op.in]: PENDING_LEAVE_STATUSES } } });

    // 4. Room
    const activeRoomAllotment = await RoomAllotment.findOne({
      where: { student_id, is_active: true },
      include: [{ model: HostelRoom, attributes: ['room_number', 'block'] }]
    });

    const roomDetails = activeRoomAllotment?.HostelRoom 
      ? `${activeRoomAllotment.HostelRoom.block ? activeRoomAllotment.HostelRoom.block + '-' : ''}${activeRoomAllotment.HostelRoom.room_number}`
      : 'Not Allotted';

    res.json({
      success: true,
      data: {
        attendance: { presentDays, totalDays },
        complaints: { totalComplaints, pendingComplaints },
        leaves: { totalLeaves, pendingLeaves },
        room: roomDetails,
      }
    });
  } catch (error) {
    console.error('Warden GetStudentSummary Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getErpSyncStatus = async (req, res) => {
  const hostelId = admissionScope(req);
  if (!hostelId) return res.status(403).json({ success: false, message: 'Select a hostel to review IMS admissions.' });
  try {
    const [candidates, totalDbCount] = await Promise.all([
      previewImsAdmissions(hostelId), Enrollment.count({ where: { hostel_id: hostelId, status: 'active' } })
    ]);
    const newStudents = candidates.filter(row => !row.blocked && !row.existing);
    const updatedStudents = candidates.filter(row => !row.blocked && row.existing && row.oldName?.trim() !== row.name?.trim())
      .map(row => ({ ...row, newName: row.name, diffSummary: 'Name changed in IMS' }));
    const allocationConflicts = candidates.filter(row => row.blocked && row.blocked !== 'Waiting for tutor approval')
      .map(row => ({ ...row, reason: row.blocked }));
    const totalDifferences = newStudents.length + updatedStudents.length + allocationConflicts.length;
    return res.json({ success: true, data: {
      hasDifferences: totalDifferences > 0, totalDifferences, totalDbCount, totalErpCount: candidates.length,
      newCount: newStudents.length, updatedCount: updatedStudents.length, newStudents, updatedStudents, allocationConflicts
    } });
  } catch (error) {
    console.error('IMS admission preview failed:', error.name);
    return res.status(503).json({ success: false, message: 'Unable to read IMS admissions.' });
  }
};

export const syncErpRecords = async (req, res) => {
  const hostelId = admissionScope(req);
  if (!hostelId) return res.status(403).json({ success: false, message: 'Select a hostel to import from IMS.' });
  try {
    const candidates = await previewImsAdmissions(hostelId);
    const results = { successful: 0, errors: [] };
    for (const candidate of candidates.filter(row => !row.blocked)) {
      try {
        await provisionImsStudent(await findImsStudent(candidate.roll_number), {
          hostelId, sessionId: candidate.session_id, updateName: true
        });
        results.successful++;
      } catch (error) {
        results.errors.push({ roll_number: candidate.roll_number, error: error.name?.startsWith('Sequelize') ? 'Unable to save admission.' : error.message });
      }
    }
    return res.json({ success: !results.errors.length, message: 'IMS admissions reviewed.', data: results });
  } catch (error) {
    console.error('IMS admission sync failed:', error.name);
    return res.status(503).json({ success: false, message: 'Unable to read IMS admissions.' });
  }
};

// Hostels have no gender column, so infer it from active batches and active residents.
// A hostel with neither stays unrestricted (empty set).
async function getHostelGenders(hostelIds, transaction) {
  const genders = new Map(hostelIds.map(id => [Number(id), new Set()]));
  const add = (hostelId, gender) => {
    const g = String(gender || '').trim().toLowerCase();
    if (g && genders.has(Number(hostelId))) genders.get(Number(hostelId)).add(g);
  };
  const [batches, residents] = await Promise.all([
    Session.findAll({ where: { is_active: true, hostel_id: hostelIds }, attributes: ['hostel_id', 'gender'], raw: true, transaction }),
    User.findAll({
      where: { status: true, hostel_id: hostelIds, gender: { [Op.ne]: null } },
      attributes: ['hostel_id', 'gender'], group: ['hostel_id', 'gender'], raw: true, transaction,
    }),
  ]);
  batches.forEach(b => add(b.hostel_id, b.gender));
  residents.forEach(u => add(u.hostel_id, u.gender));
  return genders;
}

export const getTransferTargetHostels = async (req, res) => {
  try {
    const hostels = await Hostel.findAll({
      where: { is_active: true },
      attributes: ['id', 'name'],
      order: [['name', 'ASC']]
    });
    const rooms = await HostelRoom.findAll({
      where: { is_active: true, hostel_id: hostels.map(h => h.id) },
      attributes: ['id', 'hostel_id', 'occupancy_count', 'is_occupied', 'availability', 'room_category'],
      include: [
        { model: RoomType, attributes: ['capacity'], required: true },
        occupancyAllotments({ RoomAllotment, User }),
      ],
    });
    const roomsByHostel = new Map(hostels.map(hostel => [Number(hostel.id), []]));
    for (const room of rooms) {
      roomsByHostel.get(Number(room.hostel_id)).push(room);
    }
    const genders = await getHostelGenders(hostels.map(h => h.id));
    const data = hostels.map(h => {
      const capacity = computeHostelCapacity(roomsByHostel.get(Number(h.id)), { for: 'student' });
      return { id: h.id, name: h.name, genders: [...(genders.get(Number(h.id)) || [])], ...capacity };
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('getTransferTargetHostels Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getWardenBatchPreview = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const batchId = Number(req.query.batch_id);
    if (!Number.isInteger(batchId) || batchId <= 0) {
      return res.status(400).json({ success: false, message: 'A valid batch_id is required.' });
    }
    const preview = await getBatchTransferPreview({ batchId, hostelId });
    res.json({ success: true, data: preview });
  } catch (error) {
    console.error('getWardenBatchPreview Error:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

export const transferWardenBatch = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) throw new Error('Hostel binding missing.');
    const dryRun = Boolean(req.body?.dry_run);
    const batch = await Session.findByPk(req.params.id, { attributes: ['gender'], transaction });
    const batchGender = String(batch?.gender || '').trim().toLowerCase();
    if (batchGender && req.body?.target_hostel_id) {
      const targetId = Number(req.body.target_hostel_id);
      const targetGenders = (await getHostelGenders([targetId], transaction)).get(targetId);
      if (targetGenders?.size && !targetGenders.has(batchGender)) {
        throw new Error(`This ${batchGender} batch cannot be moved to a hostel for ${[...targetGenders].join('/')} residents.`);
      }
    }
    const result = await transferBatchToHostel({
      batchId: req.params.id,
      fromHostelId: hostelId,
      targetHostelId: req.body?.target_hostel_id,
      vacateRooms: Boolean(req.body?.vacate_rooms),
      autoAllocateRooms: req.body?.auto_allocate_rooms ?? null,
      policyOverrides: req.body?.policy_overrides || {
        fill_strategy: req.body?.fill_strategy,
        department_rule: req.body?.department_rule,
        batch_rule: req.body?.batch_rule,
        rule_enforcement: req.body?.rule_enforcement,
      },
      roomTypeId: req.body?.room_type_id ?? null,
      preferredFloor: req.body?.preferred_floor ?? null,
      strictFilter: Boolean(req.body?.strict_filter),
      dryRun,
      actorId: req.user?.userId || null,
      transaction
    });
    if (dryRun) {
      await transaction.rollback();
      return res.json({ success: true, data: result });
    }
    await transaction.commit();
    res.json({
      success: true,
      data: result,
      message: `Transferred batch ${result.batchName} (${result.studentsTransferred} student(s)) from ${result.fromHostelName} to ${result.targetHostelName}.${result.roomsVacated ? ` Vacated ${result.roomsVacated} room allotment(s).` : ''}${result.roomsAllocated ? ` Auto-allotted ${result.roomsAllocated} room(s).` : ''}`
    });
  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error('transferWardenBatch Error:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

export const promoteWardenBatch = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) throw new Error('Hostel binding missing.');
    const dryRun = Boolean(req.body?.dry_run);
    const result = await promoteBatchWithinHostel({
      batchId: req.params.id,
      hostelId,
      startRoomId: req.body?.start_room_id,
      endRoomId: req.body?.end_room_id ?? null,
      policyOverrides: {
        // Sequential keeps the batch together, starting exactly at the start room.
        fill_strategy: req.body?.fill_strategy ?? 'sequential',
        department_rule: req.body?.department_rule,
        batch_rule: req.body?.batch_rule,
        rule_enforcement: req.body?.rule_enforcement,
      },
      roomTypeId: req.body?.room_type_id ?? null,
      dryRun,
      actorId: req.user?.userId || null,
      transaction
    });
    // A preview runs the real move so the plan is exact, then discards it.
    if (dryRun) {
      await transaction.rollback();
      return res.json({ success: true, data: result });
    }
    await transaction.commit();
    res.json({
      success: true,
      data: result,
      message: `Promoted batch ${result.batchName}: ${result.summary.assignedCount} student(s) moved to new rooms.`
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error('promoteWardenBatch Error:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

export const vacateWardenStudents = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) throw new Error('Hostel binding missing.');
    const result = await vacateStudents({
      hostelId,
      mode: req.body?.mode,
      studentIds: req.body?.student_ids,
      batchId: req.body?.batch_id,
      vacateScope: req.body?.vacate_scope || 'hostel',
      transaction
    });
    await transaction.commit();
    const actionLabel = result.vacateScope === 'room_only'
      ? `Vacated ${result.roomsReleased} room allotment(s)`
      : `Vacated ${result.studentsAffected} student(s) from hostel (released ${result.roomsReleased} room(s))`;
    res.json({
      success: true,
      data: result,
      message: `${actionLabel}. Historical bills and records were preserved.`
    });
  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error('vacateWardenStudents Error:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

export const getHostelAllocationPolicy = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const hostel = await Hostel.findByPk(hostelId, {
      attributes: [
        'id', 'name', 'auto_allocate_on_enroll', 'auto_allocate_on_transfer',
        'room_allocation_strategy', 'room_department_rule', 'room_batch_rule', 'room_rule_enforcement'
      ]
    });
    if (!hostel) return res.status(404).json({ success: false, message: 'Hostel not found.' });
    res.json({ success: true, data: hostel });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateHostelAllocationPolicy = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const hostel = await Hostel.findByPk(hostelId);
    if (!hostel) return res.status(404).json({ success: false, message: 'Hostel not found.' });

    const updates = {};
    if (Object.hasOwn(req.body, 'auto_allocate_on_enroll')) {
      updates.auto_allocate_on_enroll = Boolean(req.body.auto_allocate_on_enroll);
    }
    if (Object.hasOwn(req.body, 'auto_allocate_on_transfer')) {
      updates.auto_allocate_on_transfer = Boolean(req.body.auto_allocate_on_transfer);
    }
    if (Object.hasOwn(req.body, 'room_allocation_strategy')) {
      if (!FILL_STRATEGIES.includes(req.body.room_allocation_strategy)) {
        return res.status(400).json({ success: false, message: 'Invalid room allocation strategy.' });
      }
      updates.room_allocation_strategy = req.body.room_allocation_strategy;
    }
    if (Object.hasOwn(req.body, 'room_department_rule')) {
      if (!DEPARTMENT_RULES.includes(req.body.room_department_rule)) {
        return res.status(400).json({ success: false, message: 'Invalid room department rule.' });
      }
      updates.room_department_rule = req.body.room_department_rule;
    }
    if (Object.hasOwn(req.body, 'room_batch_rule')) {
      if (!BATCH_RULES.includes(req.body.room_batch_rule)) {
        return res.status(400).json({ success: false, message: 'Invalid room batch rule.' });
      }
      updates.room_batch_rule = req.body.room_batch_rule;
    }
    if (Object.hasOwn(req.body, 'room_rule_enforcement')) {
      if (!RULE_ENFORCEMENTS.includes(req.body.room_rule_enforcement)) {
        return res.status(400).json({ success: false, message: 'Invalid rule enforcement mode.' });
      }
      updates.room_rule_enforcement = req.body.room_rule_enforcement;
    }
    await hostel.update(updates);
    res.json({ success: true, data: hostel, message: 'Room allocation policy updated.' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const previewBulkAutoAllot = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const plan = await bulkAutoAllocateRooms({
      hostelId,
      studentIds: req.body?.student_ids || null,
      sessionId: req.body?.session_id || null,
      policyOverrides: req.body?.policy_overrides || {
        student_order: req.body?.student_order,
        department_order: req.body?.department_order,
        department_order_seed: req.body?.department_order_seed,
        fill_strategy: req.body?.fill_strategy,
        department_rule: req.body?.department_rule,
        batch_rule: req.body?.batch_rule,
        rule_enforcement: req.body?.rule_enforcement,
      },
      roomTypeId: req.body?.room_type_id || null,
      preferredFloor: req.body?.preferred_floor ?? null,
      strictFilter: Boolean(req.body?.strict_filter),
      startRoomId: req.body?.start_room_id ?? null,
      endRoomId: req.body?.end_room_id ?? null,
      residentType: req.body?.resident_type === 'staff' ? 'staff' : 'student',
      dryRun: true,
    });
    res.json({ success: true, data: plan });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message });
  }
};

export const applyBulkAutoAllot = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const result = await bulkAutoAllocateRooms({
      hostelId,
      studentIds: req.body?.student_ids || null,
      sessionId: req.body?.session_id || null,
      policyOverrides: req.body?.policy_overrides || {
        student_order: req.body?.student_order,
        department_order: req.body?.department_order,
        department_order_seed: req.body?.department_order_seed,
        fill_strategy: req.body?.fill_strategy,
        department_rule: req.body?.department_rule,
        batch_rule: req.body?.batch_rule,
        rule_enforcement: req.body?.rule_enforcement,
      },
      roomTypeId: req.body?.room_type_id || null,
      preferredFloor: req.body?.preferred_floor ?? null,
      strictFilter: Boolean(req.body?.strict_filter),
      startRoomId: req.body?.start_room_id ?? null,
      endRoomId: req.body?.end_room_id ?? null,
      residentType: req.body?.resident_type === 'staff' ? 'staff' : 'student',
      allocationSource: 'bulk_auto',
      actorId: req.user?.userId || null,
      dryRun: false,
    });
    res.json({
      success: true,
      data: result,
      message: `Auto-allotted ${result.summary.assignedCount} ${req.body?.resident_type === 'staff' ? 'staff member' : 'student'}(s).${result.summary.unassignedCount ? ` ${result.summary.unassignedCount} remained unassigned.` : ''}`,
    });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message });
  }
};

export const transferWardenStudentRoom = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const result = await transferStudentRoom({
      studentId: req.params.id,
      hostelId,
      targetRoomId: req.body?.target_room_id || null,
      autoAllocate: Boolean(req.body?.auto_allocate),
      policyOverrides: req.body?.policy_overrides || {
        fill_strategy: req.body?.fill_strategy,
        department_rule: req.body?.department_rule,
        batch_rule: req.body?.batch_rule,
        rule_enforcement: req.body?.rule_enforcement,
      },
      roomTypeId: req.body?.room_type_id || null,
      preferredFloor: req.body?.preferred_floor ?? null,
      strictFilter: Boolean(req.body?.strict_filter),
      actorId: req.user?.userId || null,
    });
    res.json({
      success: true,
      data: result,
      message: `Transferred ${result.userName} to Room ${result.newRoom.room_number}.`,
    });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message });
  }
};

export const transferWardenStudentHostel = async (req, res) => {
  try {
    const hostelId = getHostelId(req.user);
    if (!hostelId) return res.status(400).json({ success: false, message: 'Hostel binding missing.' });
    const result = await transferStudentHostel({
      studentId: req.params.id,
      fromHostelId: hostelId,
      targetHostelId: req.body?.target_hostel_id,
      targetSessionId: req.body?.target_session_id || null,
      autoAllocateRoom: req.body?.auto_allocate_room !== undefined ? Boolean(req.body.auto_allocate_room) : null,
      targetRoomId: req.body?.target_room_id || null,
      policyOverrides: req.body?.policy_overrides || {
        fill_strategy: req.body?.fill_strategy,
        department_rule: req.body?.department_rule,
        batch_rule: req.body?.batch_rule,
        rule_enforcement: req.body?.rule_enforcement,
      },
      roomTypeId: req.body?.room_type_id || null,
      preferredFloor: req.body?.preferred_floor ?? null,
      strictFilter: Boolean(req.body?.strict_filter),
      actorId: req.user?.userId || null,
    });
    res.json({
      success: true,
      data: result,
      message: `Transferred ${result.userName} to ${result.targetHostelName}.${result.newRoom?.status === 'allotted' ? ` Assigned Room ${result.newRoom.room_number}.` : ''}`,
    });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message });
  }
};
