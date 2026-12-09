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
import { verifyTutorActionToken } from '../services/workflowEmailService.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { runWithNotificationContext } from '../services/notificationContext.js';
import {
  dispatchStageNotifications,
  recordPreApprovalDecision,
  workflowError,
} from '../services/workflowEngine.js';
import { PENDING_LEAVE_STATUSES } from '../../shared/workflowSettings.js';

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const renderPage = (title, body, status = 200) => ({
  status,
  html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body{font-family:Arial,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;}
    .card{max-width:540px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;box-shadow:0 4px 16px rgba(15,23,42,.06);}
    h1{font-size:20px;margin:0 0 10px;}
    p{color:#475569;line-height:1.5;}
    .meta{background:#f1f5f9;border-radius:8px;padding:12px 14px;margin:16px 0;font-size:14px;}
    textarea{width:100%;box-sizing:border-box;min-height:84px;padding:10px;border:1px solid #cbd5e1;border-radius:8px;margin-top:8px;font-family:inherit;}
    .btn{display:inline-block;margin-top:16px;padding:11px 20px;border:none;border-radius:8px;color:#fff;font-weight:700;cursor:pointer;font-size:14px;}
    .approve{background:#16a34a;}
    .reject{background:#dc2626;}
    .muted{font-size:12px;color:#64748b;margin-top:14px;}
  </style>
</head>
<body><div class="card">${body}</div></body>
</html>`,
});

async function loadEntity(entityType, entityId, transaction) {
  if (entityType === 'outpass') return Outpass.findByPk(entityId, { transaction, lock: transaction?.LOCK?.UPDATE });
  if (entityType === 'leave') return Leave.findByPk(entityId, { transaction, lock: transaction?.LOCK?.UPDATE });
  if (entityType === 'reduction') return DayReductionRequest.findByPk(entityId, { transaction, lock: transaction?.LOCK?.UPDATE });
  return null;
}

const entityLabel = type => (type === 'outpass' ? 'Gate Pass' : type === 'leave' ? 'Leave Request' : 'Mess Reduction');

export const getEmailActionPage = async (req, res) => {
  const { token, decision } = req.query;
  const decoded = verifyTutorActionToken(token);
  const normalized = decision === 'rejected' ? 'rejected' : decision === 'approved' ? 'approved' : null;
  if (!decoded || !normalized) {
    const page = renderPage('Invalid Approval Link', '<h1>Invalid or Expired Link</h1><p>This approval link is no longer valid. Please sign in to the Tutor Portal to review pending requests.</p>', 400);
    return res.status(page.status).type('html').send(page.html);
  }

  try {
    const step = await WorkflowApprovalStep.findByPk(decoded.stepId);
    if (!step || step.status !== 'pending' || step.token_jti !== decoded.jti) {
      const page = renderPage('Already Processed', '<h1>Decision Already Recorded</h1><p>This request has already been decided or the link was superseded.</p>', 409);
      return res.status(page.status).type('html').send(page.html);
    }

    const request = await loadEntity(decoded.entityType, decoded.entityId);
    const student = request ? await User.findByPk(request.student_id, { attributes: ['userName', 'roll_number'] }) : null;
    if (!request || !student) {
      const page = renderPage('Request Not Found', '<h1>Request Not Found</h1><p>The associated student request could not be found.</p>', 404);
      return res.status(page.status).type('html').send(page.html);
    }

    const verb = normalized === 'approved' ? 'Approve' : 'Reject';
    const page = renderPage(
      `${verb} ${entityLabel(decoded.entityType)}`,
      `<h1>Confirm Tutor ${verb}</h1>
       <div class="meta">
         <div><strong>Request:</strong> ${escapeHtml(entityLabel(decoded.entityType))} #${escapeHtml(decoded.entityId)}</div>
         <div><strong>Student:</strong> ${escapeHtml(student.userName)} (${escapeHtml(student.roll_number || 'N/A')})</div>
       </div>
       <form method="POST" action="/api/workflow/email-action">
         <input type="hidden" name="token" value="${escapeHtml(token)}" />
         <input type="hidden" name="decision" value="${escapeHtml(normalized)}" />
         <label for="remarks"><strong>Remarks ${normalized === 'rejected' ? '(recommended)' : '(optional)'}</strong></label>
         <textarea id="remarks" name="remarks" maxlength="1000" placeholder="Add a short note for the student and hostel warden..."></textarea>
         <button type="submit" class="btn ${normalized === 'approved' ? 'approve' : 'reject'}">Confirm ${escapeHtml(verb)}</button>
       </form>
       <p class="muted">Acting as ${escapeHtml(decoded.tutorEmail)}.</p>`
    );
    return res.status(200).type('html').send(page.html);
  } catch (error) {
    const page = renderPage('Error', `<h1>Unable to Load Request</h1><p>${escapeHtml(error.message)}</p>`, 500);
    return res.status(500).type('html').send(page.html);
  }
};

export const postEmailAction = async (req, res) => {
  const { token, decision, remarks } = req.body || {};
  const decoded = verifyTutorActionToken(token);
  const normalized = decision === 'rejected' ? 'rejected' : decision === 'approved' ? 'approved' : null;
  if (!decoded || !normalized) {
    const page = renderPage('Invalid Link', '<h1>Invalid or Expired Link</h1><p>This approval link is invalid or expired.</p>', 400);
    return res.status(page.status).type('html').send(page.html);
  }

  try {
    let postCommit = null;
    const notificationContext = { id: `tutor-email:${decoded.jti}`, actorId: null, actorRole: 'tutor' };
    await runWithNotificationContext(notificationContext, () => sequelize.transaction(async transaction => {
      const request = await loadEntity(decoded.entityType, decoded.entityId, transaction);
      if (!request) throw workflowError(404, 'Request not found.');

      if (decoded.entityType === 'outpass' && request.status !== 'pending') {
        throw workflowError(409, 'This outpass is no longer pending.');
      }
      if (decoded.entityType === 'leave' && !PENDING_LEAVE_STATUSES.includes(request.status)) {
        throw workflowError(409, 'This leave request has already been processed.');
      }
      if (decoded.entityType === 'reduction' && !['pending_admin', 'needs_correction'].includes(request.status)) {
        throw workflowError(409, 'This reduction request has already been decided.');
      }

      const student = await User.findByPk(request.student_id, {
        attributes: ['userId', 'userName', 'roll_number', 'hostel_id'],
        transaction,
      });
      const hostelId = request.hostel_id || student?.hostel_id;
      const settings = hostelId ? (await getHostelWorkflowSettings(hostelId, { transaction })).configuration : null;
      const tutorUser = await User.findOne({ where: { userMail: decoded.tutorEmail, status: true }, transaction });

      const result = await recordPreApprovalDecision({
        entityType: decoded.entityType,
        entityId: decoded.entityId,
        stage: 'tutor',
        decision: normalized,
        actor: {
          userId: tutorUser?.userId || null,
          userName: tutorUser?.userName || decoded.tutorEmail,
          userMail: decoded.tutorEmail,
        },
        channel: 'email_link',
        remarks,
        tokenJti: decoded.jti,
        transaction,
      });

      if (decoded.entityType === 'outpass' && normalized === 'rejected') {
        await request.update({ status: 'rejected', qr_token: null, remarks: remarks || 'Rejected by tutor' }, { transaction });
      } else if (decoded.entityType === 'leave') {
        await request.update({ status: result.nextLeaveStatus }, { transaction });
      } else if (decoded.entityType === 'reduction') {
        if (normalized === 'rejected') {
          await request.update({ status: 'rejected_by_tutor', decided_at: new Date() }, { transaction });
        }
        await ReductionDecision.create({
          request_id: request.id,
          actor_id: tutorUser?.userId || student.userId,
          actor_role: 'tutor',
          action: normalized === 'approved' ? 'tutor_approved' : 'tutor_rejected',
          remarks: remarks || `Tutor decision via email (${decoded.tutorEmail})`,
        }, { transaction });
      }

      const hostel = hostelId ? await Hostel.findByPk(hostelId, { attributes: ['name'], transaction }) : null;
      postCommit = {
        entityType: decoded.entityType,
        entityId: decoded.entityId,
        hostelName: hostel?.name || null,
        student,
        steps: result.steps,
        settings,
      };
    }));

    if (postCommit) {
      await dispatchStageNotifications(postCommit);
    }

    const page = renderPage(
      'Decision Recorded',
      `<h1>Decision Recorded</h1>
       <p>Your <strong>${escapeHtml(normalized)}</strong> decision for ${escapeHtml(entityLabel(decoded.entityType))} #${escapeHtml(decoded.entityId)} has been saved.</p>
       <p class="muted">You may now close this window.</p>`
    );
    return res.status(200).type('html').send(page.html);
  } catch (error) {
    const page = renderPage('Action Failed', `<h1>Unable to Record Decision</h1><p>${escapeHtml(error.message)}</p>`, error.status || 500);
    return res.status(page.status).type('html').send(page.html);
  }
};
