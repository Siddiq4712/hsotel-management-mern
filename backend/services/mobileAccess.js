import { Guest, Hostel, Role, User } from '../models/index.js';
import { GuestMobileAccount, StaffAttendanceGrant } from '../models/mobileAccess.js';
import { normalizeRole } from '../../shared/roles.js';
import { errorWithStatus } from '../utils/reductionRules.js';

export const isMobileOnlyRole = role => ['staff', 'guest'].includes(role);

export function isBrowserRequest(req) {
  return Boolean(req.get('Origin') || req.get('Sec-Fetch-Mode'));
}

export function requireNativeRequest(req, res, next) {
  if (isBrowserRequest(req)) return res.status(403).json({ message: 'Open the NEC Hostel mobile app to continue.' });
  next();
}

export function allowedMobileAccountPath(role, originalUrl) {
  const path = originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '');
  return ['/api/auth/profile', '/api/auth/change-password', '/api/permissions/mine'].includes(path)
    || path.startsWith(`/api/${role}/`);
}

export function isActiveGuestStay(stay, hostelId, now = new Date()) {
  return Boolean(stay && Number(stay.hostel_id) === Number(hostelId)
    && stay.status === 'checked_in' && stay.check_in_date && stay.check_out_date
    && new Date(stay.check_in_date) <= now && now < new Date(stay.check_out_date));
}

export async function getActiveGuestStay(userId, hostelId, transaction) {
  const account = await GuestMobileAccount.findOne({ where: { user_id: userId }, transaction });
  if (!account) return null;
  const stay = await Guest.findByPk(account.guest_id, { transaction, lock: transaction?.LOCK.UPDATE });
  return isActiveGuestStay(stay, hostelId) ? stay : null;
}

export function isActiveAttendanceGrant(grant, hostelId, now = new Date()) {
  return Boolean(grant && Number(grant.hostel_id) === Number(hostelId)
    && !grant.revoked_at && now < new Date(grant.expires_at));
}

export async function getStaffAttendanceGrant(user, transaction) {
  // The save transaction serializes with hostel reassignment and grant/revoke.
  const current = transaction ? await User.findByPk(user.userId, { transaction, lock: transaction.LOCK.UPDATE }) : user;
  if (!current?.status || !current.hostel_id) return null;
  if (transaction) {
    const role = await Role.findByPk(current.roleId, { transaction });
    if (normalizeRole(role?.roleName) !== 'staff') return null;
  }
  const grant = await StaffAttendanceGrant.findByPk(user.userId, { transaction, lock: transaction?.LOCK.UPDATE });
  if (!isActiveAttendanceGrant(grant, current.hostel_id)) return null;
  const hostel = await Hostel.findByPk(current.hostel_id, { attributes: ['is_active'], transaction });
  return hostel?.is_active ? grant : null;
}

export async function requireWardenHostel(req) {
  const hostelId = Number(req.user.hostel_id);
  if (req.user.role !== 'warden' || !hostelId || !await Hostel.findOne({ where: { id: hostelId, is_active: true } })) {
    throw errorWithStatus('An active warden hostel assignment is required.', 403);
  }
  return hostelId;
}
