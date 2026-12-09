import express from 'express';
import { auth } from '../middleware/auth.js';
import { getMyHostelWorkflowSettings } from '../controllers/workflowSettingsController.js';

const router = express.Router();

router.use(auth);
router.get('/my-hostel', getMyHostelWorkflowSettings);

export default router;
