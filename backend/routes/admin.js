import { listStaffWorkspaces } from '../services/staffWorkspace.js';
import { createRoomAvailabilityHandler } from '../controllers/roomAvailabilityController.js';
import { createRoomCategoryHandler } from '../controllers/roomCategoryController.js';
import { uploadReductionDocument, reductionDocument, reviseReduction, decideReduction } from '../controllers/reductionController.js';
import express from 'express';
import { previewAdminRooms, createAdminRooms, deleteAdminRooms } from '../controllers/bulkRoomsController.js';
import { getStaffAccess, updateStaffAccess } from '../controllers/staffAccessController.js';
import { getBatches, saveBatch, archiveBatch, previewAllocation, applyAllocation, assignHostelBatches } from '../controllers/batchController.js';
import { listActivities, getActivity, previewActivityReversal, applyActivityReversal, correctActivityRecord, deleteActivityRecord } from '../controllers/activityController.js';
import {
  // Hostel Management
  createHostel, getHostels, getHostelById, updateHostel, deleteHostel,

  // User Management
  createUser, getUsers, updateUser, deleteUser, getRoles, createRole,

  // Room Type Management
  createRoomType, getRoomTypes, updateRoomType, deleteRoomType,

  // Room Management
  createRoom, getRooms, updateRoom, deleteRoom,
  getAssignableStudents, assignRoomStudents, unassignRoomStudent,

  // Facility Type Management
  createFacilityType, getFacilityTypes, updateFacilityType, deleteFacilityType,

  // Facility Management
  createFacility, getFacilities, updateFacility, deleteFacility,

  // Maintenance Management
  createMaintenance, getMaintenance, updateMaintenance, deleteMaintenance,

  // Finance Management
  createIncomeType, getIncomeTypes, updateIncomeType, deleteIncomeType,
  createExpenseType, getExpenseTypes, updateExpenseType, deleteExpenseType,

  // Supplier Management
  createSupplier, getSuppliers, getSupplierById, updateSupplier, deleteSupplier,

  // UOM Management
  createUOM, getUOMs, updateUOM, deleteUOM,
  getDayReductionRequestsForAdmin,
  updateDayReductionRequestStatusByAdmin,

  updateHostelFeeSettings,

  // Dashboard
  getDashboardStats,
  getAdminChartData,
  getRoomOccupancyDetails,
} from '../controllers/adminController.js'; // Added .js extension

import { auth, authorize } from '../middleware/auth.js'; // Added .js extension
import { getMonthlyAttendanceRoster, previewMonthlyAttendance, importMonthlyAttendance, getMonthlyAttendanceImports } from '../controllers/monthlyAttendanceController.js';
import { resolveAdminReportHostel, getAdminMonthlyMessReport, getAdminDailyRateReport, getAdminAdditionalFoodReport,
  getAdminMessExpenseReport } from '../controllers/adminReportController.js';
import {
  getAdminHostelWorkflowSettings,
  getAdminWorkflowSettingsHistory,
  updateAdminHostelWorkflowSettings,
} from '../controllers/workflowSettingsController.js';

const router = express.Router();

// Apply auth and admin authorization to all routes
router.use(auth);
router.use(authorize(['admin']));
router.param('reportHostelId', resolveAdminReportHostel);
router.get('/reports/:reportHostelId/monthly-mess', getAdminMonthlyMessReport);
router.get('/reports/:reportHostelId/daily-rate', getAdminDailyRateReport);
router.get('/reports/:reportHostelId/mess-expenses', getAdminMessExpenseReport);
router.get('/reports/:reportHostelId/additional-food', getAdminAdditionalFoodReport);
router.get('/staff-access', getStaffAccess);
router.put('/staff-access/:id', updateStaffAccess);
router.get('/activities', listActivities);
router.get('/activities/:id', getActivity);
router.get('/activities/:id/reversal-preview', previewActivityReversal);
router.post('/activities/:id/revert', applyActivityReversal);
router.patch('/activities/:id/records/:changeId', correctActivityRecord);
router.delete('/activities/:id/records/:changeId', deleteActivityRecord);

router.get('/monthly-attendance/roster', getMonthlyAttendanceRoster);
router.get('/monthly-attendance/imports', getMonthlyAttendanceImports);
router.post('/monthly-attendance/preview', previewMonthlyAttendance);
router.post('/monthly-attendance/import', importMonthlyAttendance);

// Dashboard
router.get('/staff-workspaces', listStaffWorkspaces);
router.get('/dashboard-stats', getDashboardStats);
router.get('/room-occupancy', getRoomOccupancyDetails);
router.get('/chart-data', getAdminChartData);

// Hostel Management
router.post('/hostels', createHostel);
router.get('/hostels', getHostels);
router.get('/hostels/:id', getHostelById);
router.put('/hostels/:id', updateHostel);
router.delete('/hostels/:id', deleteHostel);

// User Management
router.get('/roles', getRoles);
router.post('/roles', createRole);
router.post('/users', createUser);
router.get('/users', getUsers);
router.put('/users/:id', updateUser);
router.delete('/users/:id', deleteUser);

// Room Type Management
router.post('/room-types', createRoomType);
router.get('/room-types', getRoomTypes);
router.put('/room-types/:id', updateRoomType);
router.delete('/room-types/:id', deleteRoomType);

// Room Management
router.post('/rooms', createRoom);
router.post('/rooms/bulk-preview', previewAdminRooms);
router.post('/rooms/bulk', createAdminRooms);
router.post('/rooms/bulk-delete', deleteAdminRooms);
router.get('/rooms/assignable-students', getAssignableStudents);
router.get('/rooms', getRooms);
router.post('/rooms/:id/assign', assignRoomStudents);
router.post('/rooms/:id/unassign', unassignRoomStudent);
router.put('/rooms/:id', updateRoom);
router.post('/rooms/bulk-category', createRoomCategoryHandler(() => null));
router.post('/rooms/:id/availability', createRoomAvailabilityHandler(() => null));
router.delete('/rooms/:id', deleteRoom);

// Session Management
router.post('/sessions', saveBatch);
router.get('/sessions', getBatches);
router.put('/sessions/:id', saveBatch);
router.delete('/sessions/:id', archiveBatch);
router.get('/batches/allocation-preview', previewAllocation);
router.post('/batches/allocate', applyAllocation);
router.put('/hostels/:id/batches', assignHostelBatches);

// Facility Type Management
router.post('/facility-types', createFacilityType);
router.get('/facility-types', getFacilityTypes);
router.put('/facility-types/:id', updateFacilityType);
router.delete('/facility-types/:id', deleteFacilityType);

// Facility Management
router.post('/facilities', createFacility);
router.get('/facilities', getFacilities);
router.put('/facilities/:id', updateFacility);
router.delete('/facilities/:id', deleteFacility);

// Maintenance Management
router.post('/maintenance', createMaintenance);
router.get('/maintenance', getMaintenance);
router.put('/maintenance/:id', updateMaintenance);
router.delete('/maintenance/:id', deleteMaintenance);

// Finance Management
router.post('/income-types', createIncomeType);
router.get('/income-types', getIncomeTypes);
router.put('/income-types/:id', updateIncomeType);
router.delete('/income-types/:id', deleteIncomeType);

router.post('/expense-types', createExpenseType);
router.get('/expense-types', getExpenseTypes);
router.put('/expense-types/:id', updateExpenseType);
router.delete('/expense-types/:id', deleteExpenseType);

// Supplier Management
router.post('/suppliers', createSupplier);
router.get('/suppliers', getSuppliers);
router.get('/suppliers/:id', getSupplierById);
router.put('/suppliers/:id', updateSupplier);
router.delete('/suppliers/:id', deleteSupplier);

// UOM Management
router.post('/uoms', createUOM);
router.get('/uoms', getUOMs);
router.put('/uoms/:id', updateUOM);
router.delete('/uoms/:id', deleteUOM);

// Day Reduction Requests
router.get('/day-reduction-requests/:id/document', reductionDocument);
router.get('/day-reduction-requests', getDayReductionRequestsForAdmin);
router.put('/day-reduction-requests/:id/status', updateDayReductionRequestStatusByAdmin);

// Fee & Workflow Settings
router.put('/hostels/:id/fee-settings', updateHostelFeeSettings);
router.get('/hostels/:id/workflow-settings', getAdminHostelWorkflowSettings);
router.put('/hostels/:id/workflow-settings', updateAdminHostelWorkflowSettings);
router.get('/hostels/:id/workflow-settings/history', getAdminWorkflowSettingsHistory);

export default router;
