import express from 'express';
import { auth, authorize } from '../middleware/auth.js';
import {
  getLinkedStudents,
  getStudentDashboard,
  getStudentRequests,
  updateProfile,
  getParentNotifications,
  markNotificationRead,
  decideParentReduction,
} from '../controllers/parentController.js';
import { decideParentOutpass } from '../controllers/outpassController.js';
import { reductionDocument } from '../controllers/reductionController.js';

const router = express.Router();

router.use(auth);
router.use(authorize(['parent']));

router.get('/students', getLinkedStudents);
router.get('/dashboard/:studentId', getStudentDashboard);
router.get('/requests/:studentId', getStudentRequests);
router.put('/profile', updateProfile);
router.put('/outpasses/:id/decision', decideParentOutpass);
router.put('/day-reduction-requests/:id/decision', decideParentReduction);
router.get('/day-reduction-requests/:id/document', reductionDocument);
router.get('/notifications', getParentNotifications);
router.put('/notifications/:id/read', markNotificationRead);

export default router;
