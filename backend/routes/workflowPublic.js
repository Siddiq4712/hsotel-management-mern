import express from 'express';
import { getEmailActionPage, postEmailAction } from '../controllers/workflowEmailActionController.js';

import checkoutEmail from './checkoutEmail.js';
const router = express.Router();
router.use(checkoutEmail);

router.get('/email-action', getEmailActionPage);
router.post('/email-action', express.urlencoded({ extended: false }), postEmailAction);

export default router;
