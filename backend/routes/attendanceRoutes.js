import express from 'express';
import { markGpsAttendance, getTodaySummary } from '../controllers/gpsAttendanceController.js';
import {
  startGpsSession,
  getActiveGpsSession,
  getGpsSessionSummary,
  closeGpsSession,
  confirmGpsAttendance
} from '../controllers/gpsAttendanceSessionController.js';
import { auth as protect, authorize } from '../middleware/auth.js';

const router = express.Router();

// Apply routes
router.post('/gps/mark', protect, authorize(['student']), markGpsAttendance);
router.get('/summary/today', protect, getTodaySummary); // all roles

// GPS session management (warden)
router.post('/gps/session/start', protect, authorize(['warden']), startGpsSession);
router.get('/gps/session/active', protect, getActiveGpsSession);
router.get('/gps/session/:id/summary', protect, authorize(['warden']), getGpsSessionSummary);
router.post('/gps/session/:id/close', protect, authorize(['warden']), closeGpsSession);
router.post('/gps/session/:id/confirm', protect, authorize(['warden']), confirmGpsAttendance);

export default router;
