import { Op } from 'sequelize';
import {
  DayReductionRequest,
  Hostel,
  Leave,
  Outpass,
  ReductionDecision,
  User,
  WorkflowApprovalStep,
  sequelize,
} from '../models/index.js';
import { findImsStaffByEmail, listImsTutorRolls } from '../services/imsStudentRecords.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import {
  attachWorkflowSteps,
  dispatchStageNotifications,
  recordPreApprovalDecision,
  resolveStudentTutor,
  workflowError,
} from '../services/workflowEngine.js';
import { PENDING_LEAVE_STATUSES } from '../../shared/workflowSettings.js';
import { outpassClearanceAuditFields } from '../services/outpassRequests.js';

export async function resolveAssignedStudents(user) {
  const email = String(user?.userMail || user?.verified_email || '').trim().toLowerCase();
  if (!email) return [];
  let rolls = [];
  try {
    const staff = await findImsStaffByEmail(email);
    rolls = await listImsTutorRolls(email, staff?.staffId || null);
  } catch {
    throw workflowError(503, 'The IMS Tutor lookup is temporarily unavailable. Please try again.');
  }
  if (!rolls.length) return [];
  return User.findAll({
    where: { roll_number: { [Op.in]: rolls }, status: true },
    attributes: ['userId', 'userName', 'roll_number', 'hostel_id', 'profile_picture'],
    include: [{ model: Hostel, attributes: ['id', 'name'] }],
    order: [['roll_number', 'ASC']],
  });
}

export async function verifyTutorOwnsStudent(tutorUser, student) {
  const tutorEmail = String(tutorUser?.userMail || tutorUser?.verified_email || '').trim().toLowerCase();
  if (!tutorEmail || !student?.roll_number) return false;
  const assigned = await resolveStudentTutor(student);
  return Boolean(assigned?.email && assigned.email.trim().toLowerCase() === tutorEmail);
}

export const getTutorDashboard = async (req, res) => {
  try {
    const students = await resolveAssignedStudents(req.user);
    const studentIds = students.map(s => s.userId);

    if (!studentIds.length) {
      return res.json({
        success: true,
        data: { students: [], outpasses: [], leaves: [], reductions: [] },
      });
    }

    const [outpassesRaw, leavesRaw, reductionsRaw] = await Promise.all([
      Outpass.findAll({
        where: { student_id: { [Op.in]: studentIds } },
        attributes: { exclude: ['qr_token', ...outpassClearanceAuditFields] },
        include: [
          { model: User, as: 'Student', attributes: ['userId', 'userName', 'roll_number'] },
          { model: Hostel, as: 'Hostel', attributes: ['id', 'name'] },
        ],
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
      Leave.findAll({
        where: { student_id: { [Op.in]: studentIds } },
        include: [
          { model: User, as: 'Student', attributes: ['userId', 'userName', 'roll_number'] },
          { model: Hostel, as: 'Hostel', attributes: ['id', 'name'] },
        ],
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
      DayReductionRequest.findAll({
        where: { student_id: { [Op.in]: studentIds } },
        include: [
          { model: User, as: 'Student', attributes: ['userId', 'userName', 'roll_number'] },
          { model: Hostel, as: 'Hostel', attributes: ['id', 'name'] },
        ],
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
    ]);

    const [outpasses, leaves, reductions] = await Promise.all([
      attachWorkflowSteps(outpassesRaw, 'outpass'),
      attachWorkflowSteps(leavesRaw, 'leave'),
      attachWorkflowSteps(reductionsRaw, 'reduction'),
    ]);

    const filterRelevant = rows => rows.filter(r => r.ApprovalSteps?.some(s => s.stage === 'tutor'));

    res.json({
      success: true,
      data: {
        students,
        outpasses: filterRelevant(outpasses),
        leaves: filterRelevant(leaves),
        reductions: filterRelevant(reductions).map(r => ({
          ...r,
          document: r.document ? { name: r.document.name, mime: r.document.mime, size: r.document.size } : null,
        })),
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Tutor dashboard error:', error);
    res.status(500).json({ success: false, message: 'Unable to load tutor dashboard.' });
  }
};

export const decideTutorRequest = async (req, res) => {
  const { entityType, id } = req.params;
  const { decision, remarks } = req.body || {};
  if (!['outpass', 'leave', 'reduction'].includes(entityType)) {
    return res.status(400).json({ success: false, message: 'Unsupported request type.' });
  }
  if (!['approved', 'rejected'].includes(decision)) {
    return res.status(400).json({ success: false, message: 'Choose approved or rejected.' });
  }

  try {
    let postCommit = null;
    await sequelize.transaction(async transaction => {
      let request = null;
      if (entityType === 'outpass') request = await Outpass.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (entityType === 'leave') request = await Leave.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (entityType === 'reduction') request = await DayReductionRequest.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!request) throw workflowError(404, 'Request not found.');

      const student = await User.findByPk(request.student_id, {
        attributes: ['userId', 'userName', 'roll_number', 'hostel_id'],
        transaction,
      });
      if (!student || !(await verifyTutorOwnsStudent(req.user, student))) {
        throw workflowError(403, 'You are not assigned as the IMS tutor for this student.');
      }

      if (entityType === 'outpass' && request.status !== 'pending') {
        throw workflowError(409, 'This gate pass is no longer pending.');
      }
      if (entityType === 'leave' && !PENDING_LEAVE_STATUSES.includes(request.status)) {
        throw workflowError(409, 'This leave request has already been processed.');
      }
      if (entityType === 'reduction' && !['pending_admin', 'needs_correction'].includes(request.status)) {
        throw workflowError(409, 'This reduction request has already been decided.');
      }

      const hostelId = request.hostel_id || student.hostel_id;
      const settings = hostelId ? (await getHostelWorkflowSettings(hostelId, { transaction })).configuration : null;

      const result = await recordPreApprovalDecision({
        entityType,
        entityId: Number(id),
        stage: 'tutor',
        decision,
        actor: req.user,
        channel: 'portal',
        remarks,
        transaction,
      });

      if (entityType === 'outpass' && decision === 'rejected') {
        await request.update({ status: 'rejected', qr_token: null, remarks: remarks || 'Rejected by tutor' }, { transaction });
      } else if (entityType === 'leave') {
        await request.update({ status: result.nextLeaveStatus }, { transaction });
      } else if (entityType === 'reduction') {
        if (decision === 'rejected') {
          await request.update({ status: 'rejected_by_tutor', decided_at: new Date() }, { transaction });
        }
        await ReductionDecision.create({
          request_id: request.id,
          actor_id: req.user.userId,
          actor_role: 'tutor',
          action: decision === 'approved' ? 'tutor_approved' : 'tutor_rejected',
          remarks: remarks || null,
        }, { transaction });
      }

      const hostel = hostelId ? await Hostel.findByPk(hostelId, { attributes: ['name'], transaction }) : null;
      postCommit = {
        entityType,
        entityId: Number(id),
        hostelName: hostel?.name || null,
        student,
        steps: result.steps,
        settings,
      };
    });

    if (postCommit) await dispatchStageNotifications(postCommit);
    res.json({ success: true, message: `Tutor ${decision} recorded.` });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || 'Unable to record tutor decision.' });
  }
};
