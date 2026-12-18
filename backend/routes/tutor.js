import express from 'express';
import { auth, authorize } from '../middleware/auth.js';
import { decideTutorRequest, getTutorDashboard } from '../controllers/tutorController.js';
import { reductionDocument } from '../controllers/reductionController.js';

const router = express.Router();

router.use(auth);
router.use(authorize(['tutor']));

router.get('/dashboard', getTutorDashboard);
router.put('/requests/:entityType/:id/decision', decideTutorRequest);
router.get('/day-reduction-requests/:id/document', reductionDocument);

export default router;
