import express from 'express';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { Op, col, fn, where } from 'sequelize';
import { auth, authorize } from '../middleware/auth.js';
import { Guest, Role, User, sequelize } from '../models/index.js';
import { GuestMobileAccount, StaffAttendanceGrant } from '../models/mobileAccess.js';
import { bulkMarkAttendance, getAttendance, getAttendanceRoster } from '../controllers/attendanceController.js';
import { createComplaint, getMyComplaints, getComplaintById, reopenComplaint } from '../controllers/studentController.js';
import { markGpsAttendance } from '../controllers/gpsAttendanceController.js';
import { findGuestAttendanceHistory, getActiveGpsSession, getGuestAttendanceHistory } from '../controllers/gpsAttendanceSessionController.js';
import { getComplaintPhoto, uploadComplaintPhotos } from '../utils/complaintPhotos.js';
import { getTimeZoneDateString } from '../utils/dateUtils.js';
import { errorWithStatus } from '../utils/reductionRules.js';
import { getStaffAttendanceGrant, isActiveAttendanceGrant, isActiveGuestStay, requireNativeRequest, requireWardenHostel } from '../services/mobileAccess.js';
import { normalizeRole } from '../../shared/roles.js';

export const mobileAccessRouter = express.Router();
export const staffMobileRouter = express.Router();
export const guestMobileRouter = express.Router();

for (const router of [mobileAccessRouter, staffMobileRouter, guestMobileRouter]) {
  router.use(requireNativeRequest, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  }, auth);
}

function endpoint(handler) {
  return async (req, res) => {
    try {
      res.json({ success: true, data: await handler(req) });
    } catch (error) {
      if (!error.status) console.error('Mobile access request failed:', error.name);
      res.status(error.status || 500).json({ message: error.status ? error.message : 'Unable to complete this request.' });
    }
  };
}

function futureDate(value) {
  const date = typeof value === 'string' ? new Date(value) : null;
  if (!date || !(date > new Date())) throw errorWithStatus('Select a date and time in the future.');
  return date;
}

mobileAccessRouter.use(authorize(['warden']));
mobileAccessRouter.get('/staff', endpoint(async req => {
  const hostel_id = await requireWardenHostel(req);
  const staff = await User.findAll({ where: { hostel_id, status: true }, attributes: ['userId', 'userName'],
    include: [{ model: Role, as: 'role', where: where(fn('LOWER', col('role.roleName')), 'staff'), attributes: [] }],
    order: [['userName', 'ASC']] });
  const grants = await StaffAttendanceGrant.findAll({ where: { user_id: staff.map(user => user.userId), hostel_id } });
  const byUser = new Map(grants.map(grant => [grant.user_id, grant]));
  return staff.map(({ userId, userName }) => {
    const grant = byUser.get(userId);
    return { userId, userName, expires_at: isActiveAttendanceGrant(grant, hostel_id) ? grant.expires_at : null };
  });
}));

function changeGrant(revoke) {
  return endpoint(async req => {
    const hostel_id = await requireWardenHostel(req);
    const userId = Number(req.params.userId);
    if (!Number.isSafeInteger(userId) || userId < 1) throw errorWithStatus('Invalid staff account.');
    return sequelize.transaction(async transaction => {
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      const role = user && await Role.findByPk(user.roleId, { transaction });
      if (!user?.status || Number(user.hostel_id) !== hostel_id || normalizeRole(role?.roleName) !== 'staff') {
        throw errorWithStatus('Staff account not found in this hostel.', 404);
      }
      const grant = await StaffAttendanceGrant.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (revoke) {
        if (grant && Number(grant.hostel_id) === hostel_id && !grant.revoked_at) await grant.update({ revoked_at: new Date() }, { transaction });
        return { expires_at: null };
      }
      const expires_at = futureDate(req.body?.expires_at);
      const values = { user_id: userId, hostel_id, granted_by: req.user.userId, expires_at, revoked_at: null };
      if (grant) await grant.update(values, { transaction });
      else await StaffAttendanceGrant.create(values, { transaction });
      return { expires_at };
    });
  });
}

mobileAccessRouter.put('/staff/:userId', changeGrant(false));
mobileAccessRouter.delete('/staff/:userId', changeGrant(true));

mobileAccessRouter.get('/guests', endpoint(async req => {
  const hostel_id = await requireWardenHostel(req);
  const past = req.query.past === 'true';
  const now = new Date();
  const status = past ? { [Op.or]: [{ status: 'checked_out' }, { status: 'checked_in', check_out_date: { [Op.lte]: now } }] }
    : { status: 'checked_in', [Op.or]: [{ check_out_date: null }, { check_out_date: { [Op.gt]: now } }] };
  const stays = await Guest.findAll({ where: { hostel_id, ...status },
    attributes: ['id', 'name', 'check_in_date', 'check_out_date', 'status'],
    ...(past ? { order: [['check_out_date', 'DESC']], limit: 100 } : { order: [['check_in_date', 'DESC']] }) });
  const accounts = await GuestMobileAccount.findAll({ where: { guest_id: stays.map(stay => stay.id) }, attributes: ['guest_id'] });
  const linked = new Set(accounts.map(account => account.guest_id));
  return stays.map(stay => ({ ...stay.toJSON(), has_account: linked.has(stay.id), active: isActiveGuestStay(stay, hostel_id) }));
}));

mobileAccessRouter.get('/guests/:guestId/attendance', endpoint(async req => {
  const hostel_id = await requireWardenHostel(req);
  const id = Number(req.params.guestId);
  if (!Number.isSafeInteger(id) || id < 1) throw errorWithStatus('Invalid guest stay.');
  const stay = await Guest.findOne({ where: { id, hostel_id }, attributes: ['id'] });
  if (!stay) throw errorWithStatus('Guest stay not found in this hostel.', 404);
  const account = await GuestMobileAccount.findByPk(stay.id);
  return account ? findGuestAttendanceHistory(account.user_id, hostel_id) : [];
}));

mobileAccessRouter.post('/guests/account', endpoint(async req => {
  const hostel_id = await requireWardenHostel(req);
  const { guest_id, name, check_out_date } = req.body || {};
  const password = randomBytes(12).toString('base64url');
  const hash = await bcrypt.hash(password, 10);
  const role = await Role.findOne({ where: { roleName: { [Op.in]: ['Guest', 'guest'] } } });
  if (role?.status !== 'Active') throw errorWithStatus('Guest accounts are disabled.', 403);
  return sequelize.transaction(async transaction => {
    let stay;
    if (guest_id != null) {
      if (!Number.isSafeInteger(guest_id) || guest_id <= 0) throw errorWithStatus('Invalid guest stay.');
      stay = await Guest.findOne({ where: { id: guest_id, hostel_id }, transaction, lock: transaction.LOCK.UPDATE });
      if (!stay || stay.status !== 'checked_in') throw errorWithStatus('Guest stay not found in this hostel.', 404);
      if (stay.check_out_date && !isActiveGuestStay(stay, hostel_id)) throw errorWithStatus('This guest stay is not active.');
      if (!stay.check_out_date) await stay.update({ check_out_date: futureDate(check_out_date) }, { transaction });
    } else {
      const guestName = typeof name === 'string' ? name.trim() : '';
      if (!guestName || guestName.length > 255) throw errorWithStatus('Enter the guest’s name.');
      stay = await Guest.create({ name: guestName, hostel_id, check_in_date: new Date(),
        check_out_date: futureDate(check_out_date), status: 'checked_in' }, { transaction });
    }
    if (!isActiveGuestStay(stay, hostel_id)) throw errorWithStatus('This guest stay is not active.');

    const account = await GuestMobileAccount.findByPk(stay.id, { transaction });
    const user = account && await User.findByPk(account.user_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (account && (!user?.status || Number(user.roleId) !== Number(role.roleId) || Number(user.hostel_id) !== hostel_id)) {
      throw errorWithStatus('The linked guest account needs administrator review.', 409);
    }
    if (user) await user.update({ password: hash }, { transaction });
    else {
      const created = await User.create({ userName: stay.name, roll_number: `GUEST-${randomBytes(12).toString('hex')}`,
        password: hash, roleId: role.roleId, hostel_id, status: true }, { transaction });
      await GuestMobileAccount.create({ guest_id: stay.id, user_id: created.userId }, { transaction });
      return { username: created.roll_number, password };
    }
    return { username: user.roll_number, password };
  });
}));

mobileAccessRouter.post('/guests/:guestId/checkout', endpoint(async req => {
  const hostel_id = await requireWardenHostel(req);
  const id = Number(req.params.guestId);
  if (!Number.isSafeInteger(id) || id < 1) throw errorWithStatus('Invalid guest stay.');
  return sequelize.transaction(async transaction => {
    const stay = await Guest.findOne({ where: { id, hostel_id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!stay || stay.status === 'cancelled') throw errorWithStatus('Guest stay not found in this hostel.', 404);
    if (stay.status !== 'checked_out') await stay.update({ status: 'checked_out',
      check_out_date: stay.check_out_date && stay.check_out_date < new Date() ? stay.check_out_date : new Date() }, { transaction });
    return { id, status: stay.status };
  });
}));

staffMobileRouter.use(authorize(['staff']));
staffMobileRouter.get('/attendance/access', endpoint(async req => {
  const grant = await getStaffAttendanceGrant(req.user);
  return { active: Boolean(grant), date: getTimeZoneDateString(), expires_at: grant?.expires_at ?? null };
}));
async function requireAttendanceGrant(req, res, next) {
  try {
    if (!await getStaffAttendanceGrant(req.user)) return res.status(403).json({ code: 'ATTENDANCE_ASSIGNMENT_ENDED', message: 'Your attendance assignment is not active.' });
    req.staffAttendance = true;
    next();
  } catch (error) {
    console.error('Staff attendance permission lookup failed:', error.name);
    res.status(503).json({ message: 'Attendance access is unavailable. Try again.' });
  }
}
staffMobileRouter.get('/attendance/roster', requireAttendanceGrant, getAttendanceRoster);
staffMobileRouter.get('/attendance', requireAttendanceGrant, getAttendance);
staffMobileRouter.post('/attendance', requireAttendanceGrant, bulkMarkAttendance);

guestMobileRouter.use(authorize(['guest']));
guestMobileRouter.get('/attendance/session', getActiveGpsSession);
guestMobileRouter.get('/attendance/history', getGuestAttendanceHistory);
guestMobileRouter.post('/attendance/check-in', markGpsAttendance);
guestMobileRouter.get('/complaints', getMyComplaints);
guestMobileRouter.get('/complaints/:id', getComplaintById);
guestMobileRouter.post('/complaints/:id/reopen', reopenComplaint);
guestMobileRouter.post('/complaints', uploadComplaintPhotos, createComplaint);
guestMobileRouter.get('/complaints/:id/photos/:key', getComplaintPhoto);
