import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import multer from 'multer';
import { studentMessCharges } from '../services/studentMessCharges.js';
import { paginationOptions, paginationMeta } from '../utils/pagination.js';
import { storeComplaintPhotos, removeComplaintPhotos } from '../utils/complaintPhotos.js';
import { findTutorForRoll, getImsProfile } from '../services/imsStudentRecords.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import {
  attachWorkflowSteps,
  createWorkflowSteps,
  dispatchStageNotifications,
} from '../services/workflowEngine.js';
import {
  isDocumentRequiredForLeave,
  isLeavePendingStatus,
  LEAVE_TYPES,
  PENDING_LEAVE_STATUSES,
} from '../../shared/workflowSettings.js';
import {
  User, HostelRoom, RoomType, MessBill, DailyMessCharge, MenuSchedule, MessDailyExpense, ExpenseType,
  Leave, Complaint, ComplaintEvent, Transaction, Attendance, Token, Rebate,
  HostelFacilityRegister, HostelFacility, HostelFacilityType, Hostel, HostelLayout, RoomRequest,
  SpecialFoodItem, FoodOrder, FoodOrderItem, RoomAllotment, DailyConsumption, IncomeType, AdditionalIncome, StudentFee,
  DayReductionRequest, Enrollment, Suspension, ParentStudent, WorkflowApprovalStep
} from '../models/index.js';
import { Op } from 'sequelize';
import { assertRoomOccupancy } from '../services/roomAllotment.js';
import { residentKind } from '../../shared/roomAllocationRules.js';
import sequelize from '../config/database.js';
import { getActiveGuestStay } from '../services/mobileAccess.js';
import { dateOnly, errorWithStatus } from '../utils/reductionRules.js';
import { getTimeZoneDateString } from '../utils/dateUtils.js';
import moment from 'moment';

// Custom rounding function: <= 0.20 rounds down, > 0.20 rounds up
function customRounding(amount) {
  const num = parseFloat(amount);
  if (isNaN(num)) return 0;

  const integerPart = Math.floor(num);
  const fractionalPart = num - integerPart;

  if (fractionalPart <= 0.20) {
    return integerPart;
  } else {
    return Math.ceil(num);
  }
}

/* ---------- PROFILE MANAGEMENT ---------- */

export const getProfile = async (req, res) => {
  try {
    const student = await User.findByPk(req.user.userId, {
      attributes: { exclude: ['password'] },
      include: [
        {
          model: RoomAllotment,
          as: 'tbl_RoomAllotments', 
          where: { is_active: true },
          required: false,
          include: [
            {
              model: HostelRoom,
              as: 'HostelRoom',
              include: [{ 
                model: RoomType,
                as: 'RoomType'
              }]
            }
          ]
        },
        {
          model: Hostel,
          as: 'Hostel',
          attributes: ['id', 'name', 'address', 'contact_number', 'annual_fee_amount', 'show_fee_reminder']
        }
      ]
    });

    const profile = student?.toJSON();
    if (req.query?.include === 'ims' && profile && profile.resident_type !== 'staff') {
      try {
        const enrollment = await Enrollment.findOne({
          where: { student_id: req.user.userId, hostel_id: profile.hostel_id, college: 'nec',
            status: { [Op.in]: ['active', 'suspended'] } }, attributes: ['roll_number']
        });
        const ims = await getImsProfile(enrollment?.roll_number, 'student');
        if (ims) profile.ims = ims;
      } catch (error) {
        console.warn('IMS student profile unavailable:', error.name);
      }
    }
    res.json({ success: true, data: profile ?? null });
  } catch (error) {
    console.error('Profile fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getRoommates = async (req, res) => {
  try {
    const studentId = req.user.userId;

    const studentAllotment = await RoomAllotment.findOne({
      where: { 
        student_id: studentId, 
        is_active: true 
      },
      include: [
        {
          model: HostelRoom,
          as: 'HostelRoom'
        }
      ]
    });

    if (!studentAllotment || !studentAllotment.HostelRoom) {
      return res.json({ success: true, data: [] });
    }

    const roomId = studentAllotment.HostelRoom.id;

    const roomAllotments = await RoomAllotment.findAll({
      where: { 
        room_id: roomId, 
        is_active: true 
      },
      include: [
        {
          model: User,
          as: 'AllotmentStudent',
          attributes: ['userId', 'userName', 'userMail', 'profile_picture', 'roll_number']
        }
      ]
    });

    const roommates = roomAllotments
      .filter(allotment => allotment.AllotmentStudent.id !== studentId)
      .map(allotment => allotment.AllotmentStudent);

    res.json({ success: true, data: roommates });
  } catch (error) {
    console.error('Error fetching roommates:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const updateProfile = async (req, res) => {
  try {
    const { username, email } = req.body;
    const student = await User.findByPk(req.user.userId);
    
    if (!student) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    if (username && username !== student.userName) {
      const existingUser = await User.findOne({
        where: { userName: username, userId: { [Op.ne]: req.user.userId } }
      });
      if (existingUser) {
        return res.status(400).json({ success: false, message: 'Username already exists' });
      }
    }

    if (email && email !== student.userMail) {
      const existingUser = await User.findOne({
        where: { userMail: email, userId: { [Op.ne]: req.user.userId } }
      });
      if (existingUser) {
        return res.status(400).json({ success: false, message: 'Email already exists' });
      }
    }

    const updateData = {};
    if (username) updateData.userName = username;
    if (email && email !== student.userMail) {
      updateData.userMail = email;
      updateData.verified_email = null;
    }

    await student.update(updateData);

    const updatedStudent = await User.findByPk(req.user.userId, {
      attributes: { exclude: ['password'] }
    });

    res.json({ 
      success: true, 
      data: updatedStudent,
      message: 'Profile updated successfully' 
    });
  } catch (error) {
    console.error('Profile update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- MESS BILLS MANAGEMENT ---------- */

export const getMessBills = async (req, res) => {
  try {
    const student_id = req.user.userId;
    const { status, month, year } = req.query;

    let whereClause = { student_id };
    if (status && status !== 'all') whereClause.status = status;
    if (month) whereClause.month = parseInt(month);
    if (year) whereClause.year = parseInt(year);

    const paging = paginationOptions(req.query);
    if (paging) {
      const [result, totals] = await Promise.all([
        MessBill.findAndCountAll({ where: whereClause, limit: paging.limit, offset: paging.offset,
          order: [['year', 'DESC'], ['month', 'DESC'], ['id', 'DESC']],
          include: [{ model: User, as: 'MessBillStudent', attributes: ['userId', 'userName'] }] }),
        MessBill.findAll({ where: whereClause, raw: true, attributes: [
          [sequelize.fn('SUM', sequelize.col('amount')), 'totalAmount'],
          ...['paid', 'pending', 'overdue'].map(status => [sequelize.literal(`SUM(CASE WHEN status = '${status}' THEN amount ELSE 0 END)`), `${status}Amount`]),
        ] }),
      ]);
      return res.json({ success: true, data: result.rows, pagination: paginationMeta(paging, result.count),
        summary: Object.fromEntries(Object.entries(totals[0] || {}).map(([key, value]) => [key, Number(value || 0)])) });
    }

    const bills = await MessBill.findAll({
      where: whereClause,
      order: [['year', 'DESC'], ['month', 'DESC']],
      include: [
        {
          model: User,
          as: 'MessBillStudent',
          attributes: ['userId', 'userName'],
        },
      ],
    });

    res.json({ success: true, data: bills });
  } catch (error) {
    console.error('Mess bills fetch error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error: ' + error.message });
  }
};

export const getMessBillById = async (req, res) => {
  try {
    const { id } = req.params;
    const bill = await MessBill.findOne({
      where: { id, student_id: req.user.userId }
    });
    
    if (!bill) {
      return res.status(404).json({ success: false, message: 'Bill not found' });
    }
    res.json({ success: true, data: bill });
  } catch (error) {
    console.error('Mess bill fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMyMessCharges = async (req, res) => {
  try {
    const student_id = req.user.userId;
    const { month, year } = req.query;
    const currentMonth = month || new Date().getMonth() + 1;
    const currentYear = year || new Date().getFullYear();

    const charges = await DailyMessCharge.findAll({
      where: {
        student_id,
        date: {
          [Op.between]: [
            `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`,
            `${currentYear}-${String(currentMonth).padStart(2, '0')}-31`
          ]
        }
      },
      order: [['date', 'ASC']]
    });

    res.json({ success: true, data: charges });
  } catch (error) {
    console.error('Mess charges fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- LEAVE MANAGEMENT ---------- */

const leaveDocumentRoot = fileURLToPath(new URL('../private/leaves/', import.meta.url));
const leaveUploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 10 },
}).single('document');

export function uploadLeaveDocument(req, res, next) {
  leaveUploader(req, res, error =>
    error
      ? res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
          success: false,
          message: 'Upload one PDF, PNG, or JPEG document, at most 5 MB.',
        })
      : next()
  );
}

async function storeLeaveDocument(file) {
  if (!file) return null;
  const bytes = file.buffer;
  const kind = bytes.subarray(0, 5).toString() === '%PDF-'
    ? ['pdf', 'application/pdf']
    : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? ['png', 'image/png']
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        ? ['jpg', 'image/jpeg']
        : null;
  if (!kind || bytes.length > 5 * 1024 * 1024) {
    throw Object.assign(new Error('Supporting document must be a PDF, PNG, or JPEG up to 5 MB.'), { status: 400 });
  }
  await fs.mkdir(leaveDocumentRoot, { recursive: true });
  const key = `${crypto.randomUUID()}.${kind[0]}`;
  await fs.writeFile(path.join(leaveDocumentRoot, key), bytes, { flag: 'wx' });
  return {
    key,
    name: path.basename(file.originalname).replace(/[\r\n]/g, '').slice(0, 180),
    mime: kind[1],
    size: bytes.length,
  };
}

const leavePublicRow = row => {
  const plain = typeof row?.toJSON === 'function' ? row.toJSON() : { ...row };
  if (plain.document) {
    plain.document = { name: plain.document.name, mime: plain.document.mime, size: plain.document.size };
  }
  return plain;
};

function leaveFields(body) {
  const { leave_type } = body;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const from_date = dateOnly(body.from_date);
  const to_date = dateOnly(body.to_date);
  if (!LEAVE_TYPES.includes(leave_type)) throw errorWithStatus('Select a valid leave type.');
  if (!reason) throw errorWithStatus('Enter a reason for leave.');
  if (from_date > to_date) throw errorWithStatus('From date cannot be after to date');
  return { leave_type, from_date, to_date, reason };
}

const leaveDate = value => value instanceof Date ? value.toISOString().slice(0, 10) : dateOnly(value);

async function validateLeavePolicy(values, student, cfg, hasDocument, transaction) {
  if (cfg.block_if_suspended && await Suspension.count({
    where: { student_id: student.userId, status: 'active' }, transaction,
  })) {
    throw errorWithStatus('Active hostel suspension blocks leave requests.', 403);
  }
  const backdateDays = (Date.parse(getTimeZoneDateString('Asia/Kolkata')) - Date.parse(values.from_date)) / 86400000;
  if (backdateDays > cfg.max_backdate_days) {
    throw errorWithStatus(`Leave start date cannot be more than ${cfg.max_backdate_days} days in the past.`);
  }
  const durationDays = (Date.parse(values.to_date) - Date.parse(values.from_date)) / 86400000 + 1;
  if (isDocumentRequiredForLeave(cfg, values.leave_type, durationDays) && !hasDocument) {
    throw errorWithStatus('A supporting document is required for this leave request.');
  }
  return durationDays;
}

async function startLeaveReview({ leave, student, hostelId, hostelName, settings, values, durationDays, transaction }) {
  const { steps, initialLeaveStatus } = await createWorkflowSteps({
    entityType: 'leave',
    entityId: leave.id,
    hostelId,
    student,
    settings,
    context: { leaveType: values.leave_type, durationDays },
    transaction,
  });
  await leave.update({ status: initialLeaveStatus }, { transaction });
  return {
    entityType: 'leave',
    entityId: leave.id,
    hostelName,
    student,
    steps,
    settings,
    summaryLines: [
      ['Leave Type', values.leave_type],
      ['From Date', values.from_date],
      ['To Date', values.to_date],
      ['Duration', `${durationDays} day(s)`],
      ['Reason', values.reason],
    ],
  };
}

const leaveStudentAttributes = ['userId', 'userName', 'roll_number', 'hostel_id', 'resident_type'];

export const applyLeave = async (req, res) => {
  let storedDocument = null;
  let committed = false;
  try {
    const values = leaveFields(req.body);
    const student = await User.findByPk(req.user.userId, { attributes: leaveStudentAttributes });
    if (!student?.hostel_id) throw errorWithStatus('You must be enrolled in a hostel to request leave.');
    const hostelId = student.hostel_id;
    const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(hostelId);
    const durationDays = await validateLeavePolicy(values, student, settings.leave, Boolean(req.file));
    if (req.file) storedDocument = await storeLeaveDocument(req.file);

    const notification = await sequelize.transaction(async transaction => {
      const leave = await Leave.create({
        student_id: student.userId,
        hostel_id: hostelId,
        ...values,
        document: storedDocument,
        status: 'pending_warden',
      }, { transaction });
      return startLeaveReview({ leave, student, hostelId, hostelName, settings, values, durationDays, transaction });
    });
    committed = true;
    await dispatchStageNotifications(notification);

    const createdLeave = await Leave.findByPk(notification.entityId, {
      include: [
        { model: User, as: 'Student', attributes: ['userId', 'userName', 'userMail'] },
        { model: Hostel, as: 'Hostel', attributes: ['id', 'name'] },
      ],
    });
    const enriched = leavePublicRow(await attachWorkflowSteps(createdLeave, 'leave'));
    res.status(201).json({ success: true, data: enriched, message: 'Leave application submitted successfully' });
  } catch (error) {
    if (!committed && storedDocument?.key) await fs.unlink(path.join(leaveDocumentRoot, storedDocument.key)).catch(() => {});
    console.error('Leave application error:', error);
    res.status(error.status || 500).json({ success: false, message: error.message || 'Server error' });
  }
};

export const getLeaveDocument = async (req, res) => {
  try {
    const leave = await Leave.findByPk(req.params.id, {
      include: [{ model: User, as: 'Student', attributes: ['userId', 'roll_number', 'hostel_id'] }],
    });
    if (!leave || !leave.document?.key) {
      return res.status(404).json({ message: 'Supporting document not found.' });
    }
    const role = req.user.role;
    let allowed = false;
    if (role === 'admin') allowed = true;
    else if (role === 'student') allowed = Number(leave.student_id) === Number(req.user.userId);
    else if (role === 'warden') {
      const hostelId = leave.hostel_id || leave.Student?.hostel_id;
      allowed = Number(hostelId) === Number(req.user.hostel_id);
    } else if (role === 'parent') {
      allowed = Boolean(await ParentStudent.findOne({ where: { parent_id: req.user.userId, student_id: leave.student_id } }));
    } else if (role === 'tutor' && leave.Student?.roll_number) {
      const tutor = await findTutorForRoll(leave.Student.roll_number, false).catch(() => null);
      allowed = Boolean(tutor?.email && tutor.email.trim().toLowerCase() === String(req.user.userMail || '').trim().toLowerCase());
    }
    if (!allowed) return res.status(404).json({ message: 'Supporting document not found.' });
    const key = leave.document.key;
    if (path.basename(key) !== key) return res.status(400).json({ message: 'Invalid document.' });
    res.setHeader('Content-Type', leave.document.mime);
    res.setHeader('Content-Disposition', `inline; filename="leave-${leave.id}${path.extname(key)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(await fs.readFile(path.join(leaveDocumentRoot, key)));
  } catch (error) {
    res.status(error.code === 'ENOENT' ? 404 : 500).json({ message: 'Unable to open document.' });
  }
};

export const getMyLeaves = async (req, res) => {
  try {
    const { status, from_date, to_date } = req.query;
    let whereClause = { student_id: req.user.userId };
    if (status && status !== 'all') {
      whereClause.status = status === 'pending' ? { [Op.in]: PENDING_LEAVE_STATUSES } : status;
    }
    if (from_date && to_date) whereClause.createdAt = { [Op.between]: [from_date, to_date] };

    const leaves = await Leave.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'ApprovedBy', attributes: ['userId', 'userName'], required: false },
        { model: Hostel, as: 'Hostel', attributes: ['id', 'name'], required: false },
      ],
      order: [['createdAt', 'DESC']],
    });

    const withSteps = (await attachWorkflowSteps(leaves, 'leave')).map(leavePublicRow);
    res.json({ success: true, data: withSteps });
  } catch (error) {
    console.error('Leaves fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getLeaveById = async (req, res) => {
  try {
    const { id } = req.params;
    const leave = await Leave.findOne({
      where: { id, student_id: req.user.userId },
      include: [
        { model: User, as: 'ApprovedBy', attributes: ['userId', 'userName'], required: false },
        { model: Hostel, as: 'Hostel', attributes: ['id', 'name'], required: false },
      ],
    });
    if (!leave) return res.status(404).json({ success: false, message: 'Leave request not found' });
    const withSteps = leavePublicRow(await attachWorkflowSteps(leave, 'leave'));
    res.json({ success: true, data: withSteps });
  } catch (error) {
    console.error('Leave fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateLeave = async (req, res) => {
  let storedDocument = null;
  let committed = false;
  try {
    const { id } = req.params;
    const result = await sequelize.transaction(async transaction => {
      const leave = await Leave.findOne({
        where: { id, student_id: req.user.userId }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!leave) throw errorWithStatus('Leave request not found', 404);
      if (!isLeavePendingStatus(leave.status)) throw errorWithStatus('Cannot update processed leave', 409);

      const previous = {
        leave_type: leave.leave_type,
        from_date: leaveDate(leave.from_date),
        to_date: leaveDate(leave.to_date),
        reason: leave.reason,
      };
      const values = leaveFields({ ...previous, ...req.body });
      if (!req.file && Object.keys(values).every(key => values[key] === previous[key])) return null;

      const student = await User.findByPk(req.user.userId, { attributes: leaveStudentAttributes, transaction });
      if (!student?.hostel_id) throw errorWithStatus('You must be enrolled in a hostel to request leave.');
      const hostelId = leave.hostel_id || student.hostel_id;
      if (Number(hostelId) !== Number(student.hostel_id)) {
        throw errorWithStatus('Submit a new leave request for your current hostel.', 409);
      }
      const { configuration: settings, hostel_name: hostelName } = await getHostelWorkflowSettings(hostelId, { transaction });
      const durationDays = await validateLeavePolicy(values, student, settings.leave, Boolean(req.file || leave.document?.key), transaction);
      const previousDocument = leave.document;
      if (req.file) storedDocument = await storeLeaveDocument(req.file);

      await WorkflowApprovalStep.destroy({ where: { entity_type: 'leave', entity_id: leave.id }, transaction });
      await leave.update({
        ...values, hostel_id: hostelId, document: storedDocument || previousDocument,
        approved_by: null, approved_date: null, remarks: null,
      }, { transaction });
      const notification = await startLeaveReview({ leave, student, hostelId, hostelName, settings, values, durationDays, transaction });
      return { notification, replacedDocument: storedDocument ? previousDocument : null };
    });
    committed = true;
    const previousKey = result?.replacedDocument?.key;
    if (previousKey && path.basename(previousKey) === previousKey) await fs.unlink(path.join(leaveDocumentRoot, previousKey)).catch(() => {});
    if (result) await dispatchStageNotifications(result.notification);
    const updatedLeave = await Leave.findByPk(id, {
      include: [{ model: User, as: 'ApprovedBy', attributes: ['userId', 'userName'], required: false }],
    });

    res.json({ success: true, data: leavePublicRow(await attachWorkflowSteps(updatedLeave, 'leave')),
      message: result ? 'Leave request updated and sent for fresh review.' : 'Leave request is up to date.' });
  } catch (error) {
    if (!committed && storedDocument?.key) await fs.unlink(path.join(leaveDocumentRoot, storedDocument.key)).catch(() => {});
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Leave update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteLeave = async (req, res) => {
  try {
    const { id } = req.params;
    await sequelize.transaction(async transaction => {
      const leave = await Leave.findOne({
        where: { id, student_id: req.user.userId }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!leave) throw errorWithStatus('Leave request not found', 404);
      if (!isLeavePendingStatus(leave.status)) throw errorWithStatus('Cannot cancel processed leave', 409);
      await leave.update({ status: 'cancelled' }, { transaction });
    });
    res.json({ success: true, message: 'Leave request cancelled successfully' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('Leave cancellation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- COMPLAINT MANAGEMENT ---------- */

export const createComplaint = async (req, res) => {
  let storedPhotos = [];
  try {
    const subject = String(req.body?.subject || '').trim();
    const description = String(req.body?.description || '').trim();
    const category = String(req.body?.category || '').trim();
    const priority = String(req.body?.priority || 'medium').trim() || 'medium';
    if (!subject || !description || !category) {
      return res.status(400).json({ success: false, message: 'Required fields missing' });
    }

    storedPhotos = await storeComplaintPhotos(req.files);

    const values = {
      student_id: req.user.userId,
      subject,
      description,
      category,
      priority,
      status: 'submitted',
      photos: storedPhotos.length ? storedPhotos : null
    };
    const complaint = req.user.role === 'guest' ? await sequelize.transaction(async transaction => {
      if (!await getActiveGuestStay(req.user.userId, req.user.hostel_id, transaction)) {
        throw errorWithStatus('Your guest stay is no longer active.', 401);
      }
      return Complaint.create(values, { transaction });
    }) : await Complaint.create(values);

    const createdComplaint = await Complaint.findByPk(complaint.id, {
      include: [{ model: User, as: 'Student', attributes: ['userId', 'userName', 'userMail'] }]
    });

    res.status(201).json({ success: true, data: createdComplaint, message: 'Complaint submitted successfully' });
  } catch (error) {
    await removeComplaintPhotos(storedPhotos);
    console.error('Complaint creation error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error' });
  }
};

export const getMyComplaints = async (req, res) => {
  try {
    const { status, category, priority, from_date, to_date } = req.query;
    let whereClause = { student_id: req.user.userId };
    if (status && status !== 'all') whereClause.status = status;
    if (category && category !== 'all') whereClause.category = category;
    if (priority && priority !== 'all') whereClause.priority = priority;
    if (from_date && to_date) whereClause.createdAt = { [Op.between]: [from_date, to_date] };

    const complaints = await Complaint.findAll({
      where: whereClause,
      include: [{ model: User, as: 'AssignedTo', attributes: ['userId', 'userName'], required: false }],
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: complaints });
  } catch (error) {
    console.error('Complaints fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getComplaintById = async (req, res) => {
  try {
    const { id } = req.params;
    const complaint = await Complaint.findOne({
      where: { id, student_id: req.user.userId },
      include: [{ model: User, as: 'AssignedTo', attributes: ['userId', 'userName'], required: false }]
    });
    if (!complaint) return res.status(404).json({ success: false, message: 'Complaint not found' });
    const events = await ComplaintEvent.findAll({where:{complaint_id:id},attributes:['status','note','created_at'],order:[['id','ASC']]});
    res.json({ success: true, data: {...complaint.toJSON(),events} });
  } catch (error) {
    console.error('Complaint fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const reopenComplaint = async (req,res,next) => {
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (!note || note.length > 1000) return res.status(400).json({message:'Explain what still needs fixing in up to 1000 characters.'});
  try {
    const result = await sequelize.transaction(async transaction => {
      const actor = req.user.userId;
      if (req.user.role === 'guest' && !await getActiveGuestStay(actor,req.user.hostel_id,transaction)) return 403;
      const row = await Complaint.findOne({where:{id:req.params.id,student_id:actor},transaction,lock:transaction.LOCK.UPDATE});
      if (!row) return 404;
      if (row.status !== 'resolved') return 409;
      // Preserve the resolution of complaints created before event tracking.
      if (!await ComplaintEvent.count({where:{complaint_id:row.id},transaction})) {
        await ComplaintEvent.create({complaint_id:row.id,status:'resolved',note:row.resolution,
          actor_id:null,created_at:row.resolved_date||row.updatedAt},{transaction});
      }
      await row.update({status:'submitted',resolution:null,resolved_date:null},{transaction});
      await ComplaintEvent.create({complaint_id:row.id,actor_id:actor,status:'submitted',note},{transaction});
      return 200;
    });
    return res.status(result).json(result===200 ? {success:true} : {message:'This complaint cannot be reopened.'});
  } catch(error) { return next(error); }
};

export const updateComplaint = async (req, res) => {
  try {
    const { id } = req.params;
    const { subject, description, category, priority } = req.body;
    const complaint = await Complaint.findOne({ where: { id, student_id: req.user.userId } });
    if (!complaint) return res.status(404).json({ success: false, message: 'Complaint not found' });
    if (complaint.status !== 'submitted') return res.status(400).json({ success: false, message: 'Processing complaint cannot be updated' });

    await complaint.update({ subject, description, category, priority });
    const updatedComplaint = await Complaint.findByPk(id, {
      include: [{ model: User, as: 'AssignedTo', attributes: ['userId', 'userName'], required: false }]
    });

    res.json({ success: true, data: updatedComplaint, message: 'Complaint updated' });
  } catch (error) {
    console.error('Complaint update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteComplaint = async (req, res) => {
  try {
    const { id } = req.params;
    const complaint = await Complaint.findOne({ where: { id, student_id: req.user.userId } });
    if (!complaint) return res.status(404).json({ success: false, message: 'Complaint not found' });
    if (complaint.status !== 'submitted') return res.status(400).json({ success: false, message: 'Processing complaint cannot be deleted' });

    await complaint.destroy();
    res.json({ success: true, message: 'Complaint deleted' });
  } catch (error) {
    console.error('Complaint deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- TRANSACTION HISTORY ---------- */

export const getTransactions = async (req, res) => {
  try {
    const { transaction_type, status, from_date, to_date } = req.query;
    let whereClause = { student_id: req.user.userId };
    if (transaction_type && transaction_type !== 'all') whereClause.transaction_type = transaction_type;
    if (status && status !== 'all') whereClause.status = status;
    if (from_date && to_date) whereClause.createdAt = { [Op.between]: [from_date, to_date] };

    const paging = paginationOptions(req.query);
    if (paging) {
      const [result, totals] = await Promise.all([
        Transaction.findAndCountAll({ where: whereClause, limit: paging.limit, offset: paging.offset,
          include: [{ model: User, as: 'ProcessedBy', attributes: ['userId', 'userName'], required: false }],
          order: [['createdAt', 'DESC'], ['id', 'DESC']] }),
        Transaction.findAll({ where: whereClause, raw: true, attributes: [
          [sequelize.fn('SUM', sequelize.col('amount')), 'totalAmount'],
          ...['completed', 'pending'].map(status => [sequelize.literal(`SUM(CASE WHEN status = '${status}' THEN 1 ELSE 0 END)`), status]),
        ] }),
      ]);
      return res.json({ success: true, data: result.rows, pagination: paginationMeta(paging, result.count),
        summary: { totalTransactions: Number(result.count), ...Object.fromEntries(Object.entries(totals[0] || {}).map(([key, value]) => [key, Number(value || 0)])) } });
    }

    const transactions = await Transaction.findAll({
      where: whereClause,
      include: [{ model: User, as: 'ProcessedBy', attributes: ['userId', 'userName'], required: false }],
      order: [['createdAt', 'DESC']]
    });
    res.json({ success: true, data: transactions });
  } catch (error) {
    console.error('Transactions fetch error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error: ' + error.message });
  }
};

export const getTransactionById = async (req, res) => {
  try {
    const { id } = req.params;
    const transaction = await Transaction.findOne({
      where: { id, student_id: req.user.userId },
      include: [{ model: User, as: 'ProcessedBy', attributes: ['userId', 'userName'], required: false }]
    });
    if (!transaction) return res.status(404).json({ success: false, message: 'Transaction not found' });
    res.json({ success: true, data: transaction });
  } catch (error) {
    console.error('Transaction fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- ATTENDANCE ---------- */

export const getMyAttendance = async (req, res) => {
  try {
    const { from_date, to_date, status } = req.query;
    let whereClause = { student_id: req.user.userId };
    if (status && status !== 'all') whereClause.status = status;
    if (from_date && to_date) whereClause.date = { [Op.between]: [from_date, to_date] };

    const attendance = await Attendance.findAll({
      where: whereClause,
      include: [{ model: User, as: 'MarkedBy', attributes: ['userId', 'userName'] }],
      order: [['date', 'DESC']]
    });
    res.json({ success: true, data: attendance });
  } catch (error) {
    console.error('Attendance fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- FACILITY USAGE ---------- */

export const getFacilities = async (req, res) => {
  try {
    let whereClause = { 
      hostel_id: req.user.hostel_id,
      status: 'active'
    };
    const facilities = await HostelFacility.findAll({
      where: whereClause,
      include: [{ model: HostelFacilityType, as: 'HostelFacilityType', attributes: ['id', 'name'] }],
      order: [['name', 'ASC']]
    });
    res.json({ success: true, data: facilities });
  } catch (error) {
    console.error('Facilities fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const useFacility = async (req, res) => {
  try {
    const { facility_id, duration_minutes, remarks } = req.body;
    if (!facility_id || !duration_minutes) return res.status(400).json({ success: false, message: 'Required fields missing' });

    const facility = await HostelFacility.findOne({
      where: { id: facility_id, hostel_id: req.user.hostel_id, status: 'active' }
    });
    if (!facility) return res.status(400).json({ success: false, message: 'Facility not available' });

    const cost = (facility.cost_per_use * (duration_minutes / 60)) || facility.cost_per_use || 0;
    const facilityUsage = await HostelFacilityRegister.create({
      facility_id,
      student_id: req.user.userId,
      duration_minutes,
      cost: cost.toFixed(2),
      remarks
    });

    const usageWithDetails = await HostelFacilityRegister.findByPk(facilityUsage.id, {
      include: [{ 
        model: HostelFacility, 
        as: 'facility', 
        attributes: ['id', 'name'],
        include: [{ model: HostelFacilityType, as: 'HostelFacilityType', attributes: ['id', 'name'] }]
      }]
    });

    res.status(201).json({ success: true, data: usageWithDetails, message: 'Facility usage recorded' });
  } catch (error) {
    console.error('Facility usage error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getMyFacilityUsage = async (req, res) => {
  try {
    let whereClause = { student_id: req.user.userId };
    const { facility_id, from_date, to_date } = req.query;
    if (facility_id && facility_id !== 'all') whereClause.facility_id = facility_id;
    if (from_date && to_date) whereClause.usage_date = { [Op.between]: [from_date, to_date] };

    const usage = await HostelFacilityRegister.findAll({
      where: whereClause,
      include: [{
        model: HostelFacility,
        as: 'facility',
        attributes: ['id', 'name'],
        include: [{ model: HostelFacilityType, as: 'HostelFacilityType', attributes: ['id', 'name'] }]
      }],
      order: [['usage_date', 'DESC']]
    });
    res.json({ success: true, data: usage });
  } catch (error) {
    console.error('Facility usage fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getFacilityUsageById = async (req, res) => {
  try {
    const { id } = req.params;
    const usage = await HostelFacilityRegister.findOne({
      where: { id, student_id: req.user.userId },
      include: [{
        model: HostelFacility,
        as: 'facility',
        attributes: ['id', 'name'],
        include: [{ model: HostelFacilityType, as: 'HostelFacilityType', attributes: ['id', 'name'] }]
      }]
    });
    if (!usage) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success: true, data: usage });
  } catch (error) {
    console.error('Facility usage fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateFacilityUsage = async (req, res) => {
  try {
    const { id } = req.params;
    const { duration_minutes, remarks } = req.body;
    const usage = await HostelFacilityRegister.findOne({ where: { id, student_id: req.user.userId } });
    if (!usage) return res.status(404).json({ success: false, message: 'Record not found' });

    const hoursDiff = (new Date() - new Date(usage.usage_date)) / (1000 * 60 * 60);
    if (hoursDiff > 24) return res.status(400).json({ success: false, message: 'Cannot update after 24 hours' });

    const updateData = { remarks };
    if (duration_minutes) {
      const facility = await HostelFacility.findByPk(usage.facility_id);
      const newCost = (facility.cost_per_use * (duration_minutes / 60)) || facility.cost_per_use || 0;
      updateData.duration_minutes = duration_minutes;
      updateData.cost = newCost.toFixed(2);
    }

    await usage.update(updateData);
    const updatedUsage = await HostelFacilityRegister.findByPk(id, {
      include: [{
        model: HostelFacility,
        as: 'facility',
        attributes: ['id', 'name'],
        include: [{ model: HostelFacilityType, as: 'HostelFacilityType', attributes: ['id', 'name'] }]
      }]
    });
    res.json({ success: true, data: updatedUsage, message: 'Updated successfully' });
  } catch (error) {
    console.error('Facility usage update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteFacilityUsage = async (req, res) => {
  try {
    const { id } = req.params;
    const usage = await HostelFacilityRegister.findOne({ where: { id, student_id: req.user.userId } });
    if (!usage) return res.status(404).json({ success: false, message: 'Record not found' });

    const hoursDiff = (new Date() - new Date(usage.usage_date)) / (1000 * 60 * 60);
    if (hoursDiff > 24) return res.status(400).json({ success: false, message: 'Cannot delete after 24 hours' });

    await usage.destroy();
    res.json({ success: true, message: 'Deleted successfully' });
  } catch (error) {
    console.error('Facility usage deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- MEAL TOKENS ---------- */

export const getMyTokens = async (req, res) => {
  try {
    const { meal_type, status, from_date, to_date } = req.query;
    let whereClause = { student_id: req.user.userId };
    if (meal_type && meal_type !== 'all') whereClause.meal_type = meal_type;
    if (status && status !== 'all') whereClause.status = status;
    if (from_date && to_date) whereClause.token_date = { [Op.between]: [from_date, to_date] };

    const tokens = await Token.findAll({ where: whereClause, order: [['token_date', 'DESC']] });
    res.json({ success: true, data: tokens });
  } catch (error) {
    console.error('Tokens fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getTokenById = async (req, res) => {
  try {
    const { id } = req.params;
    const token = await Token.findOne({ where: { id, student_id: req.user.userId } });
    if (!token) return res.status(404).json({ success: false, message: 'Token not found' });
    res.json({ success: true, data: token });
  } catch (error) {
    console.error('Token fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- DASHBOARD & CHARTS ---------- */

export const getDashboardStats = async (req, res) => {
  try {
    const student_id = req.user.userId;
    const stats = {
      totalLeaves: await Leave.count({ where: { student_id } }),
      pendingLeaves: await Leave.count({ where: { student_id, status: { [Op.in]: PENDING_LEAVE_STATUSES } } }),
      totalComplaints: await Complaint.count({ where: { student_id } }),
      pendingComplaints: await Complaint.count({ where: { student_id, status: ['submitted', 'in_progress'] } }),
      totalTransactions: await Transaction.count({ where: { student_id } }),
      facilityUsageCount: await HostelFacilityRegister.count({ where: { student_id } }),
      pendingBills: await MessBill.count({ where: { student_id, status: 'pending' } }),
      recentLeaves: await Leave.findAll({ where: { student_id }, order: [['createdAt', 'DESC']], limit: 5 }),
      recentComplaints: await Complaint.findAll({ where: { student_id }, order: [['createdAt', 'DESC']], limit: 5 })
    };
    res.json({ success: true, data: stats });
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getAvailableSpecialFoodItems = async (req, res) => {
  try {
    const { category, meal_type } = req.query;
    let whereClause = { is_available: true, [Op.or]: [{ expiry_time: null }, { expiry_time: { [Op.gt]: new Date() } }] };
    if (category) whereClause.category = category;
    if (meal_type) whereClause.meal_type = meal_type;
    const items = await SpecialFoodItem.findAll({ where: whereClause, order: [['name', 'ASC']] });
    res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error fetching special food items:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getSpecialFoodItemCategories = async (req, res) => {
  try {
    const categories = await SpecialFoodItem.findAll({
      attributes: [[sequelize.fn('DISTINCT', sequelize.col('category')), 'category']],
      where: { is_available: true, category: { [Op.in]: ['Veg', 'Non-Veg'] } },
      order: [['category', 'ASC']]
    });
    res.json({ success: true, data: categories.map(c => c.category) });
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMyDailyMessCharges = async (req, res) => {
  try { res.json({ success: true, data: await studentMessCharges(req.user, req.query.month, req.query.year) }); }
  catch (error) { res.status(error.status || 500).json({ message: error.message }); }
};

export const getMonthlyMessExpensesChartData = async (req, res) => {
  try {
    const student_id = req.user.userId;
    const twelveMonthsAgo = moment().subtract(11, 'months').startOf('month');
    const monthlyExpenses = await MessBill.findAll({
      attributes: ['year', 'month', [sequelize.fn('SUM', sequelize.col('amount')), 'total_amount']],
      where: {
        student_id,
        [Op.or]: [
          { year: { [Op.gt]: twelveMonthsAgo.year() } },
          { year: twelveMonthsAgo.year(), month: { [Op.gte]: twelveMonthsAgo.month() + 1 } }
        ]
      },
      group: ['year', 'month'],
      order: [['year', 'ASC'], ['month', 'ASC']],
      raw: true
    });
    res.json({ success: true, data: monthlyExpenses });
  } catch (error) {
    console.error('Chart data error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMonthlyAttendanceChartData = async (req, res) => {
  try {
    const student_id = req.user.userId;
    const twelveMonthsAgo = moment().subtract(11, 'months').startOf('month');
    const monthlyAttendance = await Attendance.findAll({
      attributes: [
        [sequelize.fn('YEAR', sequelize.col('date')), 'year'],
        [sequelize.fn('MONTH', sequelize.col('date')), 'month'],
        [sequelize.fn('SUM', sequelize.literal("CASE WHEN status = 'P' THEN 1 ELSE 0 END")), 'present_days'],
        [sequelize.fn('SUM', sequelize.literal("CASE WHEN status = 'A' THEN 1 ELSE 0 END")), 'absent_days'],
        [sequelize.fn('SUM', sequelize.literal("CASE WHEN status = 'OD' THEN 1 ELSE 0 END")), 'on_duty_days']
      ],
      where: { student_id, date: { [Op.gte]: twelveMonthsAgo.format('YYYY-MM-DD') } },
      group: [sequelize.fn('YEAR', sequelize.col('date')), sequelize.fn('MONTH', sequelize.col('date'))],
      order: [[sequelize.fn('YEAR', sequelize.col('date')), 'ASC'], [sequelize.fn('MONTH', sequelize.col('date')), 'ASC']],
      raw: true
    });
    res.json({ success: true, data: monthlyAttendance });
  } catch (error) {
    console.error('Attendance chart data error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ---------- LAYOUT & BOOKING ---------- */

const ensureStudentHostel = (req) => {
  const hostelId = req.user?.hostel_id;
  if (!hostelId) throw new Error("Student is not linked to a hostel.");
  return hostelId;
};

export const getStudentHostelLayout = async (req, res) => {
  try {
    const hostel_id = ensureStudentHostel(req);
    const layout = await HostelLayout.findOne({ where: { hostel_id } });
    res.json({ success: true, data: layout });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const getStudentRooms = async (req, res) => {
  try {
    const hostel_id = ensureStudentHostel(req);
    // Unavailable rooms are hidden from everyone; staff rooms are only shown to staff residents.
    const rooms = await HostelRoom.findAll({
      where: {
        hostel_id,
        is_active: true,
        availability: 'available',
        ...(residentKind(req.user) === 'staff' ? {} : { room_category: 'student' }),
      },
      include: [{ model: RoomType, as: 'RoomType' }],
      order: [["room_number", "ASC"]]
    });
    res.json({ success: true, data: rooms });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const getStudentRoomTypes = async (req, res) => {
  try {
    const hostel_id = ensureStudentHostel(req);
    const types = await RoomType.findAll({ where: { hostel_id, is_active: true }, order: [["name", "ASC"]] });
    res.json({ success: true, data: types });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const getStudentRoomOccupants = async (req, res) => {
  try {
    const hostel_id = ensureStudentHostel(req);
    const { id } = req.params;
    const allotments = await RoomAllotment.findAll({
      where: { room_id: id, is_active: true },
      include: [
        { model: HostelRoom, where: { hostel_id }, attributes: [], required: true },
        { model: User, as: "AllotmentStudent", where: { hostel_id }, required: true,
          attributes: ["userId", "userName", "userMail", "roll_number", "profile_picture"] }
      ]
    });
    const occupants = allotments.map((row) => ({
      user_id: row.student_id,
      username: row.AllotmentStudent.userName,
      email: row.AllotmentStudent.userMail,
      roll_number: row.AllotmentStudent.roll_number,
      profile_picture: row.AllotmentStudent.profile_picture
    }));
    res.json({ success: true, data: occupants });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const getMyRoomRequests = async (req, res) => {
  try {
    const requests = await RoomRequest.findAll({ where: { student_id: req.user.userId }, order: [["createdAt", "DESC"]] });
    res.json({ success: true, data: requests });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const requestRoomBooking = async (req, res) => {
  try {
    const hostel_id = ensureStudentHostel(req);
    const { room_id } = req.body;
    const student_id = req.user.userId;

    const existingAllotment = await RoomAllotment.findOne({ where: { student_id, is_active: true } });
    if (existingAllotment) return res.status(400).json({ success: false, message: "Active allotment exists" });

    const room = await HostelRoom.findOne({ where: { id: room_id, hostel_id, is_active: true } });
    if (!room) return res.status(404).json({ success: false, message: "Room unavailable" });
    try {
      await assertRoomOccupancy({ room, residents: [req.user], models: { RoomAllotment, User } });
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message });
    }

    const pendingRequest = await RoomRequest.findOne({ where: { student_id, status: 'pending' } });
    if (pendingRequest) return res.status(400).json({ success: false, message: "Pending request exists" });

    const request = await RoomRequest.create({ hostel_id, student_id, room_id, status: "pending", requested_at: new Date() });
    res.status(201).json({ success: true, data: request, message: "Request submitted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const cancelRoomRequest = async (req, res) => {
  try {
    const { id } = req.params;
    const request = await RoomRequest.findOne({ where: { id, student_id: req.user.userId } });
    if (!request || request.status !== "pending") throw new Error("Invalid cancellation");
    await request.update({ status: "cancelled" });
    res.json({ success: true, message: "Cancelled" });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/* ---------- DAY REDUCTION & REBATE ---------- */

export { submitReduction as applyDayReduction } from './reductionController.js';

export { listReductions as getMyDayReductionRequests } from './reductionController.js';

export const applyRebate = async (req, res) => res.status(410).json({ message: 'Use Mess Reductions to submit a category, dates, and supporting document.' });

export const getMyRebates = async (req, res) => {
  try {
    const rebates = await Rebate.findAll({ where: { student_id: req.user.userId }, order: [['createdAt', 'DESC']] });
    res.json({ success: true, data: rebates });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

