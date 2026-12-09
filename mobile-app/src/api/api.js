import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { DeviceEventEmitter, Platform } from 'react-native';
import appConfig from '../../app.json';
import { createRequestCache } from '../utils/requestCache';
import { createSessionToken } from '../utils/sessionToken';

const dashboardCache = createRequestCache();
const sessionToken = createSessionToken(() => AsyncStorage.getItem('token'));
export const clearDashboardCache = () => dashboardCache.clear();

// Keep login, OAuth and other requests on the same configured backend.
const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient
  || (__DEV__ && Boolean(Constants.expoGoConfig));
const expoGoApiUrl = isExpoGo
  ? Constants.expoConfig?.extra?.EXPO_GO_API_URL
  : undefined;
export const API_BASE_URL = (
  expoGoApiUrl || process.env.EXPO_PUBLIC_API_URL || appConfig.expo.extra.API_BASE_URL
).replace(/\/+$/, '');

if (__DEV__) console.log('Hostel API:', API_BASE_URL);

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export const setAuthToken = (token) => {
  sessionToken.set(token);
  if (api.defaults.headers.common.Authorization !== (token ? `Bearer ${token}` : undefined)) clearDashboardCache();
  if (token) {
    api.defaults.headers.common.Authorization = `Bearer ${token}`;
  } else {
    delete api.defaults.headers.common.Authorization;
  }
};

// Request interceptor: attach token if exists
api.interceptors.request.use(
  async (config) => {
    if (!['get', 'head', 'options'].includes(String(config.method || 'get').toLowerCase())) clearDashboardCache();
    try {
      const token = await sessionToken.get();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      } else {
        delete config.headers.Authorization;
      }
    } catch (err) {
      console.error('Error getting token from AsyncStorage:', err);
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: centralized error handling
api.interceptors.response.use(
  (response) => {
    if (!['get', 'head', 'options'].includes(String(response.config?.method || 'get').toLowerCase())) clearDashboardCache();
    return response;
  },
  async (error) => {
    if ([401, 403].includes(error.response?.status)
      || !['get', 'head', 'options'].includes(String(error.config?.method || 'get').toLowerCase())) clearDashboardCache();
    console.log('API Error:', {
      url: `${error.config?.baseURL || API_BASE_URL}${error.config?.url || ''}`,
      message: error.message,
      status: error?.response?.status,
      data: error?.response?.data,
    });

    if (error.response?.data?.code === 'SCREEN_PERMISSION_DENIED') DeviceEventEmitter.emit('permissions-changed');
    if (error.response?.data?.code === 'ATTENDANCE_ASSIGNMENT_ENDED') DeviceEventEmitter.emit('attendance-assignment-ended');
    if (error.response?.status === 401 && error.config?.url !== '/auth/google/exchange') {
      setAuthToken(null);
      await AsyncStorage.removeItem('token');
      await AsyncStorage.removeItem('user');
      DeviceEventEmitter.emit('auth-expired');
      console.log('Unauthorized: Token expired or invalid.');
    }

    const message =
      error.response?.data?.message ||
      (!error.response && error.request
        ? 'Cannot reach the server. Check your internet connection and try again.'
        : null) ||
      error.message ||
      'An unexpected error occurred';

    // Keep the server response so screens can show its message
    // (e.g. error.response?.data?.message) instead of a generic fallback.
    const apiError = new Error(`API Error: ${message}`);
    apiError.response = error.response;
    apiError.status = error.response?.status;
    apiError.config = error.config;
    return Promise.reject(apiError);
  }
);

// Only dashboard callers opt in; operational screens always use live endpoints.
export const getDashboardResource = (path, params = {}, options = {}) => {
  const key = JSON.stringify([path, Object.keys(params).sort().map(key => [key, params[key]])]);
  return dashboardCache.get(key, async () => {
    const response = await api.get(path, { params });
    return { data: response.data };
  }, { force: options.force === true });
};

/* ===========================
   AUTH APIs
=========================== */
export const authAPI = {
  login: (credentials) => api.post(Platform.OS === 'web' ? '/auth/login' : '/auth/mobile/login', credentials),
  getProfile: () => api.get('/auth/profile'),
  changePassword: async (data) => {
    const response = await api.put('/auth/change-password', data);
    if (response.data.token) {
      await AsyncStorage.setItem('token', response.data.token);
      setAuthToken(response.data.token);
    }
    return response;
  },
  completeStudentActivation: (data) => api.post('/auth/complete-student-activation', data),
  forgotPassword: (data) => api.post('/auth/forgot-password', data, { timeout: 60000 }),
  verifyPasswordOtp: (data) => api.post('/auth/verify-password-otp', data),
  resetPassword: (data) => api.post('/auth/reset-password', data),
  googlePrepare: () => api.post('/auth/google/prepare'),
  googleExchange: (data) => api.post('/auth/google/exchange', data),
};

/* ===========================
   STUDENT APIs
=========================== */
const multipartOptions = data =>
  typeof FormData !== 'undefined' && data instanceof FormData
    ? { headers: { 'Content-Type': 'multipart/form-data' } }
    : undefined;
const submitComplaint = (role, data) => api.post(`/${role}/complaints`, data, multipartOptions(data));

export const studentAPI = {
  getProfile: (params) => api.get('/student/profile', { params }),
  getRoommates: () => api.get('/student/roommates'),
  getMessBills: (params) => api.get('/student/mess-bills', { params }),
  getMyDailyMessCharges: (params) =>
    api.get('/student/daily-mess-charges', { params }),
  applyLeave: (data) => api.post('/student/leave-requests', data, multipartOptions(data)),
  getMyLeaves: () => api.get('/student/leave-requests'),
  createComplaint: (data) => submitComplaint('student', data),
  getMyComplaints: () => api.get('/student/complaints'),
  getTransactions: (params) => api.get('/student/transactions', { params }),
  getMyAttendance: (params) => api.get('/student/attendance', { params }),
  getFacilities: () => api.get('/student/facilities'),
  useFacility: (data) => api.post('/student/facility-usage', data),
  getMyFacilityUsage: () => api.get('/student/facility-usage'),
  getSpecialFoodItems: (params) =>
    api.get('/student/special-food-items', { params }),
  getSpecialFoodItemCategories: () =>
    api.get('/student/special-food-item-categories'),
  createFoodOrder: (data) => api.post('/student/food-orders', data),
  getFoodOrders: (params) => api.get('/student/food-orders', { params }),
  cancelFoodOrder: (id) =>
    api.put(`/student/food-orders/${id}/cancel`),
  getMonthlyMessExpensesChart: () =>
    api.get('/student/chart-data/mess-expenses'),
  getMonthlyAttendanceChart: () =>
    api.get('/student/chart-data/attendance'),
  getLayout: () => api.get('/student/hostel-layout'),
  getRooms: () => api.get('/student/rooms'),
  getRoomTypes: () => api.get('/student/room-types'),
  getRoomOccupants: (roomId) =>
    api.get(`/student/rooms/${roomId}/occupants`),
  getMyRoomRequests: () => api.get('/student/room-requests'),
  requestRoomBooking: (data) =>
    api.post('/student/room-requests', data),
  cancelRoomRequest: (id) =>
    api.delete(`/student/room-requests/${id}`),
};

/* ===========================
   WARDEN APIs
=========================== */
export const wardenAPI = {
  getAttendanceRoster:()=>api.get('/warden/attendance/roster'),
  // Dashboard & Students
  getDashboardStats: () => api.get('/warden/dashboard-stats'),
  getSessions: () => api.get('/warden/sessions'),
  getStudents: (params) => api.get('/warden/students', params ? { params } : undefined),
  getStudentProfileRecords: (id, signal) => api.get(`/warden/students/${id}/profile-records`, { signal }),
  setGuardianLoginOverride: (studentId, relationId, data) => api.put(`/warden/students/${studentId}/guardians/${relationId}/login-override`, data),
  enrollStudent: (data) => api.post('/warden/students', data),
  transferStudentRoom: (studentId, data) => api.post(`/warden/students/${studentId}/transfer-room`, data),
  transferStudentHostel: (studentId, data) => api.post(`/warden/students/${studentId}/transfer-hostel`, data),
  getHostels: () => api.get('/warden/hostels'),

  // Attendance
  getAttendance: (params) => api.get('/warden/attendance', { params }),
  markAttendance: (data) => api.post('/warden/attendance', data),
  bulkMarkAttendance: (data) =>
    api.post('/warden/attendance/bulk', data),
  bulkMonthEndMandays: (data) =>
    api.post('/warden/attendance/bulks', data),

  // Leaves & Day Reduction
  getLeaveRequests: (params) =>
    api.get('/warden/leave-requests', { params }),
  approveLeave: (id, data) =>
    api.put(`/warden/leave-requests/${id}/approve`, data),
  getDayReductionRequests: (params) =>
    api.get('/warden/day-reduction-requests', { params }),
  updateDayReductionRequestStatus: (id, data) =>
    api.put(`/warden/day-reduction-requests/${id}/status`, data),

  // Complaints
  getComplaints: (params) =>
    api.get('/warden/complaints', { params }),
  updateComplaint: (id, data) =>
    api.put(`/warden/complaints/${id}`, data),

  // Rooms & Layout
  getAvailableRooms: () => api.get('/warden/available-rooms'),
  getRoomOccupancy: (params) => api.get('/warden/room-occupancy', { params }),
  getRoomOccupants: (roomId) =>
    api.get(`/warden/rooms/${roomId}/occupants`),
  allotRoom: (data) => api.post('/warden/room-allotment', data),
  getAllocationPolicy: () => api.get('/warden/allocation-policy'),
  updateAllocationPolicy: (data) => api.put('/warden/allocation-policy', data),
  previewBulkAutoAllot: (data) => api.post('/warden/rooms/auto-allot/preview', data),
  applyBulkAutoAllot: (data) => api.post('/warden/rooms/auto-allot', data),
  getLayout: () => api.get('/warden/layout'),
  saveLayout: (data) => api.post('/warden/layout', data),

  // Room Requests
  getRoomRequests: (params) =>
    api.get('/warden/room-requests', { params }),
  decideRoomRequest: (id, data) =>
    api.put(`/warden/room-requests/${id}`, data),

  // Mess Bills
  generateMessBills: (data) =>
    api.post('/warden/mess-bills/generate', data),
  getMessBills: (params) =>
    api.get('/warden/mess-bills', { params }),
  updateMessBillStatus: (id, data) =>
    api.put(`/warden/mess-bills/${id}/status`, data),

  // Holidays
  createHoliday: (data) => api.post('/warden/holidays', data),
  getHolidays: () => api.get('/warden/holidays'),
  updateHoliday: (id, data) =>
    api.put(`/warden/holidays/${id}`, data),
  deleteHoliday: (id) =>
    api.delete(`/warden/holidays/${id}`),

  // Suspensions
  createSuspension: (data) =>
    api.post('/warden/suspensions', data),
  getSuspensions: () => api.get('/warden/suspensions'),
  updateSuspension: (id, data) =>
    api.put(`/warden/suspensions/${id}`, data),
};

/* ===========================
   GPS ATTENDANCE APIs
=========================== */
export const gpsAttendanceAPI = {
  startSession: (data) => api.post('/attendance/gps/session/start', data),
  getActiveSession: (params) => api.get('/attendance/gps/session/active', { params }),
  getSessionSummary: (id) => api.get(`/attendance/gps/session/${id}/summary`, { params: { includeGuests: Platform.OS !== 'web' } }),
  closeSession: (id) => api.post(`/attendance/gps/session/${id}/close`),
  confirmAttendance: (id, student_id, resident_type) => api.post(`/attendance/gps/session/${id}/confirm`, { student_id, resident_type }),
  markAttendance: (data) => api.post('/attendance/gps/mark', data),
};

export const staffAttendanceAPI = {
  getAccess: () => api.get('/staff/attendance/access'),
  getAttendanceRoster: () => api.get('/staff/attendance/roster'),
  getAttendance: () => api.get('/staff/attendance'),
  bulkMarkAttendance: (data) => api.post('/staff/attendance', data),
};

export const guestAPI = {
  getAttendanceHistory: () => api.get('/guest/attendance/history'),
  getActiveSession: (params) => api.get('/guest/attendance/session', { params }),
  markAttendance: (data) => api.post('/guest/attendance/check-in', data),
  getMyComplaints: () => api.get('/guest/complaints'),
  createComplaint: (data) => submitComplaint('guest', data),
};

export const mobileAccessAPI = {
  getStaff: () => api.get('/mobile-access/staff'),
  grantAttendance: (id, expires_at) => api.put(`/mobile-access/staff/${id}`, { expires_at }),
  revokeAttendance: (id) => api.delete(`/mobile-access/staff/${id}`),
  getGuests: (past) => api.get('/mobile-access/guests', { params: { past } }),
  getGuestAttendance: (id) => api.get(`/mobile-access/guests/${id}/attendance`),
  issueGuestLogin: (data) => api.post('/mobile-access/guests/account', data),
  checkoutGuest: (id) => api.post(`/mobile-access/guests/${id}/checkout`),
};

/* ===========================
   OUTPASS APIs
=========================== */
export const outpassAPI = {
  getWardenOutpasses: (params) => api.get('/outpass/warden', { params }),
  approveOutpass: (id, remarks) => api.put(`/outpass/approve/${id}`, { remarks }),
  rejectOutpass: (id, remarks) => api.put(`/outpass/reject/${id}`, { remarks }),
  clearLateReturn: (id, reason) => api.put(`/outpass/clear-late-return/${id}`, { reason }),
  createOutpass: (data) => api.post('/outpass', data),
  getMyOutpasses: () => api.get('/outpass/my'),
  getCurrentOutpass: () => api.get('/outpass/current'),
  cancelOutpass: (id) => api.delete(`/outpass/cancel/${id}`),
  scanOutpassQR: (qrToken) => api.post('/outpass/scan', { qrToken }),
  getTodayGateActivity: () => api.get('/outpass/today-activity'),
  getStudentsCurrentlyOutside: () => api.get('/outpass/outside'),
  getRecentScans: () => api.get('/outpass/recent-scans'),
};

export default api;

export const notificationAPI = {
  getNotifications: params => api.get('/notifications', { params }),
  markRead: id => api.patch(`/notifications/${id}/read`),
  markAllRead: data => api.patch('/notifications/read-all', data),
  getPushStatus: () => api.get('/notifications/push-status'),
  registerDeviceToken: data => api.post('/notifications/device-token', data),
  removeDeviceToken: data => api.delete('/notifications/device-token', { data }),
};

// Existing parent routes; authorization and linked-student checks stay on the server.
export const parentAPI = {
  decideOutpass: (id, decision, remarks) => api.put(`/parent/outpasses/${id}/decision`, { decision, remarks }),
  decideLeave: (id, decision, remarks) => api.put(`/parent/leaves/${id}/decision`, { decision, remarks }),
  decideReduction: (id, decision, remarks) => api.put(`/parent/day-reduction-requests/${id}/decision`, { decision, remarks }),
  getStudents: () => api.get('/parent/students'),
  getStudentDashboard: studentId => api.get(`/parent/dashboard/${studentId}`),
  getRequests: ({ studentId, kind, page }) => api.get(`/parent/requests/${studentId}`, { params: { kind, page } }),
  getNotifications: () => api.get('/parent/notifications'),
  markNotificationRead: id => api.put(`/parent/notifications/${id}/read`),
};

export const tutorAPI = {
  getDashboard: () => api.get('/tutor/dashboard'),
  decideRequest: (entityType, id, data) => api.put(`/tutor/requests/${entityType}/${id}/decision`, data),
};

export const workflowAPI = {
  getMyHostelSettings: params => api.get('/workflow-settings/my-hostel', { params }),
};

export const reductionAPI = {
  list:(role,params)=>api.get('/'+role+'/day-reduction-requests',{params}),
  submit:data=>api.post('/student/day-reduction-requests',data,{headers:{'Content-Type':'multipart/form-data'}}),
  revise:(id,data)=>api.put('/student/day-reduction-requests/'+id,data,{headers:{'Content-Type':'multipart/form-data'}}),
  decide:(role,id,data)=>api.put('/'+role+'/day-reduction-requests/'+id+'/status',data)
};
