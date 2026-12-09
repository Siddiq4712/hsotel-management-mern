import express from 'express';
import { auth, authorize } from '../middleware/auth.js';
import {
  getLinkedStudents,
  getStudentDashboard,
  getStudentRequests,
  updateProfile,
  getParentNotifications,
  markNotificationRead,
  decideParentLeave,
  decideParentReduction,
} from '../controllers/parentController.js';
import { decideParentOutpass } from '../controllers/outpassController.js';
import { reductionDocument } from '../controllers/reductionController.js';
import { getLeaveDocument } from '../controllers/studentController.js';

const router = express.Router();

router.use(auth);
router.use(authorize(['parent']));

router.get('/students', getLinkedStudents);
router.get('/dashboard/:studentId', getStudentDashboard);
router.get('/requests/:studentId', getStudentRequests);
router.put('/profile', updateProfile);
router.put('/outpasses/:id/decision', decideParentOutpass);
router.put('/leaves/:id/decision', decideParentLeave);
router.get('/leave-requests/:id/document', getLeaveDocument);
router.put('/day-reduction-requests/:id/decision', decideParentReduction);
router.get('/day-reduction-requests/:id/document', reductionDocument);
router.get('/notifications', getParentNotifications);
router.put('/notifications/:id/read', markNotificationRead);

export default router;
