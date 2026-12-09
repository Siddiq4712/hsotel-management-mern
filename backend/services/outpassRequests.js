import crypto from 'node:crypto';
import { Op } from 'sequelize';
import { Outpass, Suspension } from '../models/index.js';
import { createWorkflowSteps } from './workflowEngine.js';

export const outpassClearanceAuditFields = ['late_return_cleared_by', 'late_return_clearance_reason'];

const gateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false,
});
const gateDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const gateDateTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short',
});

export class OutpassPolicyError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function withinGateHours(date, policy) {
  const time = gateTime.format(date);
  return !policy.curfew_enabled || (time >= policy.allowed_exit_from && time <= policy.allowed_exit_to);
}

export function leaveOutpassRequest(leave, policy) {
  const exitTime = policy.curfew_enabled ? policy.allowed_exit_from : '00:00';
  const returnTime = policy.curfew_enabled ? policy.curfew_return_by : '23:59';
  return {
    purpose: `${leave.leave_type || 'Leave'} leave`,
    destination: 'Leave pass',
    from_date: `${gateDate.format(new Date(leave.from_date))}T${exitTime}:00+05:30`,
    to_date: `${gateDate.format(new Date(leave.to_date))}T${returnTime}:00+05:30`,
  };
}

async function validateOutpassRequest(values, student, policy, transaction) {
  const { purpose, destination, from_date, to_date } = values;
  if (!student?.hostel_id) throw new OutpassPolicyError('You must be enrolled in a hostel to request an outpass');
  if (!purpose || !destination || !from_date || !to_date) throw new OutpassPolicyError('All fields are required');
  const fromDate = new Date(from_date);
  const toDate = new Date(to_date);
  if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime()) || fromDate >= toDate) {
    throw new OutpassPolicyError('Return date/time must be after exit date/time');
  }
  const now = new Date();
  if (toDate <= now) throw new OutpassPolicyError('Return date/time must be in the future.');

  const student_id = student.userId;
  const existing = await Outpass.findOne({
    where: { student_id, status: { [Op.in]: ['pending', 'approved', 'outside'] } }, transaction,
  });
  if (existing) throw new OutpassPolicyError('You already have a pending, approved, or active outpass request');

  if (policy.block_if_suspended && await Suspension.count({ where: { student_id, status: 'active' }, transaction })) {
    throw new OutpassPolicyError('Active hostel suspension blocks new gate pass requests.', 403);
  }
  if (policy.block_if_pending_late_return) {
    const latestClosed = await Outpass.findOne({
      where: { student_id, hostel_id: student.hostel_id, status: { [Op.in]: ['completed', 'late_return'] } },
      order: [['id', 'DESC']], transaction,
    });
    if (latestClosed?.status === 'late_return' && !latestClosed.late_return_cleared_at) {
      throw new OutpassPolicyError('Previous late gate-pass return requires warden clearance before submitting another request.', 403);
    }
  }
  if (policy.max_monthly_passes > 0) {
    const monthStart = new Date(`${gateDate.format(now).slice(0, 7)}-01T00:00:00+05:30`);
    const count = await Outpass.count({
      where: { student_id, status: { [Op.notIn]: ['cancelled', 'rejected'] }, createdAt: { [Op.gte]: monthStart } },
      transaction,
    });
    if (count >= policy.max_monthly_passes) {
      throw new OutpassPolicyError(`Monthly gate pass limit (${policy.max_monthly_passes}) reached for this hostel.`);
    }
  }
  if (policy.min_advance_hours > 0 && fromDate - now < policy.min_advance_hours * 3600000) {
    throw new OutpassPolicyError(`Gate passes must be requested at least ${policy.min_advance_hours} hours before exit.`);
  }
  const durationHours = (toDate - fromDate) / 3600000;
  if (policy.max_duration_hours > 0 && durationHours > policy.max_duration_hours) {
    throw new OutpassPolicyError(`Outpass duration cannot exceed ${policy.max_duration_hours} hours.`);
  }
  if (!withinGateHours(fromDate, policy)) {
    throw new OutpassPolicyError(`Planned exit time must be within allowed hostel hours (${policy.allowed_exit_from} – ${policy.allowed_exit_to}).`);
  }
  if (policy.curfew_enabled && gateDate.format(fromDate) === gateDate.format(toDate) && gateTime.format(toDate) > policy.curfew_return_by) {
    throw new OutpassPolicyError(`Same-day gate passes must return by curfew time (${policy.curfew_return_by}).`);
  }
  return { fromDate, toDate, durationHours };
}

export async function createOutpassRequest({ values, student, settings, hostelName, transaction, leaveApproval }) {
  const { fromDate, toDate, durationHours } = await validateOutpassRequest(values, student, settings.outpass, transaction);
  const hostelId = student.hostel_id;
  const outpass = await Outpass.create({
    student_id: student.userId,
    hostel_id: hostelId,
    purpose: values.purpose,
    destination: values.destination,
    from_date: fromDate,
    to_date: toDate,
    status: 'pending',
    ...(leaveApproval && { remarks: `Auto-generated from Leave #${leaveApproval.leaveId}` }),
  }, { transaction });
  const { steps } = await createWorkflowSteps({
    entityType: 'outpass', entityId: outpass.id, hostelId, student, settings, context: { durationHours }, transaction,
  });
  if (leaveApproval && steps.every(step => step.status === 'approved' || step.status === 'skipped_override')) {
    await outpass.update({
      status: 'approved', qr_token: crypto.randomBytes(32).toString('hex'),
      approved_by: leaveApproval.wardenId, approved_date: new Date(),
    }, { transaction });
  }
  return {
    outpass,
    notification: {
      entityType: 'outpass', entityId: outpass.id, hostelName, student, steps, settings,
      summaryLines: [
        ['Purpose', values.purpose], ['Destination', values.destination],
        ['Planned Exit', gateDateTime.format(fromDate)], ['Return By', gateDateTime.format(toDate)],
      ],
    },
  };
}
