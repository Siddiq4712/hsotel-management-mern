import { tutorMailEnabled } from './exitMailConfig.js';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { sendEmail } from '../utils/emailUtils.js';

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const backendBaseUrl = () => (
  process.env.BACKEND_URL ||
  process.env.API_PUBLIC_URL ||
  `http://localhost:${process.env.PORT || 5001}`
).replace(/\/$/, '');

const frontendBaseUrl = () => (
  process.env.FRONTEND_URL || 'http://localhost:3000'
).replace(/\/$/, '');

export function createTutorActionToken({ stepId, entityType, entityId, tutorEmail, jti }) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not configured.');
  return jwt.sign(
    {
      purpose: 'workflow-tutor-action',
      stepId: Number(stepId),
      entityType,
      entityId: Number(entityId),
      tutorEmail: String(tutorEmail || '').trim().toLowerCase(),
      jti: jti || crypto.randomUUID(),
    },
    secret,
    { expiresIn: '7d' }
  );
}

export function verifyTutorActionToken(token) {
  const secret = process.env.JWT_SECRET;
  if (!secret || !token) return null;
  try {
    const decoded = jwt.verify(String(token), secret, { algorithms: ['HS256'] });
    if (
      decoded?.purpose !== 'workflow-tutor-action' ||
      !Number.isSafeInteger(decoded.stepId) ||
      !Number.isSafeInteger(decoded.entityId) ||
      !['outpass', 'leave', 'reduction'].includes(decoded.entityType) ||
      !decoded.jti
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export async function sendTutorApprovalEmail({
  tutorEmail,
  tutorName,
  studentName,
  rollNumber,
  hostelName,
  entityType,
  entityId,
  summaryLines = [],
  token,
}) {
  if (!tutorEmail || !token) return { success: false, skipped: true };

  const label = entityType === 'outpass'
    ? 'Gate Pass (Outpass)'
    : entityType === 'leave'
      ? 'Leave Request'
      : 'Mess Reduction Request';

  const base = backendBaseUrl();
  const approveUrl = `${base}/api/workflow/email-action?token=${encodeURIComponent(token)}&decision=approved`;
  const rejectUrl = `${base}/api/workflow/email-action?token=${encodeURIComponent(token)}&decision=rejected`;
  const portalUrl = `${frontendBaseUrl()}/login`;

  const detailsHtml = summaryLines
    .filter(([, value]) => value)
    .map(([key, value]) => `<tr><td style="padding:6px 10px;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(key)}</td><td style="padding:6px 10px;color:#0f172a;border-bottom:1px solid #e2e8f0;">${escapeHtml(value)}</td></tr>`)
    .join('');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;">
      <h2 style="margin:0 0 8px;color:#0f172a;">Tutor Approval Required: ${escapeHtml(label)} #${escapeHtml(entityId)}</h2>
      <p style="margin:0 0 16px;color:#475569;">Hello ${escapeHtml(tutorName || 'Tutor')}, a hostel resident assigned to you has submitted a request requiring your review.</p>
      <table style="width:100%;border-collapse:collapse;background:#ffffff;border-radius:8px;overflow:hidden;margin-bottom:20px;">
        <tr><td style="padding:6px 10px;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0;">Student</td><td style="padding:6px 10px;color:#0f172a;border-bottom:1px solid #e2e8f0;">${escapeHtml(studentName)} (${escapeHtml(rollNumber || 'N/A')})</td></tr>
        ${hostelName ? `<tr><td style="padding:6px 10px;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0;">Hostel</td><td style="padding:6px 10px;color:#0f172a;border-bottom:1px solid #e2e8f0;">${escapeHtml(hostelName)}</td></tr>` : ''}
        ${detailsHtml}
      </table>
      <div style="margin:20px 0;">
        <a href="${approveUrl}" style="display:inline-block;padding:11px 22px;background:#16a34a;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;margin-right:10px;">Approve Request</a>
        <a href="${rejectUrl}" style="display:inline-block;padding:11px 22px;background:#dc2626;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;">Reject Request</a>
      </div>
      <p style="font-size:12px;color:#64748b;margin:16px 0 0;">
        These single-use links expire in 7 days and ask for quick confirmation before saving. ${tutorMailEnabled() ? 'Contact the hostel office if the links expire.' : `You can also sign in to the <a href="${portalUrl}" style="color:#2563eb;">Tutor Portal</a> with your college Google account.`}
      </p>
    </div>
  `;

  return sendEmail({
    to: tutorEmail,
    subject: `[Hostel] Tutor Approval Needed: ${label} #${entityId} — ${studentName}`,
    html,
    text: `${label} #${entityId} by ${studentName} (${rollNumber || ''}) requires your approval. Approve: ${approveUrl} | Reject: ${rejectUrl}`,
  });
}

export async function sendWorkflowAlertEmail({ to, subject, heading, bodyLines = [] }) {
  if (!to) return { success: false, skipped: true };
  const bodyHtml = bodyLines.map(line => `<p style="margin:0 0 10px;color:#334155;">${escapeHtml(line)}</p>`).join('');
  return sendEmail({
    to,
    subject,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;"><h3 style="margin:0 0 12px;color:#0f172a;">${escapeHtml(heading)}</h3>${bodyHtml}</div>`,
    text: `${heading}\n\n${bodyLines.join('\n')}`,
  });
}
