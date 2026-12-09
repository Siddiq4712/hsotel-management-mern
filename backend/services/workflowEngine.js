import crypto from 'node:crypto';
import { Op } from 'sequelize';
import {
  User,
  Hostel,
  Outpass,
  OutpassParentDecision,
  ParentStudent,
  WorkflowApprovalStep,
  InAppNotification,
  sequelize,
} from '../models/index.js';
import { findTutorForRoll } from './imsStudentRecords.js';
import {
  requiredPreApprovals,
  orderedPreApprovalStages,
  initialLeaveStatus,
} from '../../shared/workflowSettings.js';
import {
  createTutorActionToken,
  sendTutorApprovalEmail,
  sendWorkflowAlertEmail,
} from './workflowEmailService.js';
import { sendPushToUsers } from './fcmService.js';
import { deliverNotifications } from './notificationService.js';
import { getNotificationContext } from './notificationContext.js';

export const workflowError = (status, message) => Object.assign(new Error(message), { status });

export async function resolveStudentTutor(student) {
  if (!student || student.resident_type === 'staff' || !student.roll_number) return null;
  try {
    return await findTutorForRoll(student.roll_number, false);
  } catch (cause) {
    throw Object.assign(new Error('The IMS Tutor lookup is temporarily unavailable. Please try again.', { cause }), {
      status: 503, code: 'IMS_TUTOR_LOOKUP_UNAVAILABLE',
    });
  }
}

export async function findPortalUserByEmail(email, transaction) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  return User.findOne({
    where: { userMail: clean, status: true },
    attributes: ['userId', 'userName', 'userMail', 'roleId'],
    transaction,
  }).catch(() => null);
}

export async function createWorkflowSteps({
  entityType,
  entityId,
  hostelId,
  student,
  settings,
  context = {},
  transaction,
}) {
  const pre = requiredPreApprovals(settings, entityType, {
    ...context,
    residentType: student?.resident_type || 'student',
  });
  const cfg = settings?.[entityType] || {};
  const ordered = orderedPreApprovalStages({
    parent: pre.parent,
    tutor: pre.tutor,
    sequence: cfg.approval_sequence || 'parallel',
  });

  let tutorInfo = null;
  if (pre.tutor) {
    tutorInfo = await resolveStudentTutor(student);
  }

  const created = [];
  for (const item of ordered) {
    const isTutor = item.stage === 'tutor';
    const noTutorMapped = isTutor && !tutorInfo?.email;
    const jti = isTutor && tutorInfo?.email ? crypto.randomUUID() : null;
    const step = await WorkflowApprovalStep.create(
      {
        entity_type: entityType,
        entity_id: entityId,
        hostel_id: hostelId,
        student_id: student.userId,
        stage: item.stage,
        stage_order: item.stage_order,
        status: noTutorMapped ? 'skipped_override' : 'pending',
        actor_name: noTutorMapped ? 'System' : null,
        actor_email: isTutor ? (tutorInfo?.email || null) : null,
        decision_channel: noTutorMapped ? 'system' : null,
        remarks: noTutorMapped ? 'No assigned IMS tutor email found for this student.' : null,
        token_jti: jti,
        decided_at: noTutorMapped ? new Date() : null,
      },
      { transaction }
    );
    created.push(step);
  }

  if (entityType === 'reduction' && settings?.reduction?.staff_approval_mode === 'warden_then_admin') {
    const step = await WorkflowApprovalStep.create(
      {
        entity_type: 'reduction',
        entity_id: entityId,
        hostel_id: hostelId,
        student_id: student.userId,
        stage: 'warden',
        stage_order: 3,
        status: 'pending',
      },
      { transaction }
    );
    created.push(step);
  }

  const pendingPreSteps = created.filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending');
  return {
    steps: created,
    tutorInfo,
    initialLeaveStatus: initialLeaveStatus(pendingPreSteps),
  };
}

function activeStageOrder(steps) {
  const pendingPre = steps.filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending');
  if (!pendingPre.length) return null;
  return Math.min(...pendingPre.map(s => Number(s.stage_order || 1)));
}

export function isStageActionable(steps, stage) {
  const target = steps.find(s => s.stage === stage);
  if (!target || target.status !== 'pending') return { ok: false, reason: 'This approval stage is not pending.' };
  if (['parent', 'tutor'].includes(stage)) {
    const minOrder = activeStageOrder(steps);
    if (minOrder !== null && Number(target.stage_order) > minOrder) {
      const blocking = steps.find(s => Number(s.stage_order) === minOrder && s.status === 'pending');
      return {
        ok: false,
        reason: blocking
          ? `Waiting for ${blocking.stage} approval first (sequential workflow).`
          : 'Waiting for an earlier approval stage.',
      };
    }
  }
  return { ok: true, step: target };
}

export async function dispatchStageNotifications({
  entityType,
  entityId,
  hostelName,
  student,
  steps,
  settings,
  summaryLines = [],
}) {
  if (!steps?.length) return;
  const minOrder = activeStageOrder(steps);
  const activePre = minOrder === null
    ? []
    : steps.filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending' && Number(s.stage_order) === minOrder);

  const label = entityType === 'outpass'
    ? 'Gate Pass'
    : entityType === 'leave'
      ? 'Leave Request'
      : 'Mess Reduction';

  for (const step of activePre) {
    if (step.stage === 'parent' && settings?.[entityType]?.notify_parent_on_submit !== false) {
      try {
        const links = await ParentStudent.findAll({
          where: { student_id: student.userId },
          attributes: ['parent_id'],
          raw: true,
        });
        const parentIds = links.map(l => l.parent_id);
        if (parentIds.length) {
          await InAppNotification.bulkCreate(
            parentIds.map(parentId => ({
              user_id: parentId,
              title: `${label} parent consent needed`,
              message: `${student.userName} (${student.roll_number || 'Resident'}) submitted ${label.toLowerCase()} #${entityId} awaiting your consent.`,
              type: entityType === 'reduction' ? 'day_reduction' : entityType,
              status: 'unread',
            }))
          );
          await sendPushToUsers({
            userIds: parentIds,
            title: `${label} parent consent needed`,
            body: `${student.userName} submitted ${label.toLowerCase()} #${entityId} awaiting your consent.`,
            data: { type: entityType === 'reduction' ? 'day_reduction' : entityType, id: String(entityId) },
          }).catch(() => {});
        }
      } catch (err) {
        console.warn('Parent workflow notification failed:', err.message);
      }
    }

    if (step.stage === 'tutor') {
      try {
        const tutorInfo = step.actor_email
          ? { email: step.actor_email, name: null }
          : await resolveStudentTutor(student);
        if (tutorInfo?.email) {
          let jti = step.token_jti;
          if (!jti) {
            jti = crypto.randomUUID();
            await step.update({ token_jti: jti, actor_email: tutorInfo.email });
          }
          const token = createTutorActionToken({
            stepId: step.id,
            entityType,
            entityId,
            tutorEmail: tutorInfo.email,
            jti,
          });
          await sendTutorApprovalEmail({
            tutorEmail: tutorInfo.email,
            tutorName: tutorInfo.name,
            studentName: student.userName,
            rollNumber: student.roll_number,
            hostelName,
            entityType,
            entityId,
            summaryLines,
            token,
          });

          const tutorUser = await findPortalUserByEmail(tutorInfo.email);
          if (tutorUser) {
            await InAppNotification.create({
              user_id: tutorUser.userId,
              title: `Tutor review needed: ${label} #${entityId}`,
              message: `${student.userName} (${student.roll_number || 'Resident'}) submitted ${label.toLowerCase()} #${entityId} awaiting your approval.`,
              type: entityType === 'reduction' ? 'day_reduction' : entityType,
              status: 'unread',
            }).catch(() => {});
            await sendPushToUsers({
              userIds: [tutorUser.userId],
              title: `Tutor review needed: ${label} #${entityId}`,
              body: `${student.userName} submitted ${label.toLowerCase()} #${entityId} awaiting your approval.`,
              data: { type: entityType === 'reduction' ? 'day_reduction' : entityType, id: String(entityId) },
            }).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('Tutor workflow notification failed:', err.message);
      }
    }
  }
}

export async function assertPreApprovalsSatisfied({
  entityType,
  entityId,
  settings,
  reqBody,
  actor,
  transaction,
  fallbackParentRequired = false,
  fallbackTutorRequired = false,
}) {
  const steps = await WorkflowApprovalStep.findAll({
    where: { entity_type: entityType, entity_id: entityId },
    order: [['stage_order', 'ASC'], ['id', 'ASC']],
    transaction,
    ...(transaction?.LOCK ? { lock: transaction.LOCK.UPDATE } : {}),
  });

  const pendingPre = steps.filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending');
  const rejectedPre = steps.find(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'rejected');
  if (rejectedPre) {
    throw workflowError(409, `This request was already rejected by ${rejectedPre.stage}.`);
  }
  if (fallbackTutorRequired && !steps.some(step => step.stage === 'tutor')) {
    throw workflowError(409, 'This leave-generated gate pass requires a gate pass request with Tutor approval.');
  }

  // Older outpasses recorded Parent decisions separately.
  if (!steps.length && entityType === 'outpass' && fallbackParentRequired) {
    const consent = await OutpassParentDecision.findByPk(entityId, {
      transaction,
      ...(transaction?.LOCK ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    if (consent?.decision !== 'approved') {
      throw workflowError(409, 'Approval from a linked parent is required for this outpass.');
    }
    return { overridden: false, overriddenStages: [] };
  }

  if (!pendingPre.length) {
    return { overridden: false, overriddenStages: [] };
  }

  const allowOverride = entityType === 'reduction'
    ? Boolean(settings?.reduction?.allow_staff_override)
    : Boolean(settings?.[entityType]?.allow_warden_override);
  const wantsOverride = Boolean(reqBody?.override);
  const overrideReason = String(reqBody?.override_reason || reqBody?.remarks || '').trim();

  if (wantsOverride) {
    if (!allowOverride) {
      throw workflowError(403, 'Staff override is disabled for this hostel in Workflow Settings.');
    }
    if (overrideReason.length < 10) {
      throw workflowError(400, 'Enter an override reason of at least 10 characters.');
    }
    const overriddenStages = [];
    for (const step of pendingPre) {
      await step.update(
        {
          status: 'skipped_override',
          actor_id: actor?.userId || null,
          actor_name: actor?.userName || 'Staff override',
          decision_channel: 'override',
          remarks: overrideReason,
          token_jti: null,
          decided_at: new Date(),
        },
        { transaction }
      );
      overriddenStages.push(step.stage);
    }
    return { overridden: true, overriddenStages, overrideReason };
  }

  const missingNames = pendingPre.map(s => (s.stage === 'parent' ? 'linked parent' : 'assigned tutor'));
  throw workflowError(
    409,
    `Approval from ${missingNames.join(' and ')} is required before finalizing this request.`
  );
}

export async function recordPreApprovalDecision({
  entityType,
  entityId,
  stage,
  decision,
  actor,
  channel = 'portal',
  remarks = null,
  tokenJti = null,
  transaction,
}) {
  if (!['approved', 'rejected', 'declined'].includes(decision)) {
    throw workflowError(400, 'Choose approve or reject.');
  }
  const normalizedDecision = decision === 'declined' ? 'rejected' : decision;

  const steps = await WorkflowApprovalStep.findAll({
    where: { entity_type: entityType, entity_id: entityId },
    order: [['stage_order', 'ASC'], ['id', 'ASC']],
    transaction,
    ...(transaction?.LOCK ? { lock: transaction.LOCK.UPDATE } : {}),
  });

  const target = steps.find(s => s.stage === stage);
  if (!target) {
    throw workflowError(409, `This request does not require ${stage} approval.`);
  }
  if (tokenJti && target.token_jti !== tokenJti) {
    throw workflowError(409, 'This email approval link has expired or has already been used.');
  }
  if (target.status !== 'pending') {
    if (target.status === normalizedDecision && (!actor?.userId || target.actor_id === actor.userId)) {
      return { alreadyRecorded: true, steps };
    }
    throw workflowError(409, `${stage.charAt(0).toUpperCase() + stage.slice(1)} decision has already been recorded.`);
  }

  const actionable = isStageActionable(steps, stage);
  if (!actionable.ok) {
    throw workflowError(409, actionable.reason);
  }

  await target.update(
    {
      status: normalizedDecision,
      actor_id: actor?.userId || null,
      actor_name: actor?.userName || null,
      actor_email: actor?.userMail || actor?.email || target.actor_email || null,
      decision_channel: channel,
      remarks: remarks ? String(remarks).trim().slice(0, 2000) : null,
      token_jti: null,
      decided_at: new Date(),
    },
    { transaction }
  );

  if (entityType === 'outpass' && stage === 'parent' && actor?.userId) {
    const legacyDecision = normalizedDecision === 'approved' ? 'approved' : 'declined';
    const existing = await OutpassParentDecision.findByPk(entityId, {
      transaction,
      ...(transaction?.LOCK ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    if (!existing) {
      await OutpassParentDecision.create(
        { outpass_id: entityId, parent_id: actor.userId, decision: legacyDecision },
        { transaction }
      );
    }
  }

  const updatedSteps = steps.map(s => (s.id === target.id ? target : s));
  const pendingPre = updatedSteps.filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending');

  return {
    alreadyRecorded: false,
    decision: normalizedDecision,
    steps: updatedSteps,
    nextLeaveStatus: normalizedDecision === 'rejected'
      ? 'rejected'
      : initialLeaveStatus(pendingPre),
    allPreApproved: normalizedDecision === 'approved' && pendingPre.length === 0,
  };
}

export async function attachWorkflowSteps(records, entityType) {
  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (!list.length || !WorkflowApprovalStep?.findAll) return Array.isArray(records) ? list : records;
  const ids = [...new Set(list.map(r => r?.id).filter(Boolean))];
  if (!ids.length) return records;

  let steps = [];
  try {
    steps = await WorkflowApprovalStep.findAll({
      where: { entity_type: entityType, entity_id: { [Op.in]: ids } },
      order: [['stage_order', 'ASC'], ['id', 'ASC']],
      raw: true,
    });
  } catch {
    return records;
  }

  const byId = new Map();
  for (const step of steps) {
    const clean = {
      id: step.id,
      stage: step.stage,
      stage_order: step.stage_order,
      status: step.status,
      actor_name: step.actor_name,
      actor_email: step.actor_email,
      decision_channel: step.decision_channel,
      remarks: step.remarks,
      decided_at: step.decided_at,
    };
    if (!byId.has(step.entity_id)) byId.set(step.entity_id, []);
    byId.get(step.entity_id).push(clean);
  }

  const attach = item => {
    if (!item) return item;
    const plain = typeof item.toJSON === 'function' ? item.toJSON() : { ...item };
    const rowSteps = byId.get(plain.id) || [];
    const minOrder = activeStageOrder(rowSteps);
    const awaiting = minOrder === null
      ? []
      : rowSteps.filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending' && Number(s.stage_order) === minOrder).map(s => s.stage);
    plain.ApprovalSteps = rowSteps;
    plain.awaiting_stages = awaiting;
    return plain;
  };

  return Array.isArray(records) ? list.map(attach) : attach(records);
}

export async function notifyOverrideParties({ student, entityType, entityId, overriddenStages, reason }) {
  if (!overriddenStages?.length) return;
  const label = entityType === 'outpass' ? 'Gate Pass' : entityType === 'leave' ? 'Leave Request' : 'Mess Reduction';
  const notifyParents = async () => {
    if (!overriddenStages.includes('parent') || !student?.userId) return;
    const eventKey = `workflow-override:${entityType}:${entityId}:${getNotificationContext()?.id || crypto.randomUUID()}`;
    await sequelize.transaction(async transaction => {
      const links = await ParentStudent.findAll({
        where: { student_id: student.userId }, attributes: ['parent_id'], transaction, raw: true,
      });
      await deliverNotifications(links.map(link => ({
        userId: link.parent_id,
        eventKey,
        title: `Parent consent overridden for ${label} #${entityId}`,
        message: `Hostel staff overrode pending consent for ${student.userName || 'your resident'}'s request. Reason given: ${reason}`,
        type: entityType === 'reduction' ? 'day_reduction' : entityType,
        push: true,
      })), transaction);
    });
  };
  const notifyTutor = async () => {
    if (!overriddenStages.includes('tutor')) return;
    const tutor = await resolveStudentTutor(student);
    if (!tutor?.email) return;
    await sendWorkflowAlertEmail({
      to: tutor.email,
      subject: `[Hostel] Staff Override on ${label} #${entityId}`,
      heading: `Pending Tutor Approval Overridden for ${label} #${entityId}`,
      bodyLines: [
        `Student: ${student?.userName || 'Resident'} (${student?.roll_number || 'N/A'})`,
        `Your pending tutor approval was overridden by hostel staff.`,
        `Reason: ${reason}`,
      ],
    });
  };
  for (const outcome of await Promise.allSettled([notifyParents(), notifyTutor()])) {
    if (outcome.status === 'rejected') console.warn('Workflow override notification failed:', outcome.reason?.message);
  }
}
