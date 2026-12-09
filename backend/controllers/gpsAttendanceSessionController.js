import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { GPSAttendanceSession, GPSAttendance, GPSAttendanceClaim, Guest, User, Role } from '../models/index.js';
import { getTimeZoneDateString } from '../utils/dateUtils.js';
import { GuestMobileAccount } from '../models/mobileAccess.js';
import { getActiveGuestStay, isActiveGuestStay, isBrowserRequest } from '../services/mobileAccess.js';
import { normalizeRole } from '../../shared/roles.js';

const getTodayDate = () => getTimeZoneDateString();
const effectiveHostel = req => req.staffWorkspace?.hostel?.id || req.user.hostel_id;

const normalizeSessionType = (value) => {
  const v = String(value || '').trim().toUpperCase();
  if (['MORNING', 'EVENING', 'NIGHT'].includes(v)) return v;
  return 'EVENING';
};

const getStudentRoleIds = async () => {
  const roles = await Role.findAll({
    where: {
      [Op.or]: [
        { roleName: { [Op.like]: 'student' } },
        { roleName: { [Op.like]: 'lapc' } }
      ]
    },
    attributes: ['roleId']
  });

  return roles
    .map((role) => Number(role.roleId))
    .filter((roleId) => Number.isFinite(roleId));
};

const markAbsenteesForSession = async (session, transaction) => {
  const studentRoleIds = await getStudentRoleIds();
  if (!studentRoleIds.length) return;

  const students = await User.findAll({
    where: {
      roleId: { [Op.in]: studentRoleIds },
      hostel_id: session.hostel_id,
      status: true
    },
    attributes: ['userId'], transaction
  });

  const existingRecords = await GPSAttendance.findAll({
    where: {
      user_id: { [Op.in]: students.map(student => student.userId) },
      attendance_date: session.attendance_date,
      session: session.session
    },
    attributes: ['user_id'], transaction
  });

  const existingSet = new Set(existingRecords.map((r) => r.user_id));
  const absentees = students
    .filter((s) => !existingSet.has(s.userId))
    .map((s) => ({
      user_id: s.userId,
      hostel_id: session.hostel_id,
      attendance_date: session.attendance_date,
      session: session.session,
      latitude: session.geofence_lat,
      longitude: session.geofence_lng,
      distance: Number(session.geofence_radius_m) + 1,
      status: 'A',
      device_id: 'SYSTEM',
      marked_at: new Date()
    }));

  if (absentees.length) {
    await GPSAttendance.bulkCreate(absentees, { transaction });
  }
};

const resolveActiveSession = async (hostel_id, sessionType) => {
  const now = new Date();
  const session = await GPSAttendanceSession.findOne({
    where: {
      hostel_id,
      session: sessionType,
      attendance_date: getTodayDate(),
      is_active: true,
      start_time: { [Op.lte]: now },
      end_time: { [Op.gte]: now }
    },
    order: [['start_time', 'DESC']]
  });

  return session;
};

export const startGpsSession = async (req, res) => {
  try {
    const hostel_id = effectiveHostel(req);
    if (!hostel_id) {
      return res.status(400).json({ message: 'Hostel binding missing on your account.' });
    }

    const sessionType = normalizeSessionType(req.body.session);
    const durationMinutes = Number(req.body.duration_minutes || 30);
    const geofence_lat = Number(req.body.geofence_lat);
    const geofence_lng = Number(req.body.geofence_lng);
    const geofence_radius_m = Number(req.body.geofence_radius_m || 150);

    if (!Number.isFinite(geofence_lat) || Math.abs(geofence_lat) > 90 || !Number.isFinite(geofence_lng) || Math.abs(geofence_lng) > 180) {
      return res.status(400).json({ message: 'Geofence center (lat/lng) is required.' });
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      return res.status(400).json({ message: 'Duration must be greater than 0.' });
    }
    if (!Number.isFinite(geofence_radius_m) || geofence_radius_m <= 0) {
      return res.status(400).json({ message: 'Radius must be greater than 0.' });
    }

    const active = await resolveActiveSession(hostel_id, sessionType);
    if (active) {
      return res.status(409).json({
        message: 'An attendance session is already active.',
        session: active
      });
    }

    const existing = await GPSAttendanceSession.findOne({
      where: {
        hostel_id,
        session: sessionType,
        attendance_date: getTodayDate()
      }
    });

    const now = new Date();
    const end_time = new Date(now.getTime() + durationMinutes * 60 * 1000);

    let session;
    if (existing) {
      // Re-open today's session instead of throwing "already created"
      existing.start_time = now;
      existing.end_time = end_time;
      existing.is_active = true;
      existing.closed_at = null;
      existing.geofence_lat = geofence_lat;
      existing.geofence_lng = geofence_lng;
      existing.geofence_radius_m = geofence_radius_m;
      existing.created_by = req.user?.userId || req.user?.id;
      await existing.save();
      session = existing;
    } else {
      session = await GPSAttendanceSession.create({
        hostel_id,
        attendance_date: getTodayDate(),
        session: sessionType,
        start_time: now,
        end_time,
        is_active: true,
        geofence_lat,
        geofence_lng,
        geofence_radius_m,
        created_by: req.user?.userId || req.user?.id
      });
    }

    return res.json({
      message: 'GPS attendance session started',
      session,
      server_time: now
    });
  } catch (error) {
    console.error('Start GPS session error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const getActiveGpsSession = async (req, res) => {
  try {
    const hostel_id = effectiveHostel(req);
    if (!hostel_id) {
      return res.status(400).json({ message: 'Hostel binding missing on your account.' });
    }

    const sessionType = normalizeSessionType(req.query.session);
    const now = new Date();

    const session = await GPSAttendanceSession.findOne({
      where: {
        hostel_id,
        session: sessionType,
        attendance_date: getTodayDate(),
        is_active: true
      },
      order: [['start_time', 'DESC']]
    });

    if (session && now >= session.end_time) {
      await sequelize.transaction(async transaction => {
        const current = await GPSAttendanceSession.findByPk(session.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (current?.is_active && current.end_time <= new Date()) await finishGpsSession(current, transaction);
      });
    }
    if (!session || now >= session.end_time) {
      return res.json({ active: false, session: null, server_time: now });
    }
    if (['warden', 'admin'].includes(req.user.role)) return res.json({ active: true, session, server_time: now });
    const claimDate = req.user.role === 'guest'
      ? { [Op.or]: [{ verified_by: { [Op.ne]: null } }, { submitted_at: { [Op.gte]: session.start_time } }] }
      : { submitted_at: { [Op.gte]: session.start_time } };
    const claim = await GPSAttendanceClaim.findOne({ where: { session_id: session.id, user_id: req.user.userId, ...claimDate } });
    return res.json({ active: true, server_time: now, session: {
      id: session.id, end_time: session.end_time,
      check_in_status: claim ? (claim.verified_by ? 'P' : 'PENDING') : null,
    } });
  } catch (error) {
    console.error('Get GPS session error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

async function finishGpsSession(session, transaction) {
  await session.update({ is_active: false, closed_at: new Date() }, { transaction });
  await markAbsenteesForSession(session, transaction);
}

export const closeGpsSession = async (req, res) => {
  try {
    const hostel_id = effectiveHostel(req);
    if (!hostel_id) return res.status(403).json({ message: 'Hostel binding missing.' });
    const session = await sequelize.transaction(async transaction => {
      const current = await GPSAttendanceSession.findOne({ where: { id: req.params.id, hostel_id },
        transaction, lock: transaction.LOCK.UPDATE });
      if (current?.is_active) await finishGpsSession(current, transaction);
      return current;
    });
    if (!session) return res.status(404).json({ message: 'Session not found' });

    return res.json({ message: 'Session closed', session });
  } catch (error) {
    console.error('Close GPS session error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export const confirmGpsAttendance = async (req, res) => {
  const hostel_id = effectiveHostel(req);
  const userId = req.body?.student_id;
  const guest = req.body?.resident_type === 'guest';
  if (!hostel_id) return res.status(403).json({ message: 'Hostel binding missing.' });
  if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(400).json({ message: 'Invalid check-in account.' });
  if (guest && (req.user.role !== 'warden' || isBrowserRequest(req))) return res.status(403).json({ message: 'Verify guests in the warden mobile app.' });
  try {
    const roles = guest ? [] : await getStudentRoleIds();
    const confirmed = await sequelize.transaction(async transaction => {
      const session = await GPSAttendanceSession.findOne({ where: { id: req.params.id, hostel_id },
        transaction, lock: transaction.LOCK.UPDATE });
      const now = new Date();
      if (!session?.is_active || now < session.start_time || now >= session.end_time) return false;
      if (guest && !await getActiveGuestStay(userId, hostel_id, transaction)) return false;
      const account = await User.findOne({ where: { userId, hostel_id, status: true, ...(guest ? {} : { roleId: { [Op.in]: roles } }) },
        attributes: guest ? ['userId', 'roleId'] : ['userId'], transaction, lock: transaction.LOCK.UPDATE });
      if (!account || (guest && normalizeRole((await Role.findByPk(account.roleId, { transaction }))?.roleName) !== 'guest')) return false;
      const claim = await GPSAttendanceClaim.findOne({ where: { session_id: session.id, user_id: userId,
        ...(guest ? {} : { submitted_at: { [Op.gte]: session.start_time } }) }, transaction });
      if (!claim) return false;
      if (claim.verified_by && (guest || claim.submitted_at >= session.start_time)) return true;
      if (claim.submitted_at < session.start_time) return false;

      if (guest) {
        await claim.update({ verified_by: req.user.userId }, { transaction });
        return true;
      }

      const where = { user_id: userId, attendance_date: session.attendance_date, session: session.session };
      const attendance = await GPSAttendance.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
      if (attendance && Number(attendance.hostel_id) !== Number(hostel_id)) return false;
      const values = { ...where, hostel_id, latitude: claim.latitude, longitude: claim.longitude,
        distance: claim.distance, status: 'P', device_id: 'WARDEN', marked_at: now };
      if (attendance) await attendance.update(values, { transaction });
      else await GPSAttendance.create(values, { transaction });
      await claim.update({ verified_by: req.user.userId }, { transaction });
      return true;
    });
    if (!confirmed) return res.status(409).json({ message: 'No eligible check-in for this active hostel session.' });
    return res.json({ status: 'P', message: 'Attendance confirmed.' });
  } catch (error) {
    console.error('GPS confirmation failed:', error.name);
    return res.status(500).json({ message: 'Unable to confirm attendance.' });
  }
};

export const getGpsSessionSummary = async (req, res) => {
  try {
    const hostel_id = effectiveHostel(req);
    if (!hostel_id) return res.status(403).json({ message: 'Hostel binding missing.' });
    const session = await GPSAttendanceSession.findOne({ where: { id: req.params.id, hostel_id } });

    if (!session) return res.status(404).json({ message: 'Session not found' });

    const studentRoleIds = await getStudentRoleIds();
    const students = await User.findAll({
      where: {
        roleId: { [Op.in]: studentRoleIds },
        hostel_id: session.hostel_id,
        status: true
      },
      attributes: ['userId', 'userName', 'roll_number']
    });

    const records = await GPSAttendance.findAll({
      where: {
        hostel_id: session.hostel_id,
        attendance_date: session.attendance_date,
        session: session.session
      }
    });

    const recordMap = new Map(records.map((r) => [r.user_id, r]));
    const now = new Date();
    const isClosed = !session.is_active || now > session.end_time;
    const claims = isClosed ? [] : await GPSAttendanceClaim.findAll({
      where: { session_id: session.id, submitted_at: { [Op.gte]: session.start_time }, verified_by: null }
    });
    const claimsByUser = new Map(claims.map(claim => [claim.user_id, claim]));

    const summary = students.map((student) => {
      const record = recordMap.get(student.userId);
      const claim = claimsByUser.get(student.userId);
      const status = record?.status === 'P' ? 'P' : claim ? 'CHECKED_IN' : record?.status || (isClosed ? 'A' : 'PENDING');
      return {
        id: student.userId,
        userName: student.userName,
        roll_number: student.roll_number,
        status,
        marked_at: record?.marked_at || null,
        distance: status === 'CHECKED_IN' ? claim.distance : record?.status === 'P' ? record.distance : null
      };
    });

    if (req.query?.includeGuests === 'true' && req.user.role === 'warden' && !isBrowserRequest(req)) {
      const verified = await GPSAttendanceClaim.findAll({ where: { session_id: session.id, verified_by: { [Op.ne]: null } } });
      const guestClaims = [...claims, ...verified];
      const guestClaimsByUser = new Map(guestClaims.map(claim => [claim.user_id, claim]));
      const accounts = await GuestMobileAccount.findAll({ where: { user_id: [...guestClaimsByUser.keys()] } });
      const stays = await Guest.findAll({ where: { id: accounts.map(account => account.guest_id), hostel_id } });
      const staysById = new Map(stays.map(stay => [stay.id, stay]));
      for (const { user_id, guest_id } of accounts) {
        const stay = staysById.get(guest_id);
        const claim = guestClaimsByUser.get(user_id);
        if (!stay || (!claim.verified_by && !isActiveGuestStay(stay, hostel_id, now))) continue;
        summary.push({ id: user_id, userName: stay.name, roll_number: 'Guest', resident_type: 'guest',
          status: claim.verified_by ? 'P' : 'CHECKED_IN', marked_at: claim.submitted_at, distance: claim.distance });
      }
    }

    res.json({
      session,
      summary,
      server_time: now
    });
  } catch (error) {
    console.error('GPS session summary error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

export async function findGuestAttendanceHistory(userId, hostel_id) {
  const claims = await GPSAttendanceClaim.findAll({ where: { user_id: userId, verified_by: { [Op.ne]: null } },
    attributes: ['session_id'] });
  return GPSAttendanceSession.findAll({ where: { id: claims.map(claim => claim.session_id), hostel_id },
    attributes: ['id', 'attendance_date', 'session'], order: [['attendance_date', 'DESC'], ['start_time', 'DESC']] });
}

export async function getGuestAttendanceHistory(req, res) {
  try {
    const { userId, hostel_id } = req.user;
    res.json({ success: true, data: await findGuestAttendanceHistory(userId, hostel_id) });
  } catch (error) {
    console.error('Guest attendance history failed:', error.name);
    res.status(500).json({ message: 'Unable to load attendance history.' });
  }
}
