import {
  User, ParentStudent, Enrollment, HostelRoom, RoomAllotment,
  Attendance, GPSAttendance, StudentFee, MessBill, Leave, Outpass, Complaint,
  HostelNotice, InAppNotification, Hostel, DayReductionRequest, ReductionDecision, sequelize
} from '../models/index.js';
import { Op } from 'sequelize';
import bcrypt from 'bcryptjs';
import { outpassConsentIncludes } from './outpassController.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import {
  attachWorkflowSteps,
  dispatchStageNotifications,
  recordPreApprovalDecision,
  workflowError,
} from '../services/workflowEngine.js';
import { PENDING_LEAVE_STATUSES } from '../../shared/workflowSettings.js';
import { outpassClearanceAuditFields } from '../services/outpassRequests.js';
import { getTimeZoneDateString } from '../utils/dateUtils.js';
import { mergeRecordedAttendance } from '../utils/recordedAttendance.js';

// Helper to verify parent-student link
const verifyLink = async (parentId, studentId) => {
  const link = await ParentStudent.findOne({
    where: { parent_id: parentId, student_id: studentId }
  });
  return !!link;
};

async function readAttendanceDays(studentId, today) {
  const throughToday = { [Op.lte]: today };
  const [manual, gps] = await Promise.all([
    Attendance.findAll({
      where: { student_id: studentId, date: throughToday, [Op.or]: [{ is_monthly: false }, { is_monthly: null }] },
      attributes: ['student_id', 'date', 'status', 'reduction_request_id'],
      order: [['date', 'DESC'], ['id', 'DESC']],
    }),
    GPSAttendance.findAll({
      where: { user_id: studentId, attendance_date: throughToday },
      attributes: ['id', 'user_id', 'attendance_date', 'status'],
      order: [['marked_at', 'DESC'], ['id', 'DESC']],
    }),
  ]);
  return mergeRecordedAttendance(manual, gps).map(({ date, status }) => ({ date, status }));
}

export const getLinkedStudents = async (req, res) => {
  try {
    const parentId = req.user.userId;
    const links = await ParentStudent.findAll({
      where: { parent_id: parentId },
      include: [{
        model: User,
        as: 'Student',
        attributes: ['userId', 'userName', 'roll_number', 'profile_picture', 'hostel_id'],
        include: [{ model: Hostel, attributes: ['name'] }]
      }]
    });

    const students = links.map(l => l.Student).filter(Boolean);
    res.json({ success: true, data: students });
  } catch (error) {
    console.error('Get linked students error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getStudentRequests = async (req, res) => {
  try {
    const studentId = Number(req.params.studentId);
    const page = Number(req.query.page ?? 1);
    const kind = req.query.kind;
    const requestTypes = {
      outpass: { model: Outpass, fields: ['purpose', 'destination', 'exit_time', 'return_time'], include: outpassConsentIncludes },
      leave: { model: Leave, fields: ['leave_type', 'reason'] },
      reduction: { model: DayReductionRequest, fields: ['category', 'reason', 'activity'] },
    };
    if (!Number.isSafeInteger(studentId) || studentId < 1 || !Number.isSafeInteger(page) ||
        page < 1 || page > 100000 || typeof kind !== 'string' || !Object.hasOwn(requestTypes, kind)) {
      return res.status(400).json({ success: false, message: 'Invalid request history filters.' });
    }
    if (!await verifyLink(req.user.userId, studentId)) {
      return res.status(403).json({ success: false, message: 'Access denied: Student is not linked to this parent account' });
    }

    const { model, fields, include } = requestTypes[kind];
    const pageSize = 20;
    const rows = await model.findAll({
      where: { student_id: studentId },
      attributes: ['id', 'hostel_id', 'status', 'from_date', 'to_date', 'createdAt', ...fields],
      ...(include ? { include: include() } : {}),
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      limit: pageSize + 1,
      offset: (page - 1) * pageSize,
    });
    const requests = await attachWorkflowSteps(rows.slice(0, pageSize), kind);
    const data = requests.map(row => {
      const item = typeof row.toJSON === 'function' ? row.toJSON() : row;
      return {
        id: item.id,
        status: item.status,
        from_date: item.from_date,
        to_date: item.to_date,
        createdAt: item.createdAt,
        ...Object.fromEntries(fields.map(field => [field, item[field]])),
        ApprovalSteps: (item.ApprovalSteps || []).map(({ stage, status }) => ({ stage, status })),
        awaiting_stages: item.awaiting_stages || [],
        ...(kind === 'outpass' ? {
          Hostel: { parent_approval_required: Boolean(item.Hostel?.parent_approval_required) },
          ParentDecision: item.ParentDecision ? { decision: item.ParentDecision.decision } : null,
        } : {}),
      };
    });
    res.json({ success: true, data, pagination: { hasMore: rows.length > pageSize } });
  } catch (error) {
    console.error('Get parent request history error:', error);
    res.status(500).json({ success: false, message: 'Could not load request history.' });
  }
};

export const getStudentDashboard = async (req, res) => {
  try {
    const parentId = req.user.userId;
    const studentId = parseInt(req.params.studentId, 10);

    const isLinked = await verifyLink(parentId, studentId);
    if (!isLinked) {
      return res.status(403).json({ success: false, message: 'Access denied: Student is not linked to this parent account' });
    }

    // Fetch Student Info & Hostel/Enrollment
    const student = await User.findByPk(studentId, {
      attributes: ['userId', 'userName', 'roll_number', 'userMail', 'profile_picture', 'hostel_id'],
      include: [{ model: Hostel, attributes: ['name'] }]
    });

    if (!student) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    // Room info
    const allotment = await RoomAllotment.findOne({
      where: { student_id: studentId, is_active: true },
      include: [{ model: HostelRoom, attributes: ['room_number', 'floor'] }]
    });

    const includeAttendanceDays = req.query.includeAttendanceDays === '1';
    const attendanceToday = includeAttendanceDays ? getTimeZoneDateString() : null;
    const attendanceStats = includeAttendanceDays
      ? await readAttendanceDays(studentId, attendanceToday)
      : await Attendance.findAll({ where: { student_id: studentId }, attributes: ['status'], raw: true });

    const attendanceSummary = {
      present: attendanceStats.filter(a => a.status === 'P').length,
      absent: attendanceStats.filter(a => a.status === 'A').length,
      od: attendanceStats.filter(a => a.status === 'OD').length,
      total: attendanceStats.length
    };

    // Hostel Fee Status
    const fees = await StudentFee.findAll({
      where: { student_id: studentId },
      order: [['createdAt', 'DESC']]
    });

    // Mess Bill Status
    const messBills = await MessBill.findAll({
      where: { student_id: studentId },
      order: [['createdAt', 'DESC']]
    });

    // Leave History
    const leavesRaw = await Leave.findAll({
      where: { student_id: studentId },
      include: [{ model: Hostel, as: 'Hostel', attributes: ['id', 'name'], required: false }],
      order: [['createdAt', 'DESC']],
      limit: 10
    });

    // Outpass History
    const outpassesRaw = await Outpass.findAll({
      where: { student_id: studentId },
      attributes: { exclude: ['qr_token', ...outpassClearanceAuditFields] },
      include: outpassConsentIncludes(),
      order: [['createdAt', 'DESC']],
      limit: 10
    });

    // Mess Reduction History
    const reductionsRaw = await DayReductionRequest.findAll({
      where: { student_id: studentId },
      include: [{ model: Hostel, as: 'Hostel', attributes: ['id', 'name'], required: false }],
      order: [['createdAt', 'DESC']],
      limit: 10
    });

    const [leaves, outpasses, dayReductions, workflow] = await Promise.all([
      attachWorkflowSteps(leavesRaw, 'leave'),
      attachWorkflowSteps(outpassesRaw, 'outpass'),
      attachWorkflowSteps(reductionsRaw, 'reduction'),
      student.hostel_id ? getHostelWorkflowSettings(student.hostel_id) : Promise.resolve({ configuration: null }),
    ]);

    // Complaint Status
    const complaints = await Complaint.findAll({
      where: { student_id: studentId },
      order: [['createdAt', 'DESC']],
      limit: 10
    });

    // Notices
    const notices = await HostelNotice.findAll({
      where: {
        [Op.or]: [
          { hostel_id: student.hostel_id },
          { hostel_id: null }
        ]
      },
      order: [['createdAt', 'DESC']],
      limit: 10
    });

    res.json({
      success: true,
      data: {
        student,
        room: allotment?.HostelRoom || null,
        attendanceSummary,
        ...(includeAttendanceDays ? { attendanceDays: attendanceStats, attendanceToday } : {}),
        fees,
        messBills,
        leaves: leaves.map(row => ({
          ...row,
          document: row.document ? { name: row.document.name, mime: row.document.mime, size: row.document.size } : null,
        })),
        outpasses,
        dayReductions: dayReductions.map(row => ({
          ...row,
          document: row.document ? { name: row.document.name, mime: row.document.mime, size: row.document.size } : null,
        })),
        workflowSettings: workflow?.configuration || null,
        complaints,
        notices
      }
    });
  } catch (error) {
    if (error.code === 'WORKFLOW_SETTINGS_UNAVAILABLE') {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Get student dashboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateProfile = async (req, res) => {
  try {
    const parentId = req.user.userId;
    const { username, email } = req.body;

    if (!username || !email) {
      return res.status(400).json({ success: false, message: 'Username and email are required' });
    }

    const user = await User.findByPk(parentId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Check unique email/username
    const existing = await User.findOne({
      where: {
        [Op.or]: [{ userName: username }, { userMail: email }],
        userId: { [Op.ne]: parentId }
      }
    });

    if (existing) {
      return res.status(400).json({ success: false, message: 'Username or email already in use' });
    }

    await user.update({
      userName: username,
      userMail: email,
      ...(email !== user.userMail && { verified_email: null })
    });

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: {
        id: user.userId,
        username: user.userName,
        email: user.userMail
      }
    });
  } catch (error) {
    console.error('Update parent profile error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getParentNotifications = async (req, res) => {
  try {
    const parentId = req.user.userId;
    const notifications = await InAppNotification.findAll({
      where: { user_id: parentId },
      order: [['createdAt', 'DESC']],
      limit: 30
    });

    res.json({ success: true, data: notifications });
  } catch (error) {
    console.error('Get parent notifications error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const markNotificationRead = async (req, res) => {
  try {
    const parentId = req.user.userId;
    const { id } = req.params;

    const notif = await InAppNotification.findOne({ where: { id, user_id: parentId } });
    if (!notif) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    await notif.update({ status: 'read' });
    res.json({ success: true, message: 'Notification marked as read' });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const decideParentLeave = async (req, res) => {
  const { decision, remarks } = req.body || {};
  if (!['approved', 'declined'].includes(decision)) {
    return res.status(400).json({ success: false, message: 'Choose approve or decline.' });
  }
  try {
    let postCommit = null;
    await sequelize.transaction(async transaction => {
      const leave = await Leave.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!leave) throw workflowError(404, 'Leave request not found.');
      const linked = await verifyLink(req.user.userId, leave.student_id);
      if (!linked) throw workflowError(404, 'Leave request not found.');
      if (!PENDING_LEAVE_STATUSES.includes(leave.status)) {
        throw workflowError(409, 'This leave request is no longer awaiting parent consent.');
      }

      const student = await User.findByPk(leave.student_id, {
        attributes: ['userId', 'userName', 'roll_number', 'hostel_id'],
        transaction,
      });
      const hostelId = leave.hostel_id || student?.hostel_id;
      const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(hostelId, { transaction });

      const result = await recordPreApprovalDecision({
        entityType: 'leave',
        entityId: leave.id,
        stage: 'parent',
        decision,
        actor: req.user,
        channel: 'portal',
        remarks,
        transaction,
      });

      if (!result.alreadyRecorded) {
        await leave.update({ status: result.nextLeaveStatus }, { transaction });
        postCommit = {
          entityType: 'leave',
          entityId: leave.id,
          hostelName,
          student,
          steps: result.steps,
          settings,
          summaryLines: [
            ['Leave Type', leave.leave_type],
            ['From Date', String(leave.from_date).slice(0, 10)],
            ['To Date', String(leave.to_date).slice(0, 10)],
            ['Reason', leave.reason],
          ],
        };
      }
    });

    if (postCommit) await dispatchStageNotifications(postCommit);
    res.json({ success: true, message: 'Parent decision recorded for leave request.' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Parent leave decision error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const decideParentReduction = async (req, res) => {
  const { decision, remarks } = req.body || {};
  if (!['approved', 'declined'].includes(decision)) {
    return res.status(400).json({ success: false, message: 'Choose approve or decline.' });
  }
  try {
    let postCommit = null;
    await sequelize.transaction(async transaction => {
      const request = await DayReductionRequest.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!request) throw workflowError(404, 'Reduction request not found.');
      const linked = await verifyLink(req.user.userId, request.student_id);
      if (!linked) throw workflowError(404, 'Reduction request not found.');
      if (!['pending_admin', 'needs_correction'].includes(request.status)) {
        throw workflowError(409, 'This reduction request is no longer awaiting parent consent.');
      }

      const student = await User.findByPk(request.student_id, {
        attributes: ['userId', 'userName', 'roll_number', 'hostel_id'],
        transaction,
      });
      const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(request.hostel_id, { transaction });

      const result = await recordPreApprovalDecision({
        entityType: 'reduction',
        entityId: request.id,
        stage: 'parent',
        decision,
        actor: req.user,
        channel: 'portal',
        remarks,
        transaction,
      });

      if (!result.alreadyRecorded) {
        if (decision === 'declined') {
          await request.update({ status: 'rejected_by_parent', decided_at: new Date() }, { transaction });
        }
        await ReductionDecision.create({
          request_id: request.id,
          actor_id: req.user.userId,
          actor_role: 'parent',
          action: decision === 'approved' ? 'parent_approved' : 'parent_rejected',
          remarks: remarks || null,
        }, { transaction });

        postCommit = {
          entityType: 'reduction',
          entityId: request.id,
          hostelName,
          student,
          steps: result.steps,
          settings,
          summaryLines: [
            ['Category', request.category],
            ['From Date', request.from_date],
            ['To Date', request.to_date],
            ['Reason', request.reason],
          ],
        };
      }
    });

    if (postCommit) await dispatchStageNotifications(postCommit);
    res.json({ success: true, message: 'Parent decision recorded for reduction request.' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Parent reduction decision error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
