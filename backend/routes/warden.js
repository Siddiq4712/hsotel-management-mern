import { uploadReductionDocument, reductionDocument, reviseReduction, decideReduction } from '../controllers/reductionController.js';
import { getLeaveDocument } from '../controllers/studentController.js';
import { getComplaintPhoto } from '../utils/complaintPhotos.js';
import express from 'express';
import { previewWardenRooms, createWardenRooms, deleteWardenRooms } from '../controllers/bulkRoomsController.js';
import { getAttendanceRoster, getStudentMonthlyAttendance } from '../controllers/attendanceController.js';
import { installAdminWorkspace } from '../middleware/adminWorkspace.js';
import {
  enrollStudent, getStudents, getAvailableRooms, allotRoom, getDashboardStats, getWardenRoomOccupancyDetails, getSessions,
  // Attendance Management
  markAttendance, getAttendance,
  // Leave Management
  getLeaveRequests, getPendingLeaves, approveLeave,
  // Complaint Management
  getComplaints, getPendingComplaints, updateComplaint,
  // Suspension Management
  createSuspension, getSuspensions, updateSuspension,
  // Holiday Management
  createHoliday, getHolidays, updateHoliday, deleteHoliday, bulkMarkAttendance,
  // Additional Collections
  createAdditionalCollection, getAdditionalCollections, updateAttendance,
  // Mess Bills
  generateMessBills, getMessBills, updateMessBillStatus,
  // Others
  getRoomOccupants, bulkMonthEndMandays, getLatestDailyRate,
  // Room Type Management
  createRoomTypeWarden, updateRoomTypeWarden, deleteRoomTypeWarden, getRoomTypesWarden,
  // Room Management
  createRoomWarden, updateRoomWarden, deleteRoomWarden, getRoomsWarden, getLayout, saveLayout,
  // Reductions & Rebates
  getDayReductionRequestsForWarden, updateDayReductionRequestStatusByWarden,
  getRoomRequestsWarden, decideRoomRequest, getRebates, updateRebateStatus, bulkEnrollStudents,
  getStudentSummaryForWarden, getStudentProfileRecords, updateGuardianLoginOverride, getErpSyncStatus, syncErpRecords,
  getTransferTargetHostels, getWardenBatchPreview, promoteWardenBatch, transferWardenBatch, vacateWardenStudents,
  getHostelAllocationPolicy, updateHostelAllocationPolicy,
  previewBulkAutoAllot, applyBulkAutoAllot,
  transferWardenStudentRoom, transferWardenStudentHostel
} from '../controllers/wardenController.js'; // Added .js extension

import { auth, authorize } from '../middleware/auth.js';
import { createRoomAvailabilityHandler } from '../controllers/roomAvailabilityController.js';
import { createRoomCategoryHandler } from '../controllers/roomCategoryController.js';
import { getHostelId as getWardenHostelId } from '../controllers/wardenController.js';

const setWardenRoomAvailability = createRoomAvailabilityHandler(req => getWardenHostelId(req.user) || undefined); // Added .js extension

const router = express.Router();
installAdminWorkspace(router, 'warden');

// Apply auth and base authorize to all routes in this file
router.use(auth);
router.use(authorize(['warden']));

/* ---------- DASHBOARD & SESSIONS ---------- */
router.get('/dashboard-stats', getDashboardStats);
router.get('/room-occupancy', getWardenRoomOccupancyDetails);
router.get('/erp-sync-status', getErpSyncStatus);
router.post('/erp-sync-now', syncErpRecords);
router.get('/sessions', authorize(['warden', 'mess']), getSessions);

/* ---------- STUDENT MANAGEMENT ---------- */
router.post('/students', authorize(['warden', 'mess']), enrollStudent);
router.get('/students', authorize(['warden', 'mess']), getStudents);
router.get('/students/:student_id/summary', authorize(['warden', 'admin']), getStudentSummaryForWarden);
router.get('/students/:student_id/profile-records', getStudentProfileRecords);
router.put('/students/:student_id/guardians/:relation_id/login-override', updateGuardianLoginOverride);
router.get('/students/:student_id/monthly-attendance', getStudentMonthlyAttendance);
router.post('/students/bulk-import', bulkEnrollStudents);
router.post('/students/vacate', vacateWardenStudents);
router.post('/students/:id/transfer-room', transferWardenStudentRoom);
router.post('/students/:id/transfer-hostel', transferWardenStudentHostel);

/* ---------- BATCH TRANSFER (WARDEN) ---------- */
router.get('/hostels', getTransferTargetHostels);
router.get('/batches/transfer-preview', getWardenBatchPreview);
router.post('/batches/:id/transfer', transferWardenBatch);
router.post('/batches/:id/promote', promoteWardenBatch);

/* ---------- ROOM MANAGEMENT ---------- */
router.get('/allocation-policy', getHostelAllocationPolicy);
router.put('/allocation-policy', updateHostelAllocationPolicy);
router.get('/available-rooms', getAvailableRooms);
router.post('/room-allotment', allotRoom);
router.post('/rooms/auto-allot/preview', previewBulkAutoAllot);
router.post('/rooms/auto-allot', applyBulkAutoAllot);
router.get('/rooms/:id/occupants', getRoomOccupants);

/* ---------- ATTENDANCE MANAGEMENT ---------- */
router.get('/attendance/roster', getAttendanceRoster);
router.post('/attendance', markAttendance);
router.post('/attendance/bulk', bulkMarkAttendance);
router.post('/attendance/bulks', bulkMonthEndMandays); 
router.get('/attendance', getAttendance);
router.put('/attendance/:id', updateAttendance);

/* ---------- LEAVE MANAGEMENT ---------- */
router.get('/leave-requests', getLeaveRequests);
router.get('/leave-requests/pending', getPendingLeaves);
router.get('/leave-requests/:id/document', getLeaveDocument);
router.put('/leave-requests/:id/approve', approveLeave);
router.put('/leave-requests/:id/status', approveLeave);

/* ---------- COMPLAINT MANAGEMENT ---------- */
router.get('/complaints', getComplaints);
router.get('/complaints/pending', getPendingComplaints);
router.get('/complaints/:id/photos/:key', getComplaintPhoto);
router.put('/complaints/:id', updateComplaint);
router.put('/complaints/:id/status', updateComplaint);

/* ---------- SUSPENSION MANAGEMENT ---------- */
router.post('/suspensions', createSuspension);
router.get('/suspensions', getSuspensions);
router.put('/suspensions/:id', updateSuspension);

/* ---------- HOLIDAY MANAGEMENT ---------- */
router.post('/holidays', createHoliday);
router.get('/holidays', getHolidays);
router.put('/holidays/:id', updateHoliday);
router.delete('/holidays/:id', deleteHoliday);

/* ---------- DAILY RATE & COLLECTIONS ---------- */
router.get('/daily-rate/latest', getLatestDailyRate);
router.post('/additional-collections', createAdditionalCollection);
router.get('/additional-collections', getAdditionalCollections);

/* ---------- MESS BILLS ---------- */
router.post('/mess-bills/generate', generateMessBills);
router.get('/mess-bills', getMessBills);
router.put('/mess-bills/:id/status', updateMessBillStatus);

/* ---------- ROOM TYPE & ROOM CRUD (WARDEN) ---------- */
router.post('/room-types', createRoomTypeWarden);
router.get('/room-types', getRoomTypesWarden);
router.put('/room-types/:id', updateRoomTypeWarden);
router.delete('/room-types/:id', deleteRoomTypeWarden);

router.post('/rooms', createRoomWarden);
router.post('/rooms/bulk-preview', previewWardenRooms);
router.post('/rooms/bulk', createWardenRooms);
router.post('/rooms/bulk-delete', deleteWardenRooms);
router.get('/rooms', getRoomsWarden);
router.put('/rooms/:id', updateRoomWarden);
router.post('/rooms/bulk-category', createRoomCategoryHandler(req => getWardenHostelId(req.user) || undefined));
router.post('/rooms/:id/availability', setWardenRoomAvailability);
router.delete('/rooms/:id', deleteRoomWarden);

/* ---------- LAYOUT & REQUESTS ---------- */
router.get('/layout', getLayout);
router.post('/layout', saveLayout);

router.get('/room-requests', getRoomRequestsWarden);
router.put('/room-requests/:id', decideRoomRequest);

router.get('/day-reduction-requests/:id/document', reductionDocument);
router.get('/day-reduction-requests', getDayReductionRequestsForWarden);
router.put('/day-reduction-requests/:id/status', updateDayReductionRequestStatusByWarden); 

router.get('/rebates', getRebates);
router.put('/rebates/:id/status', updateRebateStatus);

export default router;
