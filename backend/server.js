import { ensureMobileWorkflowSchema } from './services/mobileWorkflowSchema.js';
import permissionRoutes from './routes/permissions.js';
import { ensurePermissionPolicy } from './services/permissions.js';
import { ensureOversightSchema } from './services/oversightAssignments.js';
import oversightRoutes from './routes/oversight.js';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import 'dotenv/config';
import { Op } from 'sequelize';

import session from 'express-session';
import passport from './config/passport.js';
import sequelize from './config/database.js';
import { User, Role, initAssociations } from './models/index.js';
import * as models from './models/index.js';
import { installActivityRecorder } from './services/activityRecorder.js';
import { reconcileInterruptedActivities } from './services/activityContext.js';
import { ensureReductionSchema } from './services/reductionSchema.js';
import { ensureComplaintSchema } from './services/complaintSchema.js';
import { ensureMenuPlanningSchema } from './services/menuPlanningSchema.js';
import { ensureInventorySchema } from './services/inventorySchema.js';
import { ensureAdditionalFoodSchema } from './services/additionalFoodSchema.js';
import { ensureBatchSchema } from './services/batchSchema.js';
import { ensureAutoAllocationSchema } from './services/autoAllocationSchema.js';
import { ensureResidentSchema } from './services/residentSchema.js';
import { ensureWorkflowSchema } from './services/workflowSchema.js';
import { ensureExitRequestSchema } from './models/exitRequest.js';
import { ensureAdmissionSchema } from './services/admissionSchema.js';
import { ensureRoomTemplateSchema } from './services/roomTemplateSchema.js';
import { configureUserTable } from './services/userTable.js';

import authRoutes from './routes/auth.js';
import { guestMobileRouter, mobileAccessRouter, staffMobileRouter } from './routes/mobileAccess.js';
import adminRoutes from './routes/admin.js';
import wardenRoutes from './routes/warden.js';
import exitNotices from './routes/exitNotices.js';
import { processTutorMail } from './services/exitTutorMail.js';
import { processExitNoticeDeliveries } from './services/exitNotices.js';
import exitMovement from './routes/exitMovement.js';
import exitApprovals from './routes/exitApprovals.js';
import { migratePending } from './services/exitApprovals.js';
import studentRoutes from './routes/student.js';
import messRoutes from './routes/mess.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import outpassRoutes from './routes/outpass.js';
import parentRoutes from './routes/parent.js';
import tutorRoutes from './routes/tutor.js';
import workflowSettingsRoutes from './routes/workflowSettings.js';
import workflowPublicRoutes from './routes/workflowPublic.js';
import chatRoutes from './routes/chat.js';
import notificationRoutes from './routes/notifications.js';
import menuPlanningRoutes from './routes/menuPlanning.js';
import hostelInformationRoutes from './routes/hostelInformation.js';
import inventoryRoutes from './routes/inventories.js';
import androidUpdateRoutes from './routes/androidUpdates.js';

import { verifyEmailConnection } from './utils/emailUtils.js';

const app = express();

/* =======================
   MIDDLEWARE
======================= */
app.use(cors());
app.use('/api/android-updates', androidUpdateRoutes);
app.use('/api/admin/monthly-attendance', express.json({ limit: '1mb' }));
app.use(express.json());

/* =======================
   SESSION & PASSPORT
======================= */
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'your-session-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: false // set true only in HTTPS
    }
  })
);

app.use(passport.initialize());
app.use(passport.session());

/* =======================
   ROUTES
======================= */
app.use('/api/auth', authRoutes);
app.use('/api/mobile-access', mobileAccessRouter);
app.use('/api/staff', staffMobileRouter);
app.use('/api/guest', guestMobileRouter);
app.use('/api/permissions', permissionRoutes);
app.use('/api/oversight', oversightRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/warden', wardenRoutes);
app.use('/api/exit-notices', exitNotices);
app.use('/api/exit-movement', exitMovement);
app.use('/api/exit-approvals', exitApprovals);
app.use('/api/student', studentRoutes);
app.use('/api/mess', messRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/outpass', outpassRoutes);
app.use('/api/parent', parentRoutes);
app.use('/api/tutor', tutorRoutes);
app.use('/api/workflow-settings', workflowSettingsRoutes);
app.use('/api/workflow', workflowPublicRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/menu-planning', menuPlanningRoutes);
app.use('/api/hostel-information', hostelInformationRoutes);
app.use('/api/inventories', inventoryRoutes);

/* =======================
   CREATE DEFAULT ADMIN
======================= */
const createDefaultAdmin = async () => {
  try {
    const requiredRoles = ['Admin', 'Warden', 'Student', 'Mess', 'Parent', 'Tutor', 'Security', 'Staff', 'Guest'];
    for (const name of requiredRoles) {
      const existing = await Role.findOne({
        where: { roleName: { [Op.in]: [name, name.toLowerCase()] } }
      });
      if (!existing) {
        await Role.create({ roleName: name, status: 'Active' });
        console.log(` Created '${name}' role`);
      }
    }

    const adminRole = await Role.findOne({
      where: { roleName: { [Op.in]: ['Admin', 'admin'] } }
    });

    const adminExists = await User.findOne({
      where: { roleId: adminRole.roleId }
    });

    if (!adminExists) {
      const hashedPassword = await bcrypt.hash('admin123', 10);

      await User.create({
        userName: 'admin',
        userMail: 'admin@example.com',
        password: hashedPassword,
        roleId: adminRole.roleId,
        resident_type: 'admin',
        status: 'Active'
      });

      console.log(' Default admin created (admin / admin123)');
    }
  } catch (error) {
    console.error(' Admin/Roles seeding error:', error);
  }
};

/* =======================
   DATABASE SYNC (FIXED)
======================= */
const PORT = process.env.PORT || 5001;

configureUserTable(sequelize)
  .then(() => {
    initAssociations();
    installActivityRecorder(models);
    return ensureReductionSchema(sequelize);
  })
  .then(() => ensureComplaintSchema(sequelize))
  .then(() => ensureResidentSchema(sequelize))
  .then(() => ensureWorkflowSchema(sequelize))
  .then(() => ensureAdmissionSchema(sequelize))
  .then(() => sequelize.sync())
  .then(() => ensureMobileWorkflowSchema(sequelize))
  .then(() => ensureExitRequestSchema())
  .then(() => migratePending())
  .then(() => ensurePermissionPolicy())
  .then(() => ensureOversightSchema())
  .then(() => ensureRoomTemplateSchema(sequelize))
  .then(() => ensureBatchSchema())
  .then(() => ensureAutoAllocationSchema())
  .then(() => ensureAdditionalFoodSchema())
  .then(() => ensureInventorySchema())
  .then(() => ensureMenuPlanningSchema())
  // .sync({alter : true})
  .then(async () => {
    console.log(' Database synced successfully');
    await reconcileInterruptedActivities();

    // Email check (optional)
    try {
      await verifyEmailConnection();
      console.log(' Email service connected');
    } catch (e) {
      console.error(' Email service check failed');
    }

    await createDefaultAdmin();

    const dispatchNotices = () => processExitNoticeDeliveries().catch(error=>console.error('Exit notice queue:',error.name));
    const dispatchTutor = () => processTutorMail().catch(error=>console.error('Tutor email queue:',error.name));
    dispatchTutor();
    setInterval(dispatchTutor,30000).unref();
    dispatchNotices();
    setInterval(dispatchNotices,30000).unref();
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Database sync failed:', err);
  });
