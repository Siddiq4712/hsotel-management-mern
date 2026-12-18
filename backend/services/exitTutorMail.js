import { base, tutorMailEnabled } from './exitMailConfig.js';
import { createHash, randomBytes } from 'node:crypto';
import sequelize from '../config/database.js';
import { User } from '../models/index.js';
import { ExitRequest, ExitTask } from '../models/exitRequest.js';
import { resolveStudentTutor } from './workflowEngine.js';
import { eligible, decide, indexRequest } from './exitApprovals.js';
import { queueApproverAlerts, queueTripAlert } from './exitNotices.js';
import { readPermissionPolicy } from './permissions.js';
import { can } from '../../shared/permissions.js';
import { sendEmail } from '../utils/emailUtils.js';
import { epoch, ist } from '../../shared/exitGateSchedule.js';

const hour = 3600000;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const unavailable = () =>
  fail(410, 'This link is no longer available. Check your latest email or ask the warden to resend it.');
export const html = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const cutoff = (row) =>
  Math.min(epoch(row.trip.returnAt), epoch(row.trip.depart) + row.snapshot.policy.expiry * hour);
export function activeCheckout(row, now = Date.now()) {
  const item = row?.items?.find((i) => i.name === 'Checkout');
  return item && eligible(row, item, 'Tutor') && now < cutoff(row) ? item : null;
}
export function mailStatus(row, now = Date.now()) {
  const mail = row.snapshot.tutorMail;
  if (!tutorMailEnabled()) return { label: 'Email approval is off', canResend: false };
  if (!mail) return { label: 'Queued', canResend: false };
  const label =
    mail.state === 'sent' && mail.expires <= now
      ? 'Link expired'
      : {
          sent: 'Sent',
          sending: 'Sending',
          failed: 'Delivery failed',
          queued: 'Queued',
          assignment: 'Check tutor assignment',
          denied: 'Approval permission unavailable',
        }[mail.state];
  return {
    label,
    canResend: mail.state !== 'queued' && now - mail.at >= (mail.state === 'sending' ? 10 : 1) * 60000,
  };
}
async function save(row, mail, transaction) {
  await row.update({ snapshot: { ...row.snapshot, tutorMail: mail } }, { transaction });
}
export async function resendTutorMail(row, actor, transaction) {
  if (!activeCheckout(row) || !mailStatus(row).canResend) fail(409, 'Refresh the request and check email status.');
  await save(row, { state: 'queued', at: Date.now(), by: actor.id }, transaction);
}
async function lookup(row, transaction) {
  const { grants } = await readPermissionPolicy({ transaction });
  if (!can(grants, 'tutor', 'tutor-portal', 'approve')) fail(403, 'Tutor approval is disabled.');
  const student = await User.findByPk(row.student_id, {
    attributes: ['status', 'userName', 'resident_type', 'roll_number', 'hostel_id'],
    transaction,
  });
  if (!student?.status || student.hostel_id !== row.hostel_id || student.resident_type !== 'student')
    unavailable();
  const tutor = await resolveStudentTutor(student);
  const email = tutor?.email?.trim().toLowerCase();
  if (!tutor?.staffId || !/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) unavailable();
  return { student, tutor, email };
}
function fingerprint(row, item, { tutor, email, student }) {
  return hash(
    JSON.stringify([
      row.id,
      row.student_id,
      student.roll_number,
      tutor.staffId,
      email,
      row.trip.depart,
      row.trip.returnAt,
      row.trip.reason,
      row.trip.destination,
      row.trip.purpose,
      item.documentVersion,
      item.stage,
    ]),
  );
}
function summary(row, student) {
  return [
    ['Student', student.userName],
    ['Roll number', student.roll_number],
    ['Department', row.snapshot.student?.dept],
    ['Departure (IST)', row.trip.depart.replace('T', ' ')],
    ['Return (IST)', row.trip.returnAt.replace('T', ' ')],
    ['Destination', row.trip.destination],
    ['Purpose', row.trip.purpose],
    ['Reason', row.trip.reason],
    ['Review', row.snapshot.tutorDate ? 'College hours on ' + row.snapshot.tutorDate : 'Tutor approval required'],
  ];
}
export function details(row, student) {
  return summary(row, student)
    .filter(([, value]) => value)
    .map(
      ([k, v]) =>
        '<tr><th style="text-align:left;padding:8px;color:#475569">' +
        html(k) +
        '</th><td style="padding:8px;overflow-wrap:anywhere">' +
        html(v) +
        '</td></tr>',
    )
    .join('');
}
function message(row, identity, token, mail) {
  const link = base() + '/api/workflow/checkout?token=' + token;
  const subject = (mail.reminder ? 'Reminder · ' : '') + 'Hostel checkout #' + row.id + ' needs your approval';
  const buttons = ['Approve', 'Reject']
    .map(
      (action, i) =>
        '<a style="display:inline-block;margin:8px 10px 8px 0;border-radius:8px;padding:13px 20px;color:white;background:' +
        (i ? '#b42318' : '#175cd3') +
        '" href="' +
        html(link + '&action=' + action) +
        '">' +
        action +
        ' checkout</a>',
    )
    .join('');
  const note =
    'Confirm your decision on the next page. Only the latest email works. Do not forward it. Expires ' +
    ist(mail.expires).replace('T', ' ') +
    ' IST.';
  return {
    to: identity.email,
    subject,
    html:
      '<div style="font:16px/1.5 Arial;color:#172b46;max-width:580px;margin:auto"><h2>' +
      html(subject) +
      '</h2><table>' +
      details(row, identity.student) +
      '</table>' +
      buttons +
      '<p>' +
      html(note) +
      '</p></div>',
    text: [
      subject,
      ...summary(row, identity.student).map(([k, v]) => k + ' · ' + (v || '—')),
      note,
      'Approve ' + link + '&action=Approve',
      'Reject ' + link + '&action=Reject',
    ].join('\n'),
  };
}
const locked = (id, fn) =>
  sequelize.transaction(async (tx) =>
    fn(await ExitRequest.findByPk(id, { transaction: tx, lock: tx.LOCK.UPDATE }), tx),
  );
export function due(row, now) {
  const item = activeCheckout(row, now);
  if (!item) return false;
  const m = row.snapshot.tutorMail;
  if (!m || m.state === 'queued' || m.version !== item.documentVersion) return true;
  if (m.state === 'sent') {
    const beforeDeparture = epoch(row.trip.depart) - hour;
    return (
      !m.reminder &&
      now >= Math.min(m.at + 12 * hour, Math.max(m.at + 30 * 60000, beforeDeparture)) &&
      now < epoch(row.trip.depart)
    );
  }
  return (m.attempts || 0) < 3 && now >= m.at + 10 * 60000;
}
// Claim under a request lock, then release it before contacting SMTP.
export async function dispatchTutor(
  id,
  { lock = locked, resolve = lookup, send = sendEmail, now = Date.now() } = {},
) {
  if (!tutorMailEnabled()) return;
  const pending = await lock(id, async (row, tx) => {
    if (!due(row, now)) return;
    const item = activeCheckout(row, now);
    const old = row.snapshot.tutorMail;
    const same = old?.version === item.documentVersion;
    const mail = {
      at: now,
      state: 'sending',
      version: item.documentVersion,
      attempts: same ? (old?.attempts || 0) + 1 : 1,
      reminder: !!(same && (old?.state === 'sent' || old?.reminder)),
      expires: Math.min(now + 24 * hour, cutoff(row)),
      by: old?.by,
    };
    let identity;
    try {
      identity = await resolve(row, tx);
    } catch (e) {
      await save(row, { ...mail, state: e.status === 403 ? 'denied' : 'assignment' }, tx);
      return;
    }
    const token = id + '.' + randomBytes(32).toString('hex');
    mail.digest = hash(token);
    mail.binding = fingerprint(row, item, identity);
    await save(row, mail, tx);
    return { mail, content: message(row, identity, token, mail) };
  });
  if (!pending) return;
  let ok = false;
  try {
    ok = (await send(pending.content))?.success;
  } catch {}
  await lock(id, async (row, tx) => {
    if (row?.snapshot.tutorMail?.digest === pending.mail.digest)
      await save(row, { ...pending.mail, state: ok ? 'sent' : 'failed' }, tx);
  });
}
let running = false;
export async function processTutorMail() {
  if (running || !tutorMailEnabled()) return;
  running = true;
  try {
    const tasks = await ExitTask.findAll({
      where: { item: 'Checkout', role: 'Tutor', status: 'Pending' },
      attributes: ['request_id'],
      raw: true,
    });
    const ids = tasks.map((t) => t.request_id);
    for (let i = 0; i < ids.length; i += 100) {
      const rows = await ExitRequest.findAll({ where: { id: ids.slice(i, i + 100) } });
      for (const row of rows)
        if (due(row, Date.now()))
          await dispatchTutor(row.id).catch((e) => console.error('Tutor mail', row.id, e.name));
    }
  } finally {
    running = false;
  }
}
export async function recordDecision(row, actor, body, transaction) {
  const previous = row.items;
  const changes = decide(row, actor, body);
  if (actor.channel === 'email') {
    const event = changes.history.at(-1);
    event.channel = 'email';
    event.imsStaffId = actor.imsStaffId;
    const { tutorMail, ...snapshot } = row.snapshot;
    changes.snapshot = snapshot;
  }
  await row.update(changes, { transaction });
  await indexRequest(row, transaction);
  const setting = { Approved: 'Approved', Rejected: 'Declined', Correction: 'Correction requested' }[body.action];
  await queueTripAlert(
    row,
    {
      setting,
      category: body.action === 'Correction' ? 'correction' : 'decision',
      eventKey: 'decision:' + row.history.length,
      subject: setting + ' · ' + row.id,
      body: 'Open Exit Requests to see the latest decision on ' + body.selected.join(', ') + '.',
    },
    transaction,
  );
  if (body.action === 'Approved') await queueApproverAlerts(row, previous, transaction);
}
export async function tutorAction(
  { token, action, note = '', confirm = false },
  { lock = locked, resolve = lookup, record = recordDecision } = {},
) {
  if (
    !tutorMailEnabled() ||
    typeof token !== 'string' ||
    !/^\d{1,15}\.[a-f0-9]{64}$/.test(token) ||
    !['Approve', 'Reject'].includes(action)
  )
    unavailable();
  return lock(Number(token.split('.')[0]), async (row, tx) => {
    const item = activeCheckout(row);
    const mail = row?.snapshot?.tutorMail;
    if (!item || !mail || mail.digest !== hash(token) || mail.expires <= Date.now()) unavailable();
    const identity = await resolve(row, tx);
    if (mail.binding !== fingerprint(row, item, identity)) unavailable();
    if (!confirm)
      return { id: row.id, rows: details(row, identity.student), expires: ist(mail.expires).replace('T', ' ') };
    if (typeof note !== 'string' || note.length > 1000 || (action === 'Reject' && !note.trim()))
      fail(400, 'Enter a reason for rejection, up to 1,000 characters.');
    await record(
      row,
      {
        role: 'Tutor',
        channel: 'email',
        imsStaffId: identity.tutor.staffId,
        name: identity.tutor.name || 'Assigned tutor',
        id: null,
      },
      {
        action: action === 'Approve' ? 'Approved' : 'Rejected',
        selected: ['Checkout'],
        note,
        revision: row.history.length,
      },
      tx,
    );
    return { id: row.id };
  });
}
