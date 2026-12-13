import { Enrollment, Outpass, OutpassParentDecision, ParentStudent, Session, User, Hostel, HostelRoom, RoomAllotment } from '../models/index.js';
import sequelize from '../config/database.js';
import { Op } from 'sequelize';
import crypto from 'crypto';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { createOutpassRequest, outpassClearanceAuditFields, OutpassPolicyError, withinGateHours } from '../services/outpassRequests.js';
import { requiredPreApprovals } from '../../shared/workflowSettings.js';
import {
  assertPreApprovalsSatisfied,
  attachWorkflowSteps,
  dispatchStageNotifications,
  notifyOverrideParties,
  recordPreApprovalDecision,
} from '../services/workflowEngine.js';

export const outpassConsentIncludes = () => [
  { model: Hostel, as: 'Hostel', attributes: ['id', 'name', 'parent_approval_required'] },
  { model: OutpassParentDecision, as: 'ParentDecision', attributes: ['decision'] },
];

function studentPass(outpass, outpassSettings, residentType) {
  if (!outpass) return outpass;
  const plain = typeof outpass.toJSON === 'function' ? outpass.toJSON() : { ...outpass };
  const steps = plain.ApprovalSteps || [];
  const pendingPreStep = steps.some(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending');
  const legacyPendingConsent = residentType !== 'staff' &&
    plain.Hostel?.parent_approval_required && plain.ParentDecision?.decision !== 'approved';
  if (plain.status === 'approved' && (pendingPreStep || (!steps.length && legacyPendingConsent))) {
    return { ...plain, qr_token: null };
  }
  const revealHours = Number(outpassSettings?.qr_reveal_hours_before || 0);
  if (plain.status === 'approved' && revealHours > 0 && plain.from_date && plain.qr_token) {
    const revealAt = new Date(new Date(plain.from_date).getTime() - revealHours * 3600 * 1000);
    if (Date.now() < revealAt.getTime()) {
      return { ...plain, qr_token: null, qr_available_at: revealAt.toISOString() };
    }
  }
  return plain;
}

const consentError = (status, message) => Object.assign(new Error(message), { status });

async function consentPolicy(outpass, transaction) {
  const hostel = await Hostel.findByPk(outpass.hostel_id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!hostel) throw consentError(404, 'Hostel not found.');
  return hostel.parent_approval_required;
}

function linkedParent(outpass, parentId, transaction) {
  return ParentStudent.findOne({ where: { student_id: outpass.student_id, parent_id: parentId },
    transaction, lock: transaction.LOCK.UPDATE });
}

async function requireParentConsent(outpass, transaction, settings, reqBody = null, actor = null, residentType) {
  const fallbackParent = await consentPolicy(outpass, transaction);
  const generatedFromLeave = outpass.remarks?.startsWith('Auto-generated from Leave #');
  const durationHours = (new Date(outpass.to_date) - new Date(outpass.from_date)) / 3600000;
  return assertPreApprovalsSatisfied({
    entityType: 'outpass',
    entityId: outpass.id,
    settings,
    reqBody,
    actor,
    transaction,
    fallbackParentRequired: fallbackParent && residentType !== 'staff',
    fallbackTutorRequired: generatedFromLeave && requiredPreApprovals(settings, 'outpass', { durationHours, residentType }).tutor,
  });
}

const sendDecisionError = (res, error) => {
  if (error.status) return res.status(error.status).json({ success: false, message: error.message });
  console.error('Outpass decision failed:', error.name);
  return res.status(500).json({ success: false, message: 'Unable to process the outpass.' });
};

// ==================================================================
// STUDENT FUNCTIONS
// ==================================================================

export const createOutpass = async (req, res) => {
  try {
    const { outpass, notification } = await sequelize.transaction(async transaction => {
      const student = await User.findByPk(req.user.userId, {
        attributes: ['userId', 'userName', 'roll_number', 'hostel_id', 'resident_type'],
        transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!student?.hostel_id) throw new OutpassPolicyError('You must be enrolled in a hostel to request an outpass');
      const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(student.hostel_id, { transaction });
      return createOutpassRequest({ values: req.body || {}, student, settings, hostelName, transaction });
    });
    await dispatchStageNotifications(notification);
    const enriched = await attachWorkflowSteps(outpass, 'outpass');
    res.status(201).json({ success: true, data: enriched, message: 'Outpass request submitted successfully' });
  } catch (error) {
    if (error.status) return sendDecisionError(res, error);
    console.error('Create outpass error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMyOutpasses = async (req, res) => {
  try {
    const outpasses = await Outpass.findAll({
      where: { student_id: req.user.userId },
      attributes: { exclude: outpassClearanceAuditFields },
      include: [{ model: User, as: 'Approver', attributes: ['userId', 'userName'], required: false }, ...outpassConsentIncludes()],
      order: [['createdAt', 'DESC']],
    });
    const withSteps = await attachWorkflowSteps(outpasses, 'outpass');
    const settings = req.user.hostel_id ? (await getHostelWorkflowSettings(req.user.hostel_id)).configuration.outpass : null;
    res.json({ success: true, data: withSteps.map(row => studentPass(row, settings, req.user.resident_type)) });
  } catch (error) {
    if (error.status) return sendDecisionError(res, error);
    console.error('Get my outpasses error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getCurrentOutpass = async (req, res) => {
  try {
    const outpass = await Outpass.findOne({
      where: {
        student_id: req.user.userId,
        status: { [Op.in]: ['pending', 'approved', 'outside'] },
      },
      attributes: { exclude: outpassClearanceAuditFields },
      include: [{ model: User, as: 'Student', attributes: ['userName', 'roll_number'] }, ...outpassConsentIncludes()],
    });
    const withSteps = outpass ? await attachWorkflowSteps(outpass, 'outpass') : null;
    const settings = req.user.hostel_id ? (await getHostelWorkflowSettings(req.user.hostel_id)).configuration.outpass : null;
    res.json({ success: true, data: studentPass(withSteps, settings, req.user.resident_type) });
  } catch (error) {
    if (error.status) return sendDecisionError(res, error);
    console.error('Get current outpass error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const cancelOutpass = async (req, res) => {
  try {
    const { id } = req.params;
    const outpass = await Outpass.findOne({ where: { id, student_id: req.user.userId } });

    if (!outpass) {
      return res.status(404).json({ success: false, message: 'Outpass request not found' });
    }

    if (outpass.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Only pending outpass requests can be cancelled' });
    }

    const [cancelled] = await Outpass.update({ status: 'cancelled' }, {
      where: { id, student_id: req.user.userId, status: 'pending' },
    });
    if (!cancelled) return res.status(409).json({ success: false, message: 'Outpass is no longer pending.' });
    res.json({ success: true, message: 'Outpass request cancelled successfully' });
  } catch (error) {
    console.error('Cancel outpass error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ==================================================================
// WARDEN FUNCTIONS
// ==================================================================

async function attachResidentDetails(records, hostelId) {
  const ids = [...new Set(records.filter(row => row.Student).map(row => row.student_id))];
  if (!ids.length) return records;
  const [rooms, enrollments] = await Promise.all([
    RoomAllotment.findAll({
      where: { student_id: ids, is_active: true }, attributes: ['student_id'],
      include: [{ model: HostelRoom, attributes: ['room_number'], where: { hostel_id: hostelId } }],
      raw: true,
    }),
    Enrollment.findAll({
      where: { student_id: ids, hostel_id: hostelId, status: ['active', 'suspended'] },
      attributes: ['student_id', 'department', 'erp_batch_year'],
      include: [{ model: Session, attributes: ['erp_batch_year'], required: false }],
      order: [['id', 'ASC']], raw: true,
    }),
  ]);
  const roomById = new Map(rooms.map(row => [row.student_id, row['HostelRoom.room_number']]));
  const enrollmentById = new Map(enrollments.map(row => [row.student_id, row]));
  return records.map(record => {
    const pass = record.toJSON ? record.toJSON() : record;
    if (!pass.Student) return pass;
    const enrollment = enrollmentById.get(pass.student_id);
    return { ...pass, Student: {
      ...pass.Student,
      room_number: roomById.get(pass.student_id) || null,
      department: enrollment?.department || pass.Student.department_name || null,
      batch_year: enrollment?.erp_batch_year || enrollment?.["Session.erp_batch_year"] || null,
    } };
  });
}

export const getWardenOutpasses = async (req, res) => {
  try {
    const hostelId = req.user.hostel_id;
    if (!hostelId) return res.status(403).json({ success: false, message: 'Hostel binding missing.' });
    const { status, search } = req.query;

    const whereClause = { hostel_id: hostelId };
    const id = req.params?.id;
    if (id) {
      if (!/^[1-9]\d*$/.test(id)) return res.status(404).json({ message: 'Gate pass unavailable.' });
      whereClause.id = id;
    } else if (status && status !== 'all') {
      whereClause.status = status;
    }

    const studentWhere = {};
    if (search) {
      studentWhere[Op.or] = [
        { userName: { [Op.like]: `%${search}%` } },
        { roll_number: { [Op.like]: `%${search}%` } },
      ];
    }

    const outpasses = await Outpass.findAll({
      where: whereClause,
      attributes: { exclude: ['qr_token'] },
      include: [{
        model: User,
        as: 'Student',
        attributes: ['userId', 'userName', 'roll_number', 'profile_picture', 'department_name'],
        where: !id && search ? studentWhere : undefined,
      }, { model: User, as: 'Approver', attributes: ['userId', 'userName'], required: false }, ...outpassConsentIncludes()],
      order: [['createdAt', 'DESC']],
    });

    const withSteps = await attachResidentDetails(await attachWorkflowSteps(outpasses, 'outpass'), hostelId);
    if (id) {
      const pass = withSteps[0];
      if (!pass) return res.status(404).json({ message: 'Gate pass unavailable.' });
      const previous = { hostel_id: hostelId, student_id: pass.student_id, id: { [Op.ne]: id } };
      const now = new Date();
      const [recent, lateReturns, overdue] = await Promise.all([
        Outpass.findAll({
          where: previous, attributes: ['id', 'from_date', 'destination', 'status'],
          order: [['createdAt', 'DESC']], limit: 5,
        }),
        Outpass.count({ where: { ...previous, status: 'late_return',
          return_time: { [Op.gte]: new Date(now.getTime() - 30 * 86400000) } } }),
        Outpass.count({ where: { ...previous, status: 'outside', to_date: { [Op.lt]: now } } }),
      ]);
      return res.json({ success: true, data: {
        ...(pass.toJSON ? pass.toJSON() : pass), recent, lateReturns, overdue,
      } });
    }
    res.json({ success: true, data: withSteps });
  } catch (error) {
    console.error('Get warden outpasses error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

const wardenDecision = approved => async (req, res) => {
  try {
    const { hostel_id, userId } = req.user;
    if (!hostel_id) throw consentError(403, 'Hostel binding missing.');
    let overrideInfo = null;
    let studentRecord = null;
    const outpass = await sequelize.transaction(async transaction => {
      const request = await Outpass.findOne({
        where: { id: req.params.id, hostel_id }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!request) throw consentError(404, 'Outpass not found');
      if (request.status !== 'pending') throw consentError(409, 'Outpass is not in pending status');
      if (req.body?.version != null && new Date(req.body.version).getTime() !== request.updatedAt.getTime()) {
        throw consentError(409, 'This gate pass changed. Review the latest details.');
      }
      if (!approved && req.body?.version != null && !String(req.body.remarks || '').trim()) {
        throw consentError(400, 'Enter a reason for declining.');
      }
      if (approved) {
        const { configuration: settings } = await getHostelWorkflowSettings(request.hostel_id, { transaction });
        overrideInfo = await requireParentConsent(request, transaction, settings, req.body, req.user);
        if (overrideInfo?.overridden) {
          studentRecord = await User.findByPk(request.student_id, {
            attributes: ['userId', 'userName', 'roll_number', 'resident_type'],
            transaction,
          });
        }
      }
      const overrideNote = overrideInfo?.overridden
        ? `${req.body?.remarks ? `${req.body.remarks} — ` : ''}[Override: ${overrideInfo.overrideReason}]`
        : req.body?.remarks;
      await request.update({
        status: approved ? 'approved' : 'rejected',
        qr_token: approved ? crypto.randomBytes(32).toString('hex') : null,
        approved_by: userId,
        approved_date: new Date(),
        remarks: overrideNote,
      }, { transaction });
      return request;
    });
    if (overrideInfo?.overridden && studentRecord) {
      await notifyOverrideParties({
        student: studentRecord,
        entityType: 'outpass',
        entityId: outpass.id,
        overriddenStages: overrideInfo.overriddenStages,
        reason: overrideInfo.overrideReason,
      });
    }
    res.json({ success: true, data: outpass, message: 'Outpass request ' + outpass.status });
  } catch (error) {
    return sendDecisionError(res, error);
  }
};

export const approveOutpass = wardenDecision(true);
export const rejectOutpass = wardenDecision(false);

export const clearLateReturn = async (req, res) => {
  try {
    const { hostel_id, userId } = req.user;
    if (!hostel_id) throw consentError(403, 'Hostel binding missing.');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 1000) {
      throw consentError(400, 'Enter a clearance reason between 5 and 1000 characters.');
    }
    const clearance = await sequelize.transaction(async transaction => {
      const pass = await Outpass.findOne({
        where: { id: req.params.id, hostel_id }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!pass) throw consentError(404, 'Gate pass not found.');
      if (pass.status !== 'late_return') throw consentError(409, 'This pass has no recorded late return.');
      if (pass.late_return_cleared_at) throw consentError(409, 'This late return is already cleared.');
      const values = {
        late_return_cleared_at: new Date(), late_return_cleared_by: userId, late_return_clearance_reason: reason,
      };
      await pass.update(values, { transaction });
      return values;
    });
    res.json({ success: true, data: clearance, message: 'Late return cleared.' });
  } catch (error) {
    return sendDecisionError(res, error);
  }
};

export const decideParentOutpass = async (req, res) => {
  const { decision } = req.body || {};
  if (!['approved', 'declined'].includes(decision)) {
    return res.status(400).json({ success: false, message: 'Choose approve or decline.' });
  }
  try {
    let postCommit = null;
    await sequelize.transaction(async transaction => {
      const outpass = await Outpass.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!outpass) throw consentError(404, 'Outpass not found');
      if (!await linkedParent(outpass, req.user.userId, transaction)) throw consentError(404, 'Outpass not found');
      const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(outpass.hostel_id, { transaction });
      const required = Boolean(settings.outpass.require_parent_approval) || await consentPolicy(outpass, transaction);
      if (!['pending', 'approved'].includes(outpass.status) || !required) {
        throw consentError(409, 'This outpass is no longer awaiting parent consent.');
      }

      // Check if WorkflowApprovalStep exists; if so, use sequential/parallel workflow engine.
      const existing = await OutpassParentDecision.findByPk(outpass.id, { transaction, lock: transaction.LOCK.UPDATE });
      const { steps, alreadyRecorded } = await recordPreApprovalDecision({
        entityType: 'outpass',
        entityId: outpass.id,
        stage: 'parent',
        decision,
        actor: req.user,
        channel: 'portal',
        remarks: req.body?.remarks,
        transaction,
      }).catch(async err => {
        // Fallback for unit tests or legacy outpasses without WorkflowApprovalStep rows.
        if (err.status === 409 && err.message.includes('does not require')) {
          if (existing) {
            if (existing.parent_id === req.user.userId && existing.decision === decision) return { alreadyRecorded: true, steps: [] };
            throw consentError(409, 'Parent consent has already been recorded.');
          }
          await OutpassParentDecision.create({ outpass_id: outpass.id, parent_id: req.user.userId, decision }, { transaction });
          return { alreadyRecorded: false, steps: [] };
        }
        throw err;
      });

      if (alreadyRecorded) return;
      if (decision === 'declined') await outpass.update({ status: 'rejected', qr_token: null }, { transaction });
      if (steps?.length) {
        const student = await User.findByPk(outpass.student_id, {
          attributes: ['userId', 'userName', 'roll_number', 'resident_type'],
          transaction,
        });
        postCommit = {
          entityType: 'outpass',
          entityId: outpass.id,
          hostelName,
          student,
          steps,
          settings,
          summaryLines: [
            ['Purpose', outpass.purpose],
            ['Destination', outpass.destination],
            ['Planned Exit', new Date(outpass.from_date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
            ['Return By', new Date(outpass.to_date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
          ],
        };
      }
    });
    if (postCommit) await dispatchStageNotifications(postCommit);
    res.json({ success: true, message: 'Parent decision recorded.' });
  } catch (error) {
    return sendDecisionError(res, error);
  }
};

// ==================================================================
// SECURITY FUNCTIONS
// ==================================================================

export const scanOutpassQR = async (req, res) => {
  try {
    const { qrToken } = req.body || {};
    if (typeof qrToken !== 'string' || !qrToken) {
      return res.status(400).json({ success: false, message: 'QR Token is required' });
    }

    const now = new Date();
    const outpass = await Outpass.findOne({
      where: { qr_token: qrToken },
      attributes: { exclude: outpassClearanceAuditFields },
      include: [
        {
          model: User,
          as: 'Student',
          attributes: ['userId', 'userName', 'roll_number', 'profile_picture', 'hostel_id', 'resident_type'],
          include: [{ model: Hostel, attributes: ['name'] }],
        },
        { model: Hostel, as: 'Hostel', attributes: ['name'] },
      ],
    });
    if (!outpass) throw consentError(400, 'Invalid QR');

    const scannedStatus = outpass.status;
    const recordingReturn = scannedStatus === 'outside' || (
      scannedStatus === 'expired' && outpass.exit_time && !outpass.return_time
    );
    if (!recordingReturn && scannedStatus !== 'approved') {
      const messages = {
        completed: 'Already Completed',
        late_return: 'Already Completed',
        expired: 'Expired Outpass',
        cancelled: 'QR Verification Failed - Request cancelled or rejected',
        rejected: 'QR Verification Failed - Request cancelled or rejected',
      };
      return res.status(400).json({ success: false, message: messages[scannedStatus] || 'Invalid Outpass Status', data: outpass });
    }

    const result = await sequelize.transaction(async transaction => {
      const current = await Outpass.findOne({
        where: { id: outpass.id, status: scannedStatus, qr_token: qrToken },
        transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!current || (recordingReturn && current.return_time)) {
        throw consentError(409, 'This outpass was already updated. Refresh before scanning again.');
      }
      const dueAt = new Date(current.to_date).getTime();
      if (recordingReturn) {
        // An on-time return needs no grace period. Keep the arrival record even during a settings outage.
        let settingsUnavailable = false;
        let graceMinutes = 0;
        if (now.getTime() > dueAt) {
          try {
            const { configuration } = await getHostelWorkflowSettings(current.hostel_id, { transaction });
            graceMinutes = configuration.outpass.late_return_grace_minutes;
          } catch (error) {
            if (error.code !== 'WORKFLOW_SETTINGS_UNAVAILABLE') throw error;
            settingsUnavailable = true;
          }
        }
        const late = now.getTime() > dueAt + graceMinutes * 60000;
        const values = { return_time: now, status: late ? 'late_return' : 'completed' };
        await current.update(values, { transaction });
        const message = settingsUnavailable ? 'Return recorded after the scheduled time. The hostel grace period was unavailable.'
          : late ? 'Late Return Recorded' : 'Return Recorded Successfully';
        return { values, message };
      }

      const { configuration: settings } = await getHostelWorkflowSettings(current.hostel_id, { transaction });
      const fromTime = new Date(current.from_date).getTime();
      if (!Number.isFinite(fromTime) || !Number.isFinite(dueAt) || fromTime >= dueAt) {
        throw consentError(409, 'This outpass has an invalid exit or return time.');
      }
      if (now.getTime() > dueAt + settings.outpass.auto_expire_hours_after_to * 3600000) {
        const values = { status: 'expired' };
        await current.update(values, { transaction });
        return { values, error: true, message: 'Expired Outpass' };
      }
      if (now.getTime() < fromTime) throw consentError(400, 'The scheduled exit time has not started.');
      if (now.getTime() >= dueAt) throw consentError(400, 'The scheduled return time has passed.');
      if (!withinGateHours(now, settings.outpass)) throw consentError(400, 'The gate is outside the hostel’s allowed exit hours.');

      await requireParentConsent(current, transaction, settings, null, null, outpass.Student?.resident_type);
      const values = { exit_time: now, status: 'outside' };
      await current.update(values, { transaction });
      return { values, message: 'Exit Recorded Successfully' };
    });

    for (const [key, value] of Object.entries(result.values)) outpass.setDataValue(key, value);
    return res.status(result.error ? 400 : 200).json({ success: !result.error, message: result.message, data: outpass });
  } catch (error) {
    if (error.status) return sendDecisionError(res, error);
    console.error('Scan QR error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

async function findGateActivity(options) {
  const records = await Outpass.findAll({
    ...options,
    attributes: { exclude: outpassClearanceAuditFields },
    include: [
      {
        model: User,
        as: 'Student',
        attributes: ['userName', 'roll_number', 'profile_picture', 'department_name'],
        include: [{
          model: Enrollment,
          as: 'tbl_Enrollment',
          attributes: ['erp_batch_year', 'department'],
          separate: true,
          order: [['id', 'DESC']],
          include: [{ model: Session, attributes: ['erp_batch_year'] }],
        }],
      },
      { model: Hostel, as: 'Hostel', attributes: ['name'] },
    ],
  });

  return records.map(record => {
    const pass = record.toJSON();
    if (pass.Student) {
      const { userName, roll_number, profile_picture, department_name, tbl_enrollment } = pass.Student;
      const enrollment = tbl_enrollment?.[0];
      pass.Student = {
        userName,
        roll_number,
        profile_picture,
        department_name: department_name?.trim() || enrollment?.department?.trim() || null,
        admission_year: enrollment?.erp_batch_year ?? enrollment?.Session?.erp_batch_year ?? null,
      };
    }
    return pass;
  });
}

export const getTodayGateActivity = async (req, res) => {
  try {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const activities = await findGateActivity({
      where: {
        [Op.or]: [
          { exit_time: { [Op.gte]: todayStart } },
          { return_time: { [Op.gte]: todayStart } },
        ],
      },
      order: [['updatedAt', 'DESC']],
    });

    res.json({ success: true, data: activities });
  } catch (error) {
    console.error('Get activity error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getStudentsCurrentlyOutside = async (req, res) => {
  try {
    const students = await findGateActivity({
      where: { status: 'outside' },
      order: [['exit_time', 'ASC']],
    });

    res.json({ success: true, data: students });
  } catch (error) {
    console.error('Get students outside error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getRecentScans = async (req, res) => {
  try {
    const scans = await findGateActivity({
      where: {
        status: { [Op.in]: ['outside', 'completed', 'late_return'] },
      },
      order: [['updatedAt', 'DESC']],
      limit: 20,
    });

    res.json({ success: true, data: scans });
  } catch (error) {
    console.error('Get recent scans error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ==================================================================
// ADMIN & DASHBOARD FUNCTIONS
// ==================================================================

export const getAllOutpasses = async (req, res) => {
  try {
    const { status, hostel_id, search } = req.query;

    const whereClause = {};
    if (status && status !== 'all') {
      whereClause.status = status;
    }
    if (hostel_id && hostel_id !== 'all') {
      whereClause.hostel_id = hostel_id;
    }

    const studentWhere = {};
    if (search) {
      studentWhere[Op.or] = [
        { userName: { [Op.like]: `%${search}%` } },
        { roll_number: { [Op.like]: `%${search}%` } },
      ];
    }

    const outpasses = await Outpass.findAll({
      where: whereClause,
      include: [
        {
          model: User,
          as: 'Student',
          attributes: ['userId', 'userName', 'roll_number', 'profile_picture'],
          where: search ? studentWhere : undefined,
        },
        {
          model: Hostel,
          as: 'Hostel',
          attributes: ['name'],
        },
      ],
      order: [['createdAt', 'DESC']],
    });

    const withSteps = await attachWorkflowSteps(outpasses, 'outpass');
    res.json({ success: true, data: withSteps });
  } catch (error) {
    console.error('Get all outpasses error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const toggleParentApproval = async (req, res) => {
  try {
    const { hostelId, parentApprovalRequired } = req.body;

    if (!hostelId) {
      return res.status(400).json({ success: false, message: 'Hostel ID is required' });
    }

    const hostel = await Hostel.findByPk(hostelId);
    if (!hostel) {
      return res.status(404).json({ success: false, message: 'Hostel not found' });
    }

    const { saveHostelWorkflowSettings } = await import('../services/workflowSettingsService.js');
    const current = await getHostelWorkflowSettings(hostelId);
    await saveHostelWorkflowSettings(
      hostelId,
      {
        ...current.configuration,
        outpass: { ...current.configuration.outpass, require_parent_approval: Boolean(parentApprovalRequired) },
      },
      req.user
    );

    res.json({ success: true, message: `Parent approval settings updated for hostel ${hostel.name}` });
  } catch (error) {
    if (error.status) return sendDecisionError(res, error);
    console.error('Toggle parent approval error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
