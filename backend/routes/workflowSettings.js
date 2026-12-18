import express from 'express';
import { auth } from '../middleware/auth.js';
import { getMyHostelWorkflowSettings, listExitPolicyScopes, getExitPolicy, previewExitPolicy, publishExitPolicy } from '../controllers/workflowSettingsController.js';

const router = express.Router();

router.use(auth);
router.get('/my-hostel', getMyHostelWorkflowSettings);
router.get('/exit-policy', listExitPolicyScopes);
router.get('/exit-policy/:id/:scope', getExitPolicy);
router.post('/exit-policy/:id/:scope/preview', previewExitPolicy);
router.put('/exit-policy/:id/:scope', publishExitPolicy);

export default router;
