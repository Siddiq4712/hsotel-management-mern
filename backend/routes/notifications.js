import express from 'express';
import { auth } from '../middleware/auth.js';
import {
  listNotifications,
  readNotification,
  readAllNotifications,
  getPushStatus,
  saveDeviceToken,
  removeDeviceToken,
} from '../controllers/notificationController.js';

const router=express.Router();
router.use(auth);
router.get('/',listNotifications);
router.get('/push-status',getPushStatus);
router.post('/device-token',saveDeviceToken);
router.delete('/device-token',removeDeviceToken);
router.patch('/read-all',readAllNotifications);
router.patch('/:id/read',readNotification);
export default router;
