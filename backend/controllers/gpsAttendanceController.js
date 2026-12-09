import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { GPSAttendance, GPSAttendanceClaim, GPSAttendanceSession } from '../models/index.js';
import { getTimeZoneDateString } from '../utils/dateUtils.js';
import { getActiveGuestStay } from '../services/mobileAccess.js';

const getLocalDateString = () => getTimeZoneDateString();

// Helper function remains local to the file
const getDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371000;
  const toRad = v => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
    Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const markGpsAttendance = async (req, res) => {
  const { latitude, longitude, session = 'EVENING' } = req.body || {};
  const { hostel_id, userId } = req.user;
  if (!hostel_id) return res.status(400).json({ message: 'Hostel binding missing on your account.' });
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    return res.status(400).json({ message: 'Valid latitude and longitude are required.' });
  }
  const sessionType = typeof session === 'string' ? session.toUpperCase() : null;
  if (!['MORNING', 'EVENING', 'NIGHT'].includes(sessionType)) return res.status(400).json({ message: 'Invalid attendance session.' });

  try {
    const result = await sequelize.transaction(async transaction => {
      const now = new Date();
      const active = await GPSAttendanceSession.findOne({
        where: { hostel_id, session: sessionType, attendance_date: getLocalDateString(), is_active: true,
          start_time: { [Op.lte]: now }, end_time: { [Op.gt]: now } },
        transaction, lock: transaction.LOCK.UPDATE
      });
      if (!active || active.end_time <= new Date()) return null;
      const guest = req.user.role === 'guest';
      if (guest && !await getActiveGuestStay(userId, hostel_id, transaction)) return { status: 'ENDED' };
      const where = { session_id: active.id, user_id: userId };
      const claim = await GPSAttendanceClaim.findOne({ where, transaction });
      if (claim?.verified_by && (guest || claim.submitted_at >= active.start_time)) return { status: 'P', message: 'Attendance confirmed by your warden.' };
      const distance = getDistance(active.geofence_lat, active.geofence_lng, latitude, longitude);
      await GPSAttendanceClaim.upsert({ ...where, latitude, longitude, distance, submitted_at: new Date(), verified_by: null }, { transaction });
      return { status: 'PENDING', message: 'Check-in submitted. Your warden must verify your presence.' };
    });
    if (!result) return res.status(404).json({ message: 'No active attendance session' });
    if (result.status === 'ENDED') return res.status(401).json({ code: 'GUEST_STAY_ENDED', message: 'Your guest stay is no longer active.' });
    return res.status(result.status === 'PENDING' ? 202 : 200).json(result);
  } catch (error) {
    console.error('GPS check-in failed:', error.name);
    return res.status(500).json({ message: 'Unable to submit your check-in.' });
  }
};

export const getTodaySummary = async (req, res) => {
  const today = getLocalDateString();

  try {
    const totalAttendance = await GPSAttendance.count({
      where: { attendance_date: today }
    });

    res.json({
      date: today,
      total_attendance: totalAttendance,
      message: "Today's GPS attendance summary"
    });
  } catch (error) {
    console.error('Error fetching attendance summary:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};
