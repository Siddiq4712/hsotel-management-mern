// src/services/api.js
import axios from 'axios';
import { requestEntryHostel } from './entryHostel';
import { requestReportFormat } from './reportFormat';

// Vite uses import.meta.env instead of process.env
const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5001/api';

const api = axios.create({
  baseURL: API_BASE_URL,
});

const workspaceChanged = () => new axios.CanceledError('Workspace changed. Run the action again in the current workspace.');

export const menuPlanningAPI = {
  hostels: () => api.get('/menu-planning/hostels'),
  metadata: hostel_id => api.get('/menu-planning/metadata', { params: { hostel_id } }),
  day: (hostel_id, date) => api.get(`/menu-planning/day/${date}`, { params: { hostel_id } }),
  publish: (hostel_id, data) => api.post('/menu-planning/plans', { ...data, hostel_id }),
  settings: (hostel_id, data) => api.put('/menu-planning/settings', { ...data, hostel_id }),
  override: (hostel_id, date, slot, data) => api.put(`/menu-planning/day/${date}/${slot}`, { ...data, hostel_id }),
  consume: (hostel_id, date, slot, data) => api.post(`/menu-planning/day/${date}/${slot}/consumption`, { ...data, hostel_id })
};

// Request interceptor to add token
api.interceptors.request.use(async (config) => {
  const workspace = sessionStorage.getItem('adminWorkspace');
  const staffId = sessionStorage.getItem('activeAdminStaffId');
  const staffScope = sessionStorage.getItem('activeAdminStaffScope');
  const selectedScope = sessionStorage.getItem('adminWorkspaceScope');
  const token = localStorage.getItem('token');
  const path = (config.url || '').split('?')[0];
  const catalogue = config.workspaceCatalogue && config.method === 'get' && path === '/inventories';
  const scopedRoute = !catalogue && /^\/(warden|mess|menu-planning|inventories)(?:\/|$)|^\/outpass\/(warden|approve|reject)(?:\/|$)/.test(path);
  if (config.responseType === 'blob' && /\/mess\/.*(report|export)/i.test(path) && !config.reportFormatConfirmed) {
    const format = await requestReportFormat({ title: 'Choose export format', formats: ['xlsx'] });
    if (!format) throw new axios.CanceledError('Report generation cancelled.');
    config.reportFormatConfirmed = true;
  }
  if ((scopedRoute && (workspace !== sessionStorage.getItem('adminWorkspace') || staffId !== sessionStorage.getItem('activeAdminStaffId')
      || staffScope !== sessionStorage.getItem('activeAdminStaffScope')
      || selectedScope !== sessionStorage.getItem('adminWorkspaceScope'))) || token !== localStorage.getItem('token')) {
    throw workspaceChanged();
  }
  if (config.entryHostelRetry && (config.adminScopeSnapshot !== selectedScope
      || (config.headers.get('X-Workspace') ?? null) !== workspace)) throw workspaceChanged();
  if (scopedRoute) config.adminScopeSnapshot = selectedScope;
  if (catalogue && workspace) config.headers['X-Workspace'] = 'admin';
  else if (['admin', 'warden', 'mess'].includes(workspace)) config.headers['X-Workspace'] = workspace;
  if (staffId && /^(warden|mess)$/.test(workspace) && scopedRoute) {
    config.headers['X-Staff-Workspace-Id'] = staffId;
    if (staffScope) config.headers['X-Staff-Workspace-Scope'] = staffScope;
  }
  if (selectedScope && /^(warden|mess)$/.test(workspace) && scopedRoute) {
    const { hostel, inventory, hostels } = JSON.parse(selectedScope);
    if (hostel) config.headers['X-Admin-Workspace-Hostel'] = hostel.id;
    if (inventory) config.headers['X-Admin-Workspace-Inventory'] = inventory.id;
    if ((['post', 'put', 'patch', 'delete'].includes(config.method) && path !== '/mess/consumption/monthly/preview')
      || path === '/mess/daily-charges/calculate') {
      const requestedHostel = config.headers.get('X-Entry-Hostel-Id') ||
        (!path.startsWith('/menu-planning/') && (config.data?.hostel_id || config.params?.hostel_id));
      const entryHostel = hostel || hostels?.find(row => Number(row.id) === Number(requestedHostel));
      const destination = [inventory && `${inventory.name} (inventory)`, entryHostel && `${entryHostel.name} (hostel)`]
        .filter(Boolean).join(', ');
      if (!window.confirm(`Apply these changes in ${destination}?`)) throw new axios.CanceledError('Changes cancelled.');
    }
  }
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const inventoryAPI = {
  policy: (id, date) => api.get(`/inventories/${id}/policy`, { params: { date } }),
  report: (id, params) => api.get(`/inventories/${id}/reports`, { params }),
  delete: id => api.delete(`/inventories/${id}`),
  list: options => api.get('/inventories', options),
  create: data => api.post('/inventories', data),
  update: (id, data) => api.put(`/inventories/${id}`, data),
};

// Response interceptor to handle errors
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (axios.isCancel(error)) throw error;
    if (error.response?.status === 409 && error.response?.data?.code === 'HOSTEL_REQUIRED' && !error.config?.entryHostelRetry) {
      const headers = error.config.headers;
      if ((headers.get('X-Staff-Workspace-Id') || headers.get('X-Admin-Workspace-Hostel'))) throw new Error('The selected staff workspace could not resolve this entry.');
      const scopeAtPrompt = sessionStorage.getItem('adminWorkspaceScope');
      const stillCurrent = () => !sessionStorage.getItem('activeAdminStaffId')
        && scopeAtPrompt === sessionStorage.getItem('adminWorkspaceScope')
        && (headers.get('X-Workspace') ?? null) === sessionStorage.getItem('adminWorkspace')
        && (headers.get('Authorization') ?? null) === (localStorage.getItem('token') ? `Bearer ${localStorage.getItem('token')}` : null);
      if (error.config.adminScopeSnapshot !== scopeAtPrompt || !stillCurrent()) throw workspaceChanged();
      const hostelId = await requestEntryHostel(error.response.data.hostels);
      if (!stillCurrent()) throw workspaceChanged();
      return api.request({ ...error.config, entryHostelRetry: true,
        headers: { ...error.config.headers, 'X-Entry-Hostel-Id': hostelId } });
    }
    if (error.response?.data?.code === 'STAFF_WORKSPACE_UNAVAILABLE'
        && (error.config?.headers.get('X-Admin-Workspace-Hostel') || error.config?.headers.get('X-Admin-Workspace-Inventory') || error.config?.headers.get('X-Staff-Workspace-Id') === sessionStorage.getItem('activeAdminStaffId'))) {
      window.dispatchEvent(new Event('staff-workspaces-changed'));
    }
    if (error.response?.data?.code === 'SCREEN_PERMISSION_DENIED') window.dispatchEvent(new Event('permissions-changed'));
    const status = error.response?.status;
    const backendMessage = String(error.response?.data?.message || '').toLowerCase();
    const requestUrl = String(error.config?.url || '');
    if (requestUrl === '/auth/login' || requestUrl.startsWith('/auth/google/') ||
        requestUrl === '/auth/complete-student-activation') throw error;
    const isTokenProblem =
      error.response?.data?.code === 'ACCOUNT_INACTIVE' ||
      error.response?.data?.code === 'SESSION_EXPIRED' ||
      backendMessage.includes('token') ||
      backendMessage.includes('unauthorized') ||
      backendMessage.includes('jwt') ||
      backendMessage.includes('please log in again');

    if (status === 401 && isTokenProblem) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
      return Promise.reject(new Error('Unauthorized: Please log in again'));
    }
    const message = error.response?.data?.message || error.message || 'An unexpected error occurred';
    if (requestUrl.startsWith('/oversight/') || requestUrl.startsWith('/outpass/') ||
        requestUrl.startsWith('/workflow-settings/exit-policy')) return Promise.reject(Object.assign(new Error(message), { status }));
    // Don't add "API Error:" prefix if it's just a 404 (Not Found)
    if (status === 404) {
      return Promise.reject(new Error(message));
    }
    return Promise.reject(new Error(`API Error: ${message}`));
  }
);

export const notificationAPI = {
  getNotifications: (params) => api.get('/notifications', {params}),
  markRead: (id) => api.patch(`/notifications/${id}/read`),
  markAllRead: (data) => api.patch('/notifications/read-all', data),
  getPushStatus: () => api.get('/notifications/push-status'),
  registerDeviceToken: (data) => api.post('/notifications/device-token', data),
  removeDeviceToken: (data, config = {}) => api.delete('/notifications/device-token', { ...config, data }),
};

// Auth API
export const authAPI = {
  login: (credentials) => api.post('/auth/login', credentials),
  getProfile: () => api.get('/auth/profile'),
  googleLogin: async () => {
    const { data: { verifier, challenge } } = await api.post('/auth/google/prepare');
    sessionStorage.setItem('googleLoginVerifier', verifier);
    window.location.href = `${API_BASE_URL}/auth/google?${new URLSearchParams({ challenge })}`;
  },
  googleExchange: (data) => api.post('/auth/google/exchange', data),
  changePassword: async (data) => {
    const response = await api.put('/auth/change-password', data);
    if (response.data.token) localStorage.setItem('token', response.data.token);
    return response;
  },
  completeStudentActivation: (data) => api.post('/auth/complete-student-activation', data),
  forgotPassword: (data) => api.post('/auth/forgot-password', data, { timeout: 60000 }),
  verifyPasswordOtp: (data) => api.post('/auth/verify-password-otp', data),
  resetPassword: (data) => api.post('/auth/reset-password', data),
};

// Admin API - Complete CRUD operations
export const adminAPI = {
  getStaffWorkspaces: () => api.get('/admin/staff-workspaces'),
  getStaffAccess: () => api.get('/admin/staff-access'),
  updateStaffAccess: (id, data) => api.put(`/admin/staff-access/${id}`, data),
  getActivities: (params) => api.get('/admin/activities', {params}),
  getActivity: (id, params) => api.get(`/admin/activities/${id}`, {params}),
  previewActivityReversal: (id) => api.get(`/admin/activities/${id}/reversal-preview`),
  revertActivity: (id, data) => api.post(`/admin/activities/${id}/revert`, data),
  correctActivityRecord: (id, changeId, data) => api.patch(`/admin/activities/${id}/records/${changeId}`, data),
  deleteActivityRecord: (id, changeId, data) => api.delete(`/admin/activities/${id}/records/${changeId}`, {data}),
  getMonthlyAttendanceRoster: (params) => api.get('/admin/monthly-attendance/roster', { params }),
  previewMonthlyAttendance: (data) => api.post('/admin/monthly-attendance/preview', data),
  importMonthlyAttendance: (data) => api.post('/admin/monthly-attendance/import', data),
  getMonthlyAttendanceImports: (params) => api.get('/admin/monthly-attendance/imports', { params }),
  getMessReport: (hostelId, kind, params) => api.get(`/admin/reports/${hostelId}/${kind}`, { params }),
  // Dashboard
  getDashboardStats: () => api.get('/admin/dashboard-stats'),
  getAdminChartData: () => api.get('/admin/chart-data'), // ADD THIS LINE

  getMonthlyExpensesChartData: (params) => api.get('/mess/chart-data/monthly-expenses', { params }),
  getItemStockChartData: () => api.get('/mess/chart-data/item-stock'),

  // Hostel Management - Complete CRUD
  createHostel: (data) => api.post('/admin/hostels', data),
  getHostels: (params) => api.get('/admin/hostels', { params }),
  getHostelById: (id) => api.get(`/admin/hostels/${id}`),
  updateHostel: (id, data) => api.put(`/admin/hostels/${id}`, data),
  deleteHostel: (id) => api.delete(`/admin/hostels/${id}`),

  // User Management - Complete CRUD
  getRoles: () => api.get('/admin/roles'),
  createRole: (data) => api.post('/admin/roles', data),
  createUser: (data) => api.post('/admin/users', data),
  getUsers: (params) => api.get('/admin/users', { params }),
  updateUser: (id, data) => api.put(`/admin/users/${id}`, data),
  deleteUser: (id) => api.delete(`/admin/users/${id}`),

  // Room Type Management - Complete CRUD
  createRoomType: (data) => api.post('/admin/room-types', data),
  getRoomTypes: (params) => api.get('/admin/room-types', { params }),
  updateRoomType: (id, data) => api.put(`/admin/room-types/${id}`, data),
  deleteRoomType: (id) => api.delete(`/admin/room-types/${id}`),

  // Room Management - Complete CRUD
  createRoom: (data) => api.post('/admin/rooms', data),
  previewBulkRooms: (data) => api.post('/admin/rooms/bulk-preview', data),
  createBulkRooms: (data) => api.post('/admin/rooms/bulk', data),
  deleteBulkRooms: (data) => api.post('/admin/rooms/bulk-delete', data),
  getRooms: (params) => api.get('/admin/rooms', { params }),
  getAssignableStudents: (params) => api.get('/admin/rooms/assignable-students', { params }),
  assignRoomStudents: (roomId, data) => api.post(`/admin/rooms/${roomId}/assign`, data),
  unassignRoomStudent: (roomId, data) => api.post(`/admin/rooms/${roomId}/unassign`, data),
  updateRoom: (id, data) => api.put(`/admin/rooms/${id}`, data),
  setRoomAvailability: (id, data) => api.post(`/admin/rooms/${id}/availability`, data),
  setRoomCategories: (data) => api.post('/admin/rooms/bulk-category', data),
  deleteRoom: (id) => api.delete(`/admin/rooms/${id}`),

  // Session Management - Complete CRUD
  createSession: (data) => api.post('/admin/sessions', data),
  getSessions: (params) => api.get('/admin/sessions', { params }),
  previewBatchAllocation: () => api.get('/admin/batches/allocation-preview'),
  applyBatchAllocation: data => api.post('/admin/batches/allocate', data),
  assignHostelBatches: (hostelId, data) => api.put(`/admin/hostels/${hostelId}/batches`, data),
  updateSession: (id, data) => api.put(`/admin/sessions/${id}`, data),
  deleteSession: (id) => api.delete(`/admin/sessions/${id}`),

  // Facility Type Management - Complete CRUD
  createFacilityType: (data) => api.post('/admin/facility-types', data),
  getFacilityTypes: (params) => api.get('/admin/facility-types', { params }),
  updateFacilityType: (id, data) => api.put(`/admin/facility-types/${id}`, data),
  deleteFacilityType: (id) => api.delete(`/admin/facility-types/${id}`),

  // Facility Management - Complete CRUD
  createFacility: (data) => api.post('/admin/facilities', data),
  getFacilities: (params) => api.get('/admin/facilities', { params }),
  updateFacility: (id, data) => api.put(`/admin/facilities/${id}`, data),
  deleteFacility: (id) => api.delete(`/admin/facilities/${id}`),

  // Maintenance Management - Complete CRUD
  createMaintenance: (data) => api.post('/admin/maintenance', data),
  getMaintenance: (params) => api.get('/admin/maintenance', { params }),
  updateMaintenance: (id, data) => api.put(`/admin/maintenance/${id}`, data),
  deleteMaintenance: (id) => api.delete(`/admin/maintenance/${id}`),

  // Income Type Management - Complete CRUD
  createIncomeType: (data) => api.post('/admin/income-types', data),
  getIncomeTypes: (params) => api.get('/admin/income-types', { params }),
  updateIncomeType: (id, data) => api.put(`/admin/income-types/${id}`, data),
  deleteIncomeType: (id) => api.delete(`/admin/income-types/${id}`),

  // Expense Type Management - Complete CRUD (This is the canonical source now)
  createExpenseType: (data) => api.post('/admin/expense-types', data),
  getExpenseTypes: (params) => api.get('/admin/expense-types', { params }),
  updateExpenseType: (id, data) => api.put(`/admin/expense-types/${id}`, data),
  deleteExpenseType: (id) => api.delete(`/admin/expense-types/${id}`),

  // Supplier Management - Complete CRUD
  createSupplier: (data) => api.post('/admin/suppliers', data),
  getSuppliers: (params) => api.get('/admin/suppliers', { params }),
  getSupplierById: (id) => api.get(`/admin/suppliers/${id}`),
  updateSupplier: (id, data) => api.put(`/admin/suppliers/${id}`, data),
  deleteSupplier: (id) => api.delete(`/admin/suppliers/${id}`),

  // UOM Management - Complete CRUD
  createUOM: (data) => api.post('/admin/uoms', data),
  getUOMs: (params) => api.get('/admin/uoms', { params }),
  updateUOM: (id, data) => api.put(`/admin/uoms/${id}`, data),
  deleteUOM: (id) => api.delete(`/admin/uoms/${id}`),
  getDayReductionRequests: (params) => api.get('/admin/day-reduction-requests', { params }),
  updateDayReductionRequestStatus: (id, data) => api.put(`/admin/day-reduction-requests/${id}/status`, data),

  updateHostelFeeSettings: (id, data) => api.put(`/admin/hostels/${id}/fee-settings`, data),

  getNotifications: () => notificationAPI.getNotifications({pageSize:50}),
  markNotificationRead: (id) => notificationAPI.markRead(id),
  getRoomOccupancy: (params) => api.get('/admin/room-occupancy', { params }),

  // Add to messAPI
  notifyAdmin: (data) => api.post('/mess/notify-admin', data),
};

// Warden API - Updated with complete endpoints
export const wardenAPI = {
  // Dashboard & ERP Sync
  getDashboardStats: () => api.get('/warden/dashboard-stats'),
  getSessions: () => api.get('/warden/sessions'),
  getErpSyncStatus: () => api.get('/warden/erp-sync-status'),
  syncErpRecords: () => api.post('/warden/erp-sync-now'),

  // Student Management
  enrollStudent: (data) => api.post('/warden/students', data),
  getStudents: (params) => api.get('/warden/students', { params }),
  getStudentSummary: (studentId) => api.get(`/warden/students/${studentId}/summary`),
  getStudentProfileRecords: (studentId, { signal } = {}) => api.get(`/warden/students/${studentId}/profile-records`, { signal }),
  setGuardianLoginOverride: (studentId, relationId, data) => api.put(`/warden/students/${studentId}/guardians/${relationId}/login-override`, data),
  bulkEnrollStudents: (data) => api.post('/warden/students/bulk-import', data),
  vacateStudents: (data) => api.post('/warden/students/vacate', data),
  transferStudentRoom: (studentId, data) => api.post(`/warden/students/${studentId}/transfer-room`, data),
  transferStudentHostel: (studentId, data) => api.post(`/warden/students/${studentId}/transfer-hostel`, data),
  getHostels: () => api.get('/warden/hostels'),
  getBatchTransferPreview: (batchId) => api.get('/warden/batches/transfer-preview', { params: { batch_id: batchId } }),
  transferBatch: (batchId, data) => api.post(`/warden/batches/${batchId}/transfer`, data),
  promoteBatch: (batchId, data) => api.post(`/warden/batches/${batchId}/promote`, data),

  // EMI and Fee Management
  getHostelSettings: () => api.get('/warden/hostel-settings'),
  getAllocationPolicy: () => api.get('/warden/allocation-policy'),
  updateAllocationPolicy: (data) => api.put('/warden/allocation-policy', data),
  createFeeRecord: (data) => api.post('/warden/fees', data),
  updateFeeStatus: (id, data) => api.put(`/warden/fees/${id}/status`, data),
  getStudentFees: (studentId, params) => api.get(`/warden/students/${studentId}/fees`, { params }),
  updateInitialEmiStatus: (enrollmentId, data) => api.put(`/warden/enrollments/${enrollmentId}/emi-status`, data),
  getStudentEmiStatus: (studentId) => api.get(`/warden/students/${studentId}/emi-status`),

  // Room Type Management - Complete CRUD (for warden)
  createRoomType: (data) => api.post('/warden/room-types', data),
  getRoomTypes: (params) => api.get('/warden/room-types', { params }),
  updateRoomType: (id, data) => api.put(`/warden/room-types/${id}`, data),
  deleteRoomType: (id) => api.delete(`/warden/room-types/${id}`),

  // Room Management - Complete CRUD (for warden)
  createRoom: (data) => api.post('/warden/rooms', data), // data may include layout_slot
  previewBulkRooms: (data) => api.post('/warden/rooms/bulk-preview', data),
  createBulkRooms: (data) => api.post('/warden/rooms/bulk', data),
  deleteBulkRooms: (data) => api.post('/warden/rooms/bulk-delete', data),
  getRooms: (params) => api.get('/warden/rooms', { params }),
  updateRoom: (id, data) => api.put(`/warden/rooms/${id}`, data),
  setRoomAvailability: (id, data) => api.post(`/warden/rooms/${id}/availability`, data),
  setRoomCategories: (data) => api.post('/warden/rooms/bulk-category', data),
  deleteRoom: (id) => api.delete(`/warden/rooms/${id}`),
  // Room Management
  getAvailableRooms: () => api.get('/warden/available-rooms'),
  getRoomOccupancy: (params) => api.get('/warden/room-occupancy', { params }),
  allotRoom: (data) => api.post('/warden/room-allotment', data),
  previewBulkAutoAllot: (data) => api.post('/warden/rooms/auto-allot/preview', data),
  applyBulkAutoAllot: (data) => api.post('/warden/rooms/auto-allot', data),

  // Attendance Management
  markAttendance: (data) => api.post('/warden/attendance', data),
  bulkMarkAttendance: (data) => api.post('/warden/attendance/bulk', data),
  getAttendanceRoster: () => api.get('/warden/attendance/roster'),
  getStudentMonthlyAttendance: (studentId, { signal } = {}) => api.get(`/warden/students/${studentId}/monthly-attendance`, { signal }),
  getAttendance: (params) => api.get('/warden/attendance', { params }),
  updateAttendance: (id, data) => api.put(`/warden/attendance/${id}`, data),

  // Leave Management - Complete
  getLeaveRequests: (params) => api.get('/warden/leave-requests', { params }),
  getPendingLeaves: () => api.get('/warden/leave-requests/pending'),
  approveLeave: (id, data) => api.put(`/warden/leave-requests/${id}/approve`, data),
  updateLeaveStatus: (id, data) => api.put(`/warden/leave-requests/${id}/status`, data),

  // Complaint Management - Complete
  getComplaints: (params) => api.get('/warden/complaints', { params }),
  getPendingComplaints: () => api.get('/warden/complaints/pending'),
  getComplaintPhoto: (id, key) => api.get(`/warden/complaints/${id}/photos/${encodeURIComponent(key)}`, { responseType: 'blob' }),
  updateComplaint: (id, data) => api.put(`/warden/complaints/${id}`, data),
  updateComplaintStatus: (id, data) => api.put(`/warden/complaints/${id}/status`, data),

  // Suspension Management
  createSuspension: (data) => api.post('/warden/suspensions', data),
  getSuspensions: () => api.get('/warden/suspensions'),
  updateSuspension: (id, data) => api.put(`/warden/suspensions/${id}`, data),

  // Holiday Management
  createHoliday: (data) => api.post('/warden/holidays', data),
  getHolidays: () => api.get('/warden/holidays'),
  updateHoliday: (id, data) => api.put(`/warden/holidays/${id}`, data),
  deleteHoliday: (id) => api.delete(`/warden/holidays/${id}`),

  // Additional Collections
  createAdditionalCollection: (data) => api.post('/warden/additional-collections', data),
  getAdditionalCollections: () => api.get('/warden/additional-collections'),

  generateMessBills: (data) => api.post('/warden/mess-bills/generate', data),
  getMessBills: (params) => api.get('/warden/mess-bills', { params }),
  updateMessBillStatus: (id, data) => api.put(`/warden/mess-bills/${id}/status`, data),
  // Add this to export const wardenAPI in src/services/api.js

  getRoomOccupants: (roomId) => api.get(`/warden/rooms/${roomId}/occupants`),
  bulkMonthEndMandays: (data) => api.post('/warden/attendance/bulks', data),

  getLayout: () => api.get('/warden/layout'),
  saveLayout: (data) => api.post('/warden/layout', data),

  getRoomRequests: (params) => api.get('/warden/room-requests', { params }),
  updateRoomRequest: (id, data) => api.put(`/warden/room-requests/${id}`, data),
  getDayReductionRequests: (params) => api.get('/warden/day-reduction-requests', { params }),
  updateDayReductionRequestStatus: (id, data) => api.put(`/warden/day-reduction-requests/${id}/status`, data),

  getRebates: (params) => api.get('/warden/rebates', { params }),
  updateRebateStatus: (id, data) => api.put(`/warden/rebates/${id}/status`, data),

  getLatestDailyRate: () => api.get('/mess/daily-rate/latest'),
};
export const studentAPI = {
  // Profile
  getDashboardStats: () => api.get('/student/dashboard-stats'),
  getProfile: (params) => api.get('/student/profile', { params }),
  getLayout: () => api.get('/student/hostel-layout'),
  getRooms: () => api.get('/student/rooms'),
  getRoomTypes: () => api.get('/student/room-types'),
  getRoomOccupants: (roomId) => api.get(`/student/rooms/${roomId}/occupants`),
  getRoomRequests: () => api.get('/student/room-requests'),
  getMyRoomRequests() {
    return this.getRoomRequests();
  },
  applyDayReduction: (data) => api.post('/student/day-reduction-requests', data),
  getMyDayReductionRequests: (params) => api.get('/student/day-reduction-requests', { params }),
  requestRoom: (data) => api.post('/student/room-requests', data),
  cancelRoomRequest: (id) => api.delete(`/student/room-requests/${id}`),

  // Mess Management
  getMessBills: (params) => api.get('/student/mess-bills', { params }),

  // Fee Management
  getMyFees: (params) => api.get('/student/fees', { params }),

  // Leave Management
  applyLeave: (data) => api.post('/student/leave-requests', data),
  getMyLeaves: () => api.get('/student/leave-requests'),

  // Complaint Management
  createComplaint: (data) => api.post('/student/complaints', data),
  getMyComplaints: () => api.get('/student/complaints'),
  getComplaintPhoto: (id, key) => api.get(`/student/complaints/${id}/photos/${encodeURIComponent(key)}`, { responseType: 'blob' }),

  // Transaction History
  getTransactions: () => api.get('/student/transactions'),

  // Attendance
  getMyAttendance: (params) => api.get('/student/attendance', { params }),

  // Facility Usage
  getFacilities: () => api.get('/student/facilities'),
  useFacility: (data) => api.post('/student/facility-usage', data),
  getMyFacilityUsage: () => api.get('/student/facility-usage'),

  getSpecialFoodItems: (params) => api.get('/student/special-food-items', { params }),
  getSpecialFoodItemCategories: () => api.get('/student/special-food-item-categories'),
  createFoodOrder: (data) => api.post('/student/food-orders', data),
  getFoodOrders: (params) => api.get('/student/food-orders', { params }),
  getFoodOrderById: (id) => api.get(`/student/food-orders/${id}`),
  cancelFoodOrder: (id) => api.put(`/student/food-orders/${id}/cancel`),
  getMyMessOverview: (params) => api.get('/student/mess-overview', { params }),
  getMyDailyMessCharges: (params) => api.get('/student/daily-mess-charges', { params }),


  // Meal Tokens
  getMyTokens: () => api.get('/student/tokens'),
  getMonthlyMessExpensesChart: () => api.get('/student/chart-data/mess-expenses'),
  getMonthlyAttendanceChart: () => api.get('/student/chart-data/attendance'),
  getRoommates: () => api.get('/student/roommates'),

  applyRebate: (data) => api.post('/student/rebates', data),
  getMyRebates: () => api.get('/student/rebates'),
};
// Mess API - Complete with all CRUD operations
export const messAPI = {
  // Dashboard
  getMessDashboardStats: () => api.get('/mess/dashboard-stats'),
  getMonthlyExpensesChartData: (params) => api.get('/mess/chart-data/monthly-expenses', { params }),
  getItemStockChartData: () => api.get('/mess/chart-data/item-stock'),

  // Menu Management - Complete CRUD
  // Expected data: { name, meal_type, description, estimated_servings, preparation_time, items: [{ item_id, quantity, unit, preparation_notes }] }
  createMenu: (data) => api.post('/mess/menus', data),
  getMenus: (params) => api.get('/mess/menus', { params }), // params: { meal_type, search }
  getMenuById: (id) => api.get(`/mess/menus/${id}`),
  updateMenu: (id, data) => api.put(`/mess/menus/${id}`, data), // Expected data: { name, meal_type, description, estimated_servings, preparation_time }
  deleteMenu: (id) => api.delete(`/mess/menus/${id}`),

  // Item Management - Complete CRUD
  // Expected data: { name, category_id, unit_price, unit_id, description }
  createItem: (data) => api.post('/mess/items', data),
  createBulkItems: (data) => api.post('/mess/items/bulk', data),
  getItems: (params) => api.get('/mess/items', { params }), // params: { category_id, search }
  getItemById: (id) => api.get(`/mess/items/${id}`),
  updateItem: (id, data) => api.put(`/mess/items/${id}`, data), // Expected data: { name, category_id, unit_price, unit_id, description }
  deleteItem: (id) => api.delete(`/mess/items/${id}`),

  // Item Category Management - Complete CRUD
  // Expected data: { name, description }
  createItemCategory: (data) => api.post('/mess/item-categories', data),
  getItemCategories: (params) => api.get('/mess/item-categories', { params }), // params: { search }
  updateItemCategory: (id, data) => api.put(`/mess/item-categories/${id}`, data), // Expected data: { name, description }
  deleteItemCategory: (id) => api.delete(`/mess/item-categories/${id}`),

  saveDailyRate: (data) => api.post('/mess/daily-rate/save', data),

  // Menu Item Management - Complete CRUD
  // Expected data: { items: [{ item_id, quantity, unit, preparation_notes }] }
  addItemsToMenu: (menuId, data) => api.post(`/mess/menus/${menuId}/items`, data),
  getMenuWithItems: (menuId) => api.get(`/mess/menus/${menuId}/items`),
  updateMenuItems: (menuId, data) => api.put(`/mess/menus/${menuId}/items`, data), // Expected data: { items: [{ item_id, quantity, unit, preparation_notes }] }
  removeItemFromMenu: (menuId, itemId) => api.delete(`/mess/menus/${menuId}/items/${itemId}`),
  getItemBatches: (itemId) => api.get(`/mess/items/${itemId}/batches`),
  // Menu Scheduling - Complete CRUD
  // Expected data: { menu_id, scheduled_date, meal_time, estimated_servings }
  scheduleMenu: (data) => api.post('/mess/menu-schedule', data),
  getMenuSchedule: (params) => api.get('/mess/menu-schedule', { params }), // params: { start_date, end_date }
  updateMenuSchedule: (id, data) => api.put(`/mess/menu-schedule/${id}`, data), // Expected data: { menu_id, meal_time, estimated_servings, status }
  deleteMenuSchedule: (id) => api.delete(`/mess/menu-schedule/${id}`),
  // Note: Uses PUT to match backend route
  serveMenu: (id) => api.put(`/mess/menu-schedule/${id}/serve`),
  applyMenuDateRange: (menuId, data) => api.post(`/mess/menus/${menuId}/apply-date-range`, data), // Expected data: { start_date, days: ['Monday', 'Tuesday', ...], number_of_weeks: 2 }

  // UOM Management - Complete CRUD
  // Expected data: { name, abbreviation, type }
  createUOM: (data) => api.post('/mess/uoms', data),
  getUOMs: (params) => api.get('/mess/uoms', { params }), // params: { type }
  updateUOM: (id, data) => api.put(`/mess/uoms/${id}`, data), // Expected data: { name, abbreviation, type }
  deleteUOM: (id) => api.delete(`/mess/uoms/${id}`),

  // Stock Management
  // Expected data: { item_id, hostel_id, quantity, unit_price, purchase_date, expiry_date }
  updateItemStock: (data) => api.post('/mess/stock', data),
  updateStockItemDetails: (itemId, data) => api.put(`/mess/stock/${itemId}`, data),
  createBulkStock: (data) => api.post('/mess/stock/bulk', data),
  getItemStock: (params) => api.get('/mess/stock', { params }), // params: { low_stock }
  // Expected data: { consumptions: [{ item_id, quantity_consumed, unit, consumption_date, meal_type }] }
  exportStockToExcel: () => api.get('/mess/stock/export-excel', { responseType: 'blob' }),
  recordBulkConsumption: (data) => api.post('/mess/consumption/bulk', data),
  recordSinglePageDailyConsumption: (data) => api.post('/mess/consumption/single-page', data),
  getMonthlyConsumption: (params) => api.get('/mess/consumption/monthly', { params }),
  previewMonthlyConsumption: (data) => api.post('/mess/consumption/monthly/preview', data),
  postMonthlyConsumption: (data) => api.post('/mess/consumption/monthly', data),
  getDailyConsumption: (params) => api.get('/mess/consumption', { params }), // params: { date, meal_type, item_id }
  // Expected data: { items: [{ item_id, quantity, unit_price, transaction_date, expiry_date }] }
  recordInventoryPurchase: (data) => api.post('/mess/inventory-purchase', data),
  receivePurchaseOrder: (data) => api.post('/mess/purchase-orders/receive', data),
  getReceivedPurchaseOrders: () => api.get('/mess/purchase-orders/received'),
  getInventoryTransactions: (params) => api.get('/mess/inventory-transactions', { params }), // params: { transaction_type, item_id, store_id, from_date, to_date }
  recordItemReturn: (data) => api.post('/mess/consumption/return', data),

  // Store Management - Complete CRUD
  // Expected data: { name, address, contact_number }
  createStore: (data) => api.post('/mess/stores', data),
  createBulkStores: (data) => api.post('/mess/stores/bulk', data),
  getStores: (params) => api.get('/mess/stores', { params }), // params: { search, is_active }
  updateStore: (id, data) => api.put(`/mess/stores/${id}`, data), // Expected data: { name, address, contact_number, is_active }
  deleteStore: (id) => api.delete(`/mess/stores/${id}`),


  // Item-Store Mapping - Complete CRUD
  // Expected data: { item_id, store_id, price, is_preferred }
  mapItemToStore: (data) => api.post('/mess/item-stores', data),
  getItemStores: (params) => api.get('/mess/item-stores', { params }), // params: { item_id }
  removeItemStoreMapping: (id) => api.delete(`/mess/item-stores/${id}`),
  getItemsByStoreId: (storeId) => api.get(`/mess/stores/${storeId}/items`),
  getStoresByItemId: (itemId) => api.get(`/mess/items/${itemId}/stores`),

  // Special Food Items - Complete CRUD

  getItemFIFOPrice: (itemId) => api.get(`/mess/items/${itemId}/fifo-price`),

  // Expected data: { name, description, price, preparation_time_minutes, category, image_url }
  createSpecialFoodItem: (data) => api.post('/mess/special-food-items', data),
  getSpecialFoodItems: (params) => api.get('/mess/special-food-items', { params }), // params: { category, is_available, search }
  getSpecialFoodItemById: (id) => api.get(`/mess/special-food-items/${id}`),
  updateSpecialFoodItem: (id, data) => api.put(`/mess/special-food-items/${id}`, data), // Expected data: { name, description, price, preparation_time_minutes, category, image_url, is_available }
  deleteSpecialFoodItem: (id) => api.delete(`/mess/special-food-items/${id}`),
  updateSpecialFoodAvailability: (id, is_available) => api.patch(`/mess/special-food-items/${id}/availability`, { is_available }),

  // Food Orders - Complete CRUD
  // Expected data: { items: [{ food_item_id, quantity, special_instructions }], requested_time, notes }
  // Note: Rate-limited endpoint (10 requests per 15 minutes per user)
  createFoodOrder: (data) => api.post('/mess/food-orders', data),
  getFoodOrders: (params) => api.get('/mess/food-orders', { params }), // params: { status, from_date, to_date, student_id }
  getAdditionalFoodStudentReport: (params) => api.get('/mess/reports/additional-food-students', { params }),
  getFoodOrderById: (id) => api.get(`/mess/food-orders/${id}`),
  updateFoodOrderStatus: (id, data) => api.put(`/mess/food-orders/${id}/status`, data), // Expected data: { status }
  updatePaymentStatus: (id, data) => api.put(`/mess/food-orders/${id}/payment`, data), // Expected data: { payment_status }
  cancelFoodOrder: (id) => api.put(`/mess/food-orders/${id}/cancel`),

  // Reports
  getMonthlyFoodOrderReport: (params) => api.get('/mess/reports/monthly-food-orders', { params }), // params: { month, year }
  getSummarizedConsumptionReport: (params) => api.get('/mess/reports/consumption-summary', { params }), // params: { start_date, end_date }

  // Mess Daily Expenses Management - New API calls
  createMessDailyExpense: (data) => api.post('/mess/daily-expenses', data),
  getMessDailyExpenses: (params) => api.get('/mess/daily-expenses', { params }),
  getMessDailyExpenseById: (id) => api.get(`/mess/daily-expenses/${id}`),
  updateMessDailyExpense: (id, data) => api.put(`/mess/daily-expenses/${id}`, data),
  deleteMessDailyExpense: (id) => api.delete(`/mess/daily-expenses/${id}`),


  createExpenseType: (data) => api.post('/mess/expenses-types', data), // Keep this one
  getExpenseTypes: (params) => api.get('/mess/expenses-types', { params }),
  updateExpenseType: (id, data) => api.put(`/mess/expenses-types/${id}`, data),
  deleteExpenseType: (id) => api.delete(`/mess/expenses-types/${id}`),

  bulkDeleteStudentFees: (ids) => api.delete('/mess/student-fees/bulk', { data: { ids } }),

  recordAdhocConsumption: (data) => api.post('/mess/special-consumption', data),
  getAdhocConsumptions: (params) => api.get('/mess/special-consumption', { params }),
  getAdhocConsumptionById: (id) => api.get(`/mess/special-consumption/${id}`),
  // createSpecialConsumption:(data) => api.post('/mess/special-consumption', data),
  // getSpecialConsumptions:(params) => api.get('/mess/special-consumption', { params }),
  // getSpecialConsumptionById:(id) => api.get(`/mess/special-consumption/${id}`),
  calculateDailyCharges: (data) => api.post('/mess/daily-charges/calculate', data),
  getRoundingAdjustments: (params) => api.get('/mess/additional-income/rounding', { params }),
  getLatestPurchaseReport: (params) => api.get('/mess/reports/latest-purchase', { params }),
  correctLastPurchase: (payload) => api.post('/mess/inventory/correct-last-purchase', payload),
  getStudentFeeBreakdown: (params) => api.get('/mess/reports/student-fee-breakdown', { params }),
  createStudentFee: (data) => api.post('/mess/student-fees', data),
  // getStudents: () => api.get('/mess/students'),
  generateMonthlyMessReport: (params) => api.get('/mess/reports/monthly-mess-bill', { params }),
  getDailyConsumptionDetails: (params) => api.get('/mess/reports/daily-consumption-details', { params }),
  exportUnitRateCalculation: (params) => api.get('/mess/stock/export-unit-rate', { params, responseType: 'blob' }),
  createBulkStudentFee: (data) => api.post('/mess/student-fees/bulk', data),
  getStudentFees: (params) => api.get('/mess/student-fees', { params }),
  getSessions: () => api.get('/mess/sessions'),

  createCreditToken: (data) => api.post('/mess/credit-token', data),
  getCreditTokens: (params) => api.get('/mess/credit-token', { params }),
  updateCreditToken: (id, data) => api.put(`/mess/credit-token/${id}`, data),
  deleteCreditToken: (id) => api.delete(`/mess/credit-token/${id}`),

  createConcern: (data) => api.post('/mess/concerns', data),
  getConcerns: (params) => api.get('/mess/concerns', { params }),
  updateConcern: (id, data) => api.put(`/mess/concerns/${id}`, data),
  deleteConcern: (id) => api.delete(`/mess/concerns/${id}`),

  getIncomeEntries: (params) => api.get('/mess/income-entries', { params }),
  createIncomeEntry: (data) => api.post('/mess/income-entries', data),

  generateDailyRateReport: (params) => api.get('/mess/reports/daily-rate-calculation', { params }),
  exportDailyRateReport: (params) => api.get('/mess/reports/daily-rate-calculation', { params: { ...params, export: true }, responseType: 'blob' }),

  // getStudents: () => api.get('/mess/students'), // Endpoint to fetch students for dropdown

  recordStaffRecordedSpecialFoodConsumption: (data) => api.post('/mess/student-special-consumption-staff', data),
  generateMessBills: (data, config) => api.post('/mess/generate-mess-bills', data, config),
  createBedFee: (data) => api.post('/mess/bed-fees', data),
  getAllBedFees: (params) => api.get('/bed-fees', { params }),
  getStudentBedFees: (studentId) => api.get(`/students/${studentId}/bed-fees`),
  createBulkBedFees: (data) => api.post('/bed-fees/bulk', data),
  deleteBedFee: (id) => api.delete(`/bed-fees/${id}`),
  // Add this to the messAPI object
  deleteStudentFee: (id) => api.delete(`/mess/student-fees/${id}`),
  // In src/services/api.js (in the messAPI object)
  getStudents: (params) => api.get('/mess/students', { params }), // Add support for params

  getPurchaseOrders: (params) => api.get('/mess/purchase-orders', { params }),
  clearPurchaseOrders: (ids) => api.put('/mess/purchase-orders/clear', { ids }),

  getRecipes: () => api.get('/mess/recipes'),
  createRecipe: (data) => api.post('/mess/recipes', data),
  updateRecipe: (id, data) => api.put(`/mess/recipes/${id}`, data),
  deleteRecipe: (id) => api.delete(`/mess/recipes/${id}`),
};

// Outpass API
export const outpassAPI = {
  createOutpass: (data) => api.post('/outpass', data),
  getMyOutpasses: () => api.get('/outpass/my'),
  getCurrentOutpass: () => api.get('/outpass/current'),
  cancelOutpass: (id) => api.delete(`/outpass/cancel/${id}`),
  getWardenOutpasses: (params) => api.get('/outpass/warden', { params }),
  getWardenOutpass: (id, signal) => api.get(`/outpass/warden/${id}`, { signal }),
  approveOutpass: (id, remarksOrPayload) => api.put(
    `/outpass/approve/${id}`,
    typeof remarksOrPayload === 'object' && remarksOrPayload !== null
      ? remarksOrPayload
      : { remarks: remarksOrPayload }
  ),
  rejectOutpass: (id, remarks, version) => api.put(`/outpass/reject/${id}`, { remarks, version }),
  clearLateReturn: (id, reason) => api.put(`/outpass/clear-late-return/${id}`, { reason }),
  scanOutpassQR: (qrToken) => api.post('/outpass/scan', { qrToken }),
  getTodayGateActivity: () => api.get('/outpass/today-activity'),
  getStudentsCurrentlyOutside: () => api.get('/outpass/outside'),
  getRecentScans: () => api.get('/outpass/recent-scans'),
  getAllOutpasses: (params) => api.get('/outpass/admin/all', { params }),
  toggleParentApproval: (data) => api.post('/outpass/admin/toggle-approval', data)
};

// Parent API
export const parentAPI = {
  decideOutpass: (id, decision, remarks) => api.put(`/parent/outpasses/${id}/decision`, { decision, remarks }),
  decideLeave: (id, decision, remarks) => api.put(`/parent/leaves/${id}/decision`, { decision, remarks }),
  decideReduction: (id, decision, remarks) => api.put(`/parent/day-reduction-requests/${id}/decision`, { decision, remarks }),
  leaveDocument: (id) => api.get(`/parent/leave-requests/${id}/document`, { responseType: 'blob' }),
  reductionDocument: (id) => api.get(`/parent/day-reduction-requests/${id}/document`, { responseType: 'blob' }),
  getStudents: () => api.get('/parent/students'),
  getStudentDashboard: (studentId) => api.get(`/parent/dashboard/${studentId}`),
  updateProfile: (data) => api.put('/parent/profile', data),
  getNotifications: () => api.get('/parent/notifications'),
  markNotificationRead: (id) => api.put(`/parent/notifications/${id}/read`)
};

// Tutor API
export const tutorAPI = {
  getDashboard: () => api.get('/tutor/dashboard'),
  decideRequest: (entityType, id, data) => api.put(`/tutor/requests/${entityType}/${id}/decision`, data),
  leaveDocument: (id) => api.get(`/tutor/leave-requests/${id}/document`, { responseType: 'blob' }),
  reductionDocument: (id) => api.get(`/tutor/day-reduction-requests/${id}/document`, { responseType: 'blob' }),
};

// Workflow Settings API
export const workflowAPI = {
  getHostelSettings: (hostelId) => api.get(`/admin/hostels/${hostelId}/workflow-settings`),
  updateHostelSettings: (hostelId, data) => api.put(`/admin/hostels/${hostelId}/workflow-settings`, data),
  getHostelSettingsHistory: (hostelId) => api.get(`/admin/hostels/${hostelId}/workflow-settings/history`),
  getMyHostelSettings: (params) => api.get('/workflow-settings/my-hostel', { params }),
  listExitPolicyScopes: signal => api.get('/workflow-settings/exit-policy', { signal }),
  getExitPolicy: (hostelId, scope, signal) => api.get(`/workflow-settings/exit-policy/${hostelId}/${scope}`, { signal }),
  publishExitPolicy: (hostelId, scope, data) => api.put(`/workflow-settings/exit-policy/${hostelId}/${scope}`, data),
};

export default api;

// Evidence is fetched with the same authenticated client; it is never public.
export const reductionAPI = {
  list: (role, params) => api.get('/' + role + '/day-reduction-requests', { params }),
  submit: data => api.post('/student/day-reduction-requests', data),
  revise: (id, data) => api.put('/student/day-reduction-requests/' + id, data),
  decide: (role, id, data) => api.put('/' + role + '/day-reduction-requests/' + id + '/status', data),
  document: (role, id) => api.get('/' + role + '/day-reduction-requests/' + id + '/document', { responseType: 'blob' })
};
