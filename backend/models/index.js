import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { RESIDENT_TYPES } from '../services/residentSchema.js';
import { HostelWorkflowSettings } from './workflow.js';
export { MenuPlanningSettings, WeeklyMenuPlan, PlannedDailyMeal, MenuPlanningChange } from './menuPlanning.js';
export { Inventory, InventoryHostel } from './inventory.js';
export { HostelWorkflowSettings };
export { WorkflowApprovalStep, WorkflowSettingsChange } from './workflow.js';
export { StaffAttendanceGrant, GuestMobileAccount } from './mobileAccess.js';

// ==========================================
// 1. IDENTITY & STAFF MODELS
// ==========================================

export const Role = sequelize.define('Role', {
  roleId: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  roleName: { type: DataTypes.STRING(100), allowNull: false, unique: true },
  status: { type: DataTypes.ENUM('Active', 'Inactive'), defaultValue: 'Active' },
  createdBy: { type: DataTypes.INTEGER, allowNull: true },
  updatedBy: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'roles', timestamps: true });

export const Department = sequelize.define('Department', {
  departmentId: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  departmentName: { type: DataTypes.STRING(100), allowNull: false },
  departmentAcr: { type: DataTypes.STRING(10), allowNull: false },
  status: { type: DataTypes.ENUM('Active', 'Inactive', 'Archived'), defaultValue: 'Active' },
  createdBy: { type: DataTypes.INTEGER, allowNull: true },
  updatedBy: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'departments', timestamps: true });

// ✅ FIX: Added `field: 'id'` to map userId attribute to actual DB column 'id'
// ✅ FIX: Changed tableName back to 'tbl_users' to match actual database
export const User = sequelize.define('User', {
  // PHYSICAL COLUMNS (Saved in MySQL)
  userId: { 
    type: DataTypes.INTEGER, 
    primaryKey: true, 
    autoIncrement: true,
    field: 'id'  // Maps JS "userId" to SQL "id"
  },
  userName: { type: DataTypes.STRING(255), allowNull: false, field: 'username' },
  userMail: {
    type: DataTypes.STRING(255),
    allowNull: true,
    unique: true,
    field: 'email'
  },
  password: { type: DataTypes.STRING(255), allowNull: false },
  must_change_password: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  verified_email: { type: DataTypes.STRING(255), allowNull: true },
  roleId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'role', // Maps JS "roleId" to SQL "role"
    references: { model: 'roles', key: 'roleId' }
  },
  gender: { type: DataTypes.STRING(16), allowNull: true },
  resident_type: { type: DataTypes.ENUM(...RESIDENT_TYPES), allowNull: false, defaultValue: 'student' },
  roll_number: { type: DataTypes.STRING(50), allowNull: true, unique: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  department_name: { type: DataTypes.STRING(100), allowNull: true },
  oversight_scope: { type: DataTypes.JSON, allowNull: true },
  google_id: { type: DataTypes.STRING(255), allowNull: true, unique: true },
  profile_picture: { type: DataTypes.STRING(500), defaultValue: '/uploads/default.jpg' },
  
  // STATUS COLUMN (Corrected for Enrollment)
  status: {
    type: DataTypes.BOOLEAN,
    field: 'is_active',
    allowNull: false,
    defaultValue: true,
    // This allows you to use user.status = 'Active' or true
    set(value) {
      if (typeof value === 'string') {
        this.setDataValue('status', value.toLowerCase() === 'active' || value.toLowerCase() === 'true');
      } else {
        this.setDataValue('status', Boolean(value));
      }
    }
  },

  // VIRTUAL FIELDS (Not saved in MySQL, just for JS logic)
  departmentId: { type: DataTypes.VIRTUAL },
  authProvider: { type: DataTypes.VIRTUAL, defaultValue: 'local' },
  resetOTP: { type: DataTypes.VIRTUAL },
  resetOTPExpires: { type: DataTypes.VIRTUAL },
  createdBy: { type: DataTypes.VIRTUAL },
  updatedBy: { type: DataTypes.VIRTUAL }
}, { 
  tableName: 'tbl_users',
  timestamps: true 
});

const normalizeStatusValue = (value) => {
  if (typeof value === 'string') return value.toLowerCase() === 'active';
  return value;
};

const normalizeStatusInWhere = (where) => {
  if (!where || typeof where !== 'object') return;

  if (Object.prototype.hasOwnProperty.call(where, 'status')) {
    const statusFilter = where.status;
    if (Array.isArray(statusFilter)) {
      where.status = statusFilter.map(normalizeStatusValue);
    } else if (statusFilter && typeof statusFilter === 'object') {
      Reflect.ownKeys(statusFilter).forEach((opKey) => {
        const opValue = statusFilter[opKey];
        statusFilter[opKey] = Array.isArray(opValue)
          ? opValue.map(normalizeStatusValue)
          : normalizeStatusValue(opValue);
      });
    } else {
      where.status = normalizeStatusValue(statusFilter);
    }
  }

  Reflect.ownKeys(where).forEach((key) => {
    if (key === 'status') return;
    const nested = where[key];
    if (Array.isArray(nested)) nested.forEach(normalizeStatusInWhere);
    else if (nested && typeof nested === 'object') normalizeStatusInWhere(nested);
  });
};

User.addHook('beforeFind', (options) => {
  if (options?.where) normalizeStatusInWhere(options.where);
});
User.addHook('beforeCount', (options) => {
  if (options?.where) normalizeStatusInWhere(options.where);
});

// ==========================================
// 2. HOSTEL CORE MODELS
// ==========================================

export const Hostel = sequelize.define('Hostel', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false, unique: true },
  address: { type: DataTypes.TEXT, allowNull: true },
  contact_number: { type: DataTypes.STRING, allowNull: true },
  email: { type: DataTypes.STRING, allowNull: true, validate: { isEmail: true } },
  capacity: { type: DataTypes.INTEGER, allowNull: false },
  annual_fee_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0.00 },
  show_fee_reminder: { type: DataTypes.BOOLEAN, defaultValue: false },
  parent_approval_required: { type: DataTypes.BOOLEAN, defaultValue: false, allowNull: false },
  auto_allocate_on_enroll: { type: DataTypes.BOOLEAN, defaultValue: false, allowNull: false },
  auto_allocate_on_transfer: { type: DataTypes.BOOLEAN, defaultValue: false, allowNull: false },
  room_allocation_strategy: { type: DataTypes.ENUM('fill_first', 'spread_even', 'sequential'), defaultValue: 'fill_first', allowNull: false },
  room_department_rule: { type: DataTypes.ENUM('any', 'same_department', 'different_departments'), defaultValue: 'any', allowNull: false },
  room_batch_rule: { type: DataTypes.ENUM('any', 'same_batch', 'different_batches'), defaultValue: 'same_batch', allowNull: false },
  room_rule_enforcement: { type: DataTypes.ENUM('prefer', 'strict'), defaultValue: 'prefer', allowNull: false },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_hostel', timestamps: true });

export const Session = sequelize.define('Session', {
  college: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'nec' },
  gender: { type: DataTypes.STRING(16), allowNull: true },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  erp_batch_year: { type: DataTypes.INTEGER, allowNull: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  default_room_type_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_roomtype', key: 'id' } },
  start_date: { type: DataTypes.DATE, allowNull: false },
  end_date: { type: DataTypes.DATE, allowNull: false },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_session', timestamps: true });

// ✅ FIX: Changed references to use actual DB table/column names
export const Enrollment = sequelize.define('Enrollment', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  roll_number: { type: DataTypes.STRING, allowNull: true, unique: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  session_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_session', key: 'id' } },
  erp_batch_year: { type: DataTypes.INTEGER, allowNull: true },
  enrollment_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  requires_bed: { type: DataTypes.BOOLEAN, defaultValue: false },
  college: { type: DataTypes.ENUM('nec', 'lapc'), allowNull: true },
  department: { type: DataTypes.STRING(100), allowNull: true },
  remaining_dues: { type: DataTypes.INTEGER, defaultValue: 0 },
  status: { type: DataTypes.ENUM('active', 'inactive', 'suspended'), defaultValue: 'active' }
}, { tableName: 'tbl_enrollment', timestamps: true });

// Staff residents use the resident portal without an academic batch. Student admissions still require one.
Enrollment.addHook('beforeValidate', async (enrollment, options) => {
  // Sequelize validates bulk updates on a new instance with omitted fields in skip.
  if (options.type === 'BULKUPDATE' && options.skip?.includes('session_id')) return;
  if (!enrollment.isNewRecord && !options.fields?.includes('session_id')) return;
  if (enrollment.session_id != null) return;
  const resident = enrollment.student_id && await User.findByPk(enrollment.student_id, {
    attributes: ['resident_type'], transaction: options.transaction
  });
  if (resident?.resident_type !== 'staff') throw new Error('An academic batch is required for a student enrollment.');
});

// ==========================================
// 3. ROOM MANAGEMENT
// ==========================================

export const RoomType = sequelize.define('RoomType', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  capacity: { type: DataTypes.INTEGER, allowNull: false },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  description: { type: DataTypes.TEXT, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
}, { tableName: 'tbl_roomtype', timestamps: true });

export const HostelRoom = sequelize.define('HostelRoom', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  layout_slot: { type: DataTypes.STRING, allowNull: true, comment: 'Grid slot (floorIdx-rowIdx-colIdx) used by layout builder' },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  room_type_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_roomtype', key: 'id' } },
  room_number: { type: DataTypes.STRING, allowNull: false },
  floor: { type: DataTypes.INTEGER, allowNull: true },
  occupancy_count: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
  // Who the room is meant for. Students never go into staff rooms; staff may use student rooms.
  room_category: { type: DataTypes.ENUM('student', 'staff'), defaultValue: 'student', allowNull: false },
  // Temporary out-of-service state (defect, repair). Separate from is_active, which means the room was removed.
  availability: { type: DataTypes.ENUM('available', 'unavailable'), defaultValue: 'available', allowNull: false },
  unavailable_reason: { type: DataTypes.STRING(255), allowNull: true },
  unavailable_since: { type: DataTypes.DATE, allowNull: true },
  unavailable_by: { type: DataTypes.INTEGER, allowNull: true },
  expected_available_on: { type: DataTypes.DATEONLY, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
  is_occupied: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'tbl_hostelroom', timestamps: true });

// History of each time a room was taken out of service or brought back.
export const RoomAvailabilityLog = sequelize.define('RoomAvailabilityLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  room_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostelroom', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  availability: { type: DataTypes.ENUM('available', 'unavailable'), allowNull: false },
  reason: { type: DataTypes.STRING(255), allowNull: true },
  expected_available_on: { type: DataTypes.DATEONLY, allowNull: true },
  occupant_handling: { type: DataTypes.ENUM('none', 'moved', 'kept'), allowNull: false, defaultValue: 'none' },
  changed_by: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'tbl_roomavailabilitylog', timestamps: true, indexes: [{ fields: ['room_id'] }] });

// ✅ FIX: All user references updated
export const RoomAllotment = sequelize.define('RoomAllotment', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  room_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostelroom', key: 'id' } },
  allotment_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  vacation_date: { type: DataTypes.DATE, allowNull: true },
  allocation_source: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'manual' },
  allotted_by: { type: DataTypes.INTEGER, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_roomallotment', timestamps: true });

export const RoomRequest = sequelize.define('RoomRequest', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  room_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostelroom', key: 'id' } },
  status: { type: DataTypes.ENUM('pending', 'approved', 'rejected', 'cancelled'), allowNull: false, defaultValue: 'pending' },
  requested_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  processed_at: { type: DataTypes.DATE, allowNull: true },
  approved_by: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  remarks: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_roomrequest', timestamps: true });

export const HostelLayout = sequelize.define('HostelLayout', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  building_type: { type: DataTypes.ENUM('single', 'l', 'u', 'square'), allowNull: false },
  entrance_side: { type: DataTypes.ENUM('t', 'b', 'l', 'r'), allowNull: false },
  floors: { type: DataTypes.INTEGER, allowNull: false },
  top_rooms: { type: DataTypes.INTEGER, allowNull: true },
  bottom_rooms: { type: DataTypes.INTEGER, allowNull: true },
  left_rooms: { type: DataTypes.INTEGER, allowNull: true },
  right_rooms: { type: DataTypes.INTEGER, allowNull: true },
  orientation: { type: DataTypes.STRING, allowNull: true },
  open_side: { type: DataTypes.STRING, allowNull: true },
  layout_json: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_hostellayout', timestamps: true });

// ==========================================
// 4. ATTENDANCE & WORKFLOW
// ==========================================

export const Attendance = sequelize.define('Attendance', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  status: { type: DataTypes.ENUM('P', 'A', 'OD'), allowNull: false },
  from_date: { type: DataTypes.DATEONLY, allowNull: true },
  to_date: { type: DataTypes.DATEONLY, allowNull: true },
  reason: { type: DataTypes.ENUM('NCC', 'NSS', 'Internship', 'Other'), allowNull: true },
  remarks: { type: DataTypes.TEXT, allowNull: true },
  marked_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  reduction_request_id: { type: DataTypes.INTEGER, allowNull: true },
  totalManDays: { type: DataTypes.INTEGER, allowNull: true },
  is_monthly: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'tbl_attendance', timestamps: true });

export const MonthlyAttendanceImport = sequelize.define('MonthlyAttendanceImport', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  month: { type: DataTypes.INTEGER, allowNull: false },
  year: { type: DataTypes.INTEGER, allowNull: false },
  imported_by: { type: DataTypes.INTEGER, allowNull: false },
  file_name: { type: DataTypes.STRING, allowNull: false },
  source_hash: { type: DataTypes.STRING(64), allowNull: false },
  row_count: { type: DataTypes.INTEGER, allowNull: false },
  total_man_days: { type: DataTypes.INTEGER, allowNull: false },
  records: { type: DataTypes.JSON, allowNull: false }
}, { tableName: 'tbl_monthlyattendanceimport', timestamps: true });

export const GPSAttendance = sequelize.define('GPSAttendance', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  attendance_date: { type: DataTypes.DATEONLY, allowNull: false },
  session: { type: DataTypes.ENUM('MORNING', 'EVENING', 'NIGHT'), allowNull: false },
  latitude: { type: DataTypes.DOUBLE, allowNull: false },
  longitude: { type: DataTypes.DOUBLE, allowNull: false },
  distance: { type: DataTypes.DOUBLE, allowNull: false },
  status: { type: DataTypes.ENUM('P', 'A'), defaultValue: 'P' },
  device_id: { type: DataTypes.STRING, allowNull: false },
  marked_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW }
}, {
  tableName: 'tbl_gps_attendance',
  timestamps: true,
  indexes: [{ unique: true, fields: ['user_id', 'attendance_date', 'session'] }]
});

export const GPSAttendanceSession = sequelize.define('GPSAttendanceSession', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  attendance_date: { type: DataTypes.DATEONLY, allowNull: false },
  session: { type: DataTypes.ENUM('MORNING', 'EVENING', 'NIGHT'), allowNull: false },
  start_time: { type: DataTypes.DATE, allowNull: false },
  end_time: { type: DataTypes.DATE, allowNull: false },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
  geofence_lat: { type: DataTypes.DOUBLE, allowNull: false },
  geofence_lng: { type: DataTypes.DOUBLE, allowNull: false },
  geofence_radius_m: { type: DataTypes.DOUBLE, allowNull: false, defaultValue: 150 },
  created_by: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_users', key: 'id' } },
  closed_at: { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: 'tbl_gps_attendance_session',
  timestamps: true,
  indexes: [{
    name: 'uniq_gps_att_sess_hostel_date_session',
    unique: true,
    fields: ['hostel_id', 'attendance_date', 'session']
  }]
});

export const GPSAttendanceClaim = sequelize.define('GPSAttendanceClaim', {
  session_id: { type: DataTypes.INTEGER, primaryKey: true },
  user_id: { type: DataTypes.INTEGER, primaryKey: true },
  latitude: { type: DataTypes.DOUBLE, allowNull: false },
  longitude: { type: DataTypes.DOUBLE, allowNull: false },
  distance: { type: DataTypes.DOUBLE, allowNull: false },
  submitted_at: { type: DataTypes.DATE, allowNull: false },
  verified_by: { type: DataTypes.INTEGER, allowNull: true },
}, { tableName: 'tbl_gps_attendance_claim', timestamps: false });

export const Leave = sequelize.define('Leave', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true },
  leave_type: { type: DataTypes.ENUM('casual', 'sick', 'emergency', 'vacation', 'other'), allowNull: false },
  from_date: { type: DataTypes.DATE, allowNull: false },
  to_date: { type: DataTypes.DATE, allowNull: false },
  reason: { type: DataTypes.TEXT, allowNull: false },
  document: { type: DataTypes.JSON, allowNull: true },
  linked_outpass_id: { type: DataTypes.INTEGER, allowNull: true },
  status: {
    type: DataTypes.ENUM('pending', 'pending_parent', 'pending_tutor', 'pending_warden', 'approved', 'rejected', 'cancelled'),
    defaultValue: 'pending'
  },
  approved_by: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  approved_date: { type: DataTypes.DATE, allowNull: true },
  remarks: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_leaves', timestamps: true });

export const Suspension = sequelize.define('Suspension', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  reason: { type: DataTypes.TEXT, allowNull: false },
  start_date: { type: DataTypes.DATE, allowNull: false },
  end_date: { type: DataTypes.DATE, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'completed', 'cancelled'), defaultValue: 'active' },
  issued_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  remarks: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_suspension', timestamps: true });

export const DayReductionRequest = sequelize.define('DayReductionRequest', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  from_date: { type: DataTypes.DATEONLY, allowNull: false },
  to_date: { type: DataTypes.DATEONLY, allowNull: false },
  reason: { type: DataTypes.TEXT, allowNull: false },
  category: { type: DataTypes.STRING(32), allowNull: true },
  activity: { type: DataTypes.STRING(150), allowNull: true },
  document: { type: DataTypes.JSON, allowNull: true },
  decided_at: { type: DataTypes.DATE, allowNull: true },
  workflow_version: { type: DataTypes.INTEGER, allowNull: true },
  status: { type: DataTypes.ENUM('pending_admin', 'approved_by_admin', 'rejected_by_admin', 'approved_by_warden', 'rejected_by_warden', 'rejected_by_parent', 'rejected_by_tutor', 'needs_correction', 'cancelled'), defaultValue: 'pending_admin', allowNull: false },
  admin_id: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  admin_remarks: { type: DataTypes.TEXT, allowNull: true },
  warden_id: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  warden_remarks: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_dayreductionrequests', timestamps: true });

export const ReductionDay = sequelize.define('ReductionDay', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  request_id: { type: DataTypes.INTEGER, allowNull: false },
  student_id: { type: DataTypes.INTEGER, allowNull: false },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  attendance_status: { type: DataTypes.STRING(2), allowNull: false },
  active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  before_attendance: { type: DataTypes.JSON, allowNull: false },
  created_attendance_id: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'tbl_reductiondays', timestamps: true, indexes: [
  { unique: true, fields: ['request_id', 'date'] }, { fields: ['hostel_id', 'student_id', 'date', 'active'] }
] });

export const ReductionDecision = sequelize.define('ReductionDecision', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  request_id: { type: DataTypes.INTEGER, allowNull: false },
  actor_id: { type: DataTypes.INTEGER, allowNull: false },
  actor_role: { type: DataTypes.STRING(20), allowNull: false },
  action: { type: DataTypes.STRING(32), allowNull: false },
  remarks: { type: DataTypes.TEXT, allowNull: true },
  previous_values: { type: DataTypes.JSON, allowNull: true }
}, { tableName: 'tbl_reductiondecisions', timestamps: true });

export const MessBillingSnapshot = sequelize.define('MessBillingSnapshot', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  month: { type: DataTypes.INTEGER, allowNull: false },
  year: { type: DataTypes.INTEGER, allowNull: false },
  payload: { type: DataTypes.JSON, allowNull: false }
}, { tableName: 'tbl_messbillingsnapshot', timestamps: true, indexes: [{ unique: true, fields: ['hostel_id', 'month', 'year'] }] });

export const Holiday = sequelize.define('Holiday', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  name: { type: DataTypes.STRING, allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  type: { type: DataTypes.ENUM('national', 'religious', 'institutional', 'other'), defaultValue: 'other' },
  description: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_holiday', timestamps: true });

export const ComplaintEvent = sequelize.define('ComplaintEvent', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  complaint_id: { type: DataTypes.INTEGER, allowNull: false, references: {model:'tbl_complaint',key:'id'}, onDelete:'CASCADE' },
  actor_id: { type: DataTypes.INTEGER, allowNull: true },
  status: { type: DataTypes.STRING(32), allowNull: false },
  note: DataTypes.TEXT,
  created_at: { type: DataTypes.DATE, allowNull:false, defaultValue:DataTypes.NOW },
}, { tableName:'tbl_complaint_events', timestamps:false, indexes:[{fields:['complaint_id','id']}] });

export const Complaint = sequelize.define('Complaint', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  subject: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: false },
  category: { type: DataTypes.ENUM('room', 'mess', 'facility', 'maintenance', 'discipline', 'other'), allowNull: false },
  priority: { type: DataTypes.ENUM('low', 'medium', 'high', 'urgent'), defaultValue: 'medium' },
  status: { type: DataTypes.ENUM('submitted', 'in_progress', 'resolved', 'closed'), defaultValue: 'submitted' },
  assigned_to: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  resolution: { type: DataTypes.TEXT, allowNull: true },
  resolved_date: { type: DataTypes.DATE, allowNull: true },
  photos: { type: DataTypes.JSON, allowNull: true }
}, { tableName: 'tbl_complaint', timestamps: true });

// ==========================================
// 5. INVENTORY & ITEM MANAGEMENT
// ==========================================

export const ItemCategory = sequelize.define('ItemCategory', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_itemcategory', timestamps: true });

export const UOM = sequelize.define('UOM', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  abbreviation: { type: DataTypes.STRING, allowNull: false },
  type: { type: DataTypes.ENUM('weight', 'volume', 'length', 'count', 'other'), allowNull: false }
}, { tableName: 'tbl_uom', timestamps: true });

export const Item = sequelize.define('Item', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  category_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_itemcategory', key: 'id' } },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  unit_price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  maximum_quantity: { type: DataTypes.DECIMAL(10, 2), allowNull: true, comment: 'Target stock maintained after procurement' },
  unit_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_uom', key: 'id' } }
}, { tableName: 'tbl_item', timestamps: true });

export const ItemStock = sequelize.define('ItemStock', {
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  current_stock: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0.00 },
  minimum_stock: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0.00 },
  last_updated: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  last_purchase_date: { type: DataTypes.DATEONLY, allowNull: true }
}, {
  tableName: 'tbl_itemstock',
  timestamps: true,
  indexes: [{ fields: ['item_id', 'hostel_id'] }]
});

export const InventoryBatch = sequelize.define('InventoryBatch', {
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  quantity_purchased: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  quantity_remaining: { type: DataTypes.DECIMAL(18, 8), allowNull: false, defaultValue: 0.00 },
  unit_price: { type: DataTypes.DECIMAL(18, 8), allowNull: false },
  purchase_date: { type: DataTypes.DATEONLY, allowNull: false },
  expiry_date: { type: DataTypes.DATEONLY, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'depleted', 'expired'), allowNull: false, defaultValue: 'active' }
}, {
  tableName: 'tbl_inventorybatch',
  timestamps: true,
  indexes: [
    { fields: ['item_id', 'hostel_id', 'purchase_date'] },
    { fields: ['status'] }
  ]
});

export const Store = sequelize.define('Store', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  address: { type: DataTypes.TEXT, allowNull: true },
  contact_number: { type: DataTypes.STRING, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_store', timestamps: true });

export const ItemStore = sequelize.define('ItemStore', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  store_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_store', key: 'id' } },
  price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  is_preferred: { type: DataTypes.BOOLEAN, defaultValue: false },
  last_purchased_date: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'tbl_itemstore', timestamps: true });

export const InventoryTransaction = sequelize.define('InventoryTransaction', {
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  store_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_store', key: 'id' } },
  transaction_date: { type: DataTypes.DATEONLY, allowNull: false },
  quantity: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  unit: { type: DataTypes.STRING, allowNull: false },
  unit_price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  transaction_type: { type: DataTypes.ENUM('purchase', 'consumption', 'opening_balance'), allowNull: false },
  notes: { type: DataTypes.TEXT, allowNull: true },
  recorded_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_inventorytransaction', timestamps: true });

export const RestockPlan = sequelize.define('RestockPlan', {
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  item_id: { type: DataTypes.INTEGER, allowNull: false },
  month: { type: DataTypes.TINYINT, allowNull: false },
  year: { type: DataTypes.SMALLINT, allowNull: false },
  quantity_needed: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
  last_consumed_at: { type: DataTypes.DATEONLY, allowNull: false },
  is_cleared: { type: DataTypes.BOOLEAN, defaultValue: false },
  cleared_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'tbl_restockplan', timestamps: true });

// ==========================================
// 6. MESS & CONSUMPTION
// ==========================================

export const Menu = sequelize.define('Menu', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  name: { type: DataTypes.STRING, allowNull: false },
  meal_type: { type: DataTypes.ENUM('breakfast', 'lunch', 'dinner', 'snacks'), allowNull: false },
  date: { type: DataTypes.DATE, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  estimated_servings: { type: DataTypes.INTEGER, allowNull: true },
  preparation_time: { type: DataTypes.INTEGER, allowNull: true }
}, { tableName: 'tbl_menu', timestamps: true });

export const MenuItem = sequelize.define('MenuItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  menu_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_menu', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  quantity: { type: DataTypes.DECIMAL(8, 2), allowNull: false },
  unit_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_uom', key: 'id' } },
  preparation_notes: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_menu_item', timestamps: true });

export const MenuSchedule = sequelize.define('MenuSchedule', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  menu_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_menu', key: 'id' } },
  scheduled_date: { type: DataTypes.DATEONLY, allowNull: false },
  meal_time: { type: DataTypes.ENUM('breakfast', 'lunch', 'dinner', 'snacks'), allowNull: false },
  status: { type: DataTypes.ENUM('scheduled', 'served', 'cancelled'), defaultValue: 'scheduled' },
  estimated_servings: { type: DataTypes.INTEGER, allowNull: true },
  total_cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  cost_per_serving: { type: DataTypes.DECIMAL(10, 2), allowNull: true }
}, { tableName: 'tbl_menuschedule', timestamps: true });

export const Recipe = sequelize.define('Recipe', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_recipe', timestamps: true });

export const RecipeItem = sequelize.define('RecipeItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  recipe_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_recipe', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  quantity_per_serving: { type: DataTypes.DECIMAL(10, 4), allowNull: false },
  unit_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_uom', key: 'id' } }
}, { tableName: 'tbl_recipeitem', timestamps: false });

export const DailyConsumption = sequelize.define('DailyConsumption', {
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  consumption_date: { type: DataTypes.DATEONLY, allowNull: false },
  quantity_consumed: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  unit: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_uom', key: 'id' } },
  meal_type: { type: DataTypes.ENUM('breakfast', 'lunch', 'dinner', 'snacks', 'daily_total'), allowNull: false },
  recorded_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  total_cost: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0.00 }
}, {
  tableName: 'tbl_dailyconsumption',
  timestamps: true,
  indexes: [{ fields: ['item_id', 'hostel_id', 'consumption_date'] }]
});

export const ConsumptionLog = sequelize.define('ConsumptionLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  daily_consumption_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_dailyconsumption', key: 'id' } },
  batch_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_inventorybatch', key: 'id' } },
  quantity_consumed: { type: DataTypes.DECIMAL(18, 8), allowNull: false },
  cost: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  meal_type: { type: DataTypes.ENUM('breakfast', 'lunch', 'dinner', 'snacks', 'daily_total'), allowNull: false }
}, {
  tableName: 'tbl_consumptionlog',
  timestamps: true,
  indexes: [
    { fields: ['daily_consumption_id'] },
    { fields: ['batch_id'] }
  ]
});

export const DailyConsumptionReturn = sequelize.define('DailyConsumptionReturn', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  daily_consumption_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_dailyconsumption', key: 'id' } },
  returned_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  quantity_returned: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  return_date: { type: DataTypes.DATEONLY, allowNull: false, defaultValue: DataTypes.NOW },
  reason: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_dailyconsumptionreturn', timestamps: true });

export const SpecialConsumption = sequelize.define('SpecialConsumption', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  consumption_date: { type: DataTypes.DATEONLY, allowNull: false },
  recorded_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  total_cost: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0.00 }
}, { tableName: 'tbl_specialconsumption', timestamps: true });

export const SpecialConsumptionItem = sequelize.define('SpecialConsumptionItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  special_consumption_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_specialconsumption', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  daily_consumption_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_dailyconsumption', key: 'id' } },
  quantity_consumed: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  unit_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_uom', key: 'id' } },
  cost: { type: DataTypes.DECIMAL(10, 2), allowNull: false }
}, { tableName: 'tbl_specialconsumptionitem', timestamps: false });

export const Token = sequelize.define('Token', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  token_date: { type: DataTypes.DATEONLY, allowNull: false },
  meal_type: { type: DataTypes.ENUM('breakfast', 'lunch', 'dinner', 'snacks'), allowNull: false },
  status: { type: DataTypes.ENUM('active', 'used', 'expired'), defaultValue: 'active' },
  used_at: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'tbl_token', timestamps: true });

export const DailyMessCharge = sequelize.define('DailyMessCharge', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0.00 },
  attendance_status: { type: DataTypes.ENUM('present', 'absent', 'on_duty', 'not_marked'), allowNull: false },
  is_charged: { type: DataTypes.BOOLEAN, allowNull: false }
}, {
  tableName: 'tbl_dailymesscharge',
  timestamps: true,
  indexes: [{ unique: true, fields: ['student_id', 'date'] }]
});

export const MessBill = sequelize.define('MessBill', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  month: { type: DataTypes.INTEGER, allowNull: false },
  year: { type: DataTypes.INTEGER, allowNull: false },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'paid', 'overdue'), defaultValue: 'pending' },
  due_date: { type: DataTypes.DATE, allowNull: false },
  billing_breakdown: { type: DataTypes.JSON, allowNull: true }
}, { tableName: 'tbl_messbill', timestamps: true });

// ==========================================
// 7. FINANCE & BILLING
// ==========================================

export const IncomeType = sequelize.define('IncomeType', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_incometype', timestamps: true });

export const ExpenseType = sequelize.define('ExpenseType', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_expensetype', timestamps: true });

export const Fee = sequelize.define('Fee', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  enrollment_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_enrollment', key: 'id' } },
  fee_type: { type: DataTypes.ENUM('hostel', 'mess', 'maintenance', 'security', 'emi', 'other'), allowNull: false },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  due_date: { type: DataTypes.DATE, allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'paid', 'overdue', 'waived'), defaultValue: 'pending' },
  payment_date: { type: DataTypes.DATE, allowNull: true },
  payment_method: { type: DataTypes.ENUM('cash', 'card', 'upi', 'bank_transfer', 'other'), allowNull: true },
  transaction_id: { type: DataTypes.STRING, allowNull: true },
  receipt_number: { type: DataTypes.STRING, allowNull: true },
  emi_month: { type: DataTypes.INTEGER, allowNull: true },
  collected_by: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  remarks: { type: DataTypes.TEXT, allowNull: true }
}, {
  tableName: 'tbl_fee',
  timestamps: true,
  indexes: [
    { fields: ['student_id'] },
    { fields: ['enrollment_id'] },
    { fields: ['fee_type'] },
    { fields: ['status'] },
    { fields: ['due_date'] }
  ]
});

export const StudentFee = sequelize.define('StudentFee', {
  food_order_id: { type: DataTypes.INTEGER, allowNull: true },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  fee_type: { type: DataTypes.STRING, allowNull: false },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  month: { type: DataTypes.INTEGER, allowNull: false },
  year: { type: DataTypes.INTEGER, allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'paid'), defaultValue: 'pending' },
  issued_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  issue_date: { type: DataTypes.DATE, defaultValue: DataTypes.NOW }
}, { tableName: 'tbl_studentfee', timestamps: true });

export const DailyRateLog = sequelize.define('DailyRateLog', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  month: { type: DataTypes.INTEGER, allowNull: false },
  year: { type: DataTypes.INTEGER, allowNull: false },
  gross_expenses: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  total_deductions: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  total_man_days: { type: DataTypes.INTEGER, allowNull: false },
  daily_rate: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  saved_by: { type: DataTypes.INTEGER, allowNull: true }
}, {
  tableName: 'tbl_dailyratelog',
  timestamps: true,
  indexes: [{ unique: true, fields: ['hostel_id', 'month', 'year'] }]
});

export const Concern = sequelize.define('Concern', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false, unique: true },
  description: { type: DataTypes.TEXT, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_concern', timestamps: true });

export const CreditToken = sequelize.define('CreditToken', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  concern_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_concern', key: 'id' } },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  recorded_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_credittoken', timestamps: true });

export const AdditionalCollectionType = sequelize.define('AdditionalCollectionType', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  default_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0.00 },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_additionalcollectiontype', timestamps: true });

export const AdditionalCollection = sequelize.define('AdditionalCollection', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  collection_type_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_additionalcollectiontype', key: 'id' } },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  reason: { type: DataTypes.TEXT, allowNull: true },
  collected_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  collection_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  status: { type: DataTypes.ENUM('pending', 'collected', 'waived'), defaultValue: 'pending' }
}, { tableName: 'tbl_additionalcollection', timestamps: true });

export const AdditionalIncome = sequelize.define('AdditionalIncome', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  income_type_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_incometype', key: 'id' } },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  received_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  received_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_additionalincome', timestamps: true });

export const Rebate = sequelize.define('Rebate', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  rebate_type: { type: DataTypes.ENUM('mess', 'hostel', 'facility', 'other'), allowNull: false },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  reason: { type: DataTypes.TEXT, allowNull: false },
  from_date: { type: DataTypes.DATE, allowNull: false },
  to_date: { type: DataTypes.DATE, allowNull: false },
  approved_by: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  status: { type: DataTypes.ENUM('pending', 'approved', 'rejected'), defaultValue: 'pending' }
}, { tableName: 'tbl_rebate', timestamps: true });

export const Transaction = sequelize.define('Transaction', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  transaction_type: { type: DataTypes.ENUM('payment', 'refund', 'adjustment'), allowNull: false },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  payment_method: { type: DataTypes.ENUM('cash', 'card', 'online', 'upi', 'bank_transfer'), allowNull: false },
  reference_id: { type: DataTypes.STRING, allowNull: true },
  description: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('pending', 'completed', 'failed', 'cancelled'), defaultValue: 'pending' },
  processed_by: { 
    type: DataTypes.INTEGER, 
    allowNull: true, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_transaction', timestamps: true });

export const MessDailyExpense = sequelize.define('MessDailyExpense', {
  inventory_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_inventory', key: 'id' } },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  expense_type_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_expensetype', key: 'id' } },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  expense_date: { type: DataTypes.DATEONLY, allowNull: false, defaultValue: DataTypes.NOW },
  description: { type: DataTypes.TEXT, allowNull: true },
  recorded_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_messdailyexpense', timestamps: true });

export const OtherExpense = sequelize.define('OtherExpense', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  expense_type_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_expensetype', key: 'id' } },
  amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  expense_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  approved_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_otherexpense', timestamps: true });

// ==========================================
// 8. SUPPLIER & PURCHASE
// ==========================================

export const Supplier = sequelize.define('Supplier', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  contact_person: { type: DataTypes.STRING, allowNull: true },
  phone: { type: DataTypes.STRING, allowNull: true },
  email: { type: DataTypes.STRING, allowNull: true },
  address: { type: DataTypes.TEXT, allowNull: true },
  supplier_type: { type: DataTypes.ENUM('groceries', 'vegetables', 'dairy', 'meat', 'other'), allowNull: false },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_supplier', timestamps: true });

export const PurchaseOrder = sequelize.define('PurchaseOrder', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  supplier_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_supplier', key: 'id' } },
  order_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  expected_delivery: { type: DataTypes.DATE, allowNull: true },
  total_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0.00 },
  status: { type: DataTypes.ENUM('draft', 'sent', 'confirmed', 'delivered', 'cancelled'), defaultValue: 'draft' },
  created_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  }
}, { tableName: 'tbl_purchaseorder', timestamps: true });

export const PurchaseOrderItem = sequelize.define('PurchaseOrderItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  purchase_order_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_purchaseorder', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  quantity: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  unit_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  total_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false }
}, { tableName: 'tbl_purchaseorderitem', timestamps: true });

export const SupplierBill = sequelize.define('SupplierBill', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  supplier_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_supplier', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  purchase_order_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_purchaseorder', key: 'id' } },
  bill_number: { type: DataTypes.STRING, allowNull: false },
  bill_date: { type: DataTypes.DATE, allowNull: false },
  total_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  due_date: { type: DataTypes.DATE, allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'paid', 'overdue', 'cancelled'), defaultValue: 'pending' },
  payment_date: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'tbl_supplierbill', timestamps: true });

export const SupplierBillItem = sequelize.define('SupplierBillItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  supplier_bill_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_supplierbill', key: 'id' } },
  item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_item', key: 'id' } },
  quantity: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  unit_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  total_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false }
}, { tableName: 'tbl_supplierbillitem', timestamps: true });

// ==========================================
// 9. FACILITY MANAGEMENT
// ==========================================

export const HostelFacilityType = sequelize.define('HostelFacilityType', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'tbl_hostelfacilitytype', timestamps: true });

export const HostelFacility = sequelize.define('HostelFacility', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  facility_type_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostelfacilitytype', key: 'id' } },
  name: { type: DataTypes.STRING, allowNull: false },
  capacity: { type: DataTypes.INTEGER, allowNull: true },
  status: { type: DataTypes.ENUM('active', 'inactive', 'maintenance'), defaultValue: 'active' },
  cost_per_use: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0.00 }
}, { tableName: 'tbl_hostelfacility', timestamps: true });

export const HostelFacilityRegister = sequelize.define('HostelFacilityRegister', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  facility_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostelfacility', key: 'id' } },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  usage_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  duration_minutes: { type: DataTypes.INTEGER, allowNull: true },
  cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0.00 },
  remarks: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_hostelfacilityregister', timestamps: true });

export const HostelMaintenance = sequelize.define('HostelMaintenance', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  room_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostelroom', key: 'id' } },
  facility_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostelfacility', key: 'id' } },
  issue_type: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: false },
  priority: { type: DataTypes.ENUM('low', 'medium', 'high', 'urgent'), defaultValue: 'medium' },
  status: { type: DataTypes.ENUM('reported', 'in_progress', 'completed', 'cancelled'), defaultValue: 'reported' },
  reported_by: { 
    type: DataTypes.INTEGER, 
    allowNull: false, 
    references: { model: 'tbl_users', key: 'id' }  // ✅ FIX
  },
  assigned_to: { type: DataTypes.STRING, allowNull: true },
  cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0.00 },
  completion_date: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'tbl_hostelmaintenance', timestamps: true });

// ==========================================
// 10. SPECIAL FOOD & GUESTS
// ==========================================

export const SpecialFoodItem = sequelize.define('SpecialFoodItem', {
  max_quantity_per_student: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1, max: 1000 } },
  meal_type: { type: DataTypes.STRING, allowNull: true },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  preparation_time_minutes: { type: DataTypes.INTEGER, allowNull: true },
  is_available: { type: DataTypes.BOOLEAN, defaultValue: true },
  category: { type: DataTypes.STRING, allowNull: false },
  image_url: { type: DataTypes.STRING, allowNull: true },
  weekly_day: { type: DataTypes.INTEGER, allowNull: true, validate: { min: 0, max: 6 } },
  order_deadline_time: { type: DataTypes.STRING(5), allowNull: false, defaultValue: '19:00' },
  expiry_time: { type: DataTypes.DATE, allowNull: true }
}, { tableName: 'tbl_specialfooditem', timestamps: true });

export const FoodOrder = sequelize.define('FoodOrder', {
  order_source: { type: DataTypes.STRING(16), allowNull: true },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false
  },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  order_date: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  requested_time: { type: DataTypes.DATE, allowNull: false },
  total_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'confirmed', 'preparing', 'ready', 'delivered', 'cancelled'), defaultValue: 'pending' },
  payment_status: { type: DataTypes.ENUM('pending', 'paid', 'refunded'), defaultValue: 'pending' },
  notes: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_foodorder', timestamps: true });

export const FoodOrderItem = sequelize.define('FoodOrderItem', {
  food_name_snapshot: { type: DataTypes.STRING, allowNull: true },
  category_snapshot: { type: DataTypes.STRING, allowNull: true },
  meal_type_snapshot: { type: DataTypes.STRING, allowNull: true },
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  food_order_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_foodorder', key: 'id' } },
  food_item_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_specialfooditem', key: 'id' } },
  quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  unit_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  subtotal: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  special_instructions: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_foodorderitem', timestamps: true });

export const Guest = sequelize.define('Guest', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  phone: { type: DataTypes.STRING, allowNull: true },
  email: { type: DataTypes.STRING, allowNull: true },
  address: { type: DataTypes.TEXT, allowNull: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  visiting_student_id: { 
    type: DataTypes.INTEGER, 
    allowNull: true
  },
  check_in_date: { type: DataTypes.DATE, allowNull: false },
  check_out_date: { type: DataTypes.DATE, allowNull: true },
  room_assigned: { type: DataTypes.STRING, allowNull: true },
  purpose: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('checked_in', 'checked_out', 'cancelled'), defaultValue: 'checked_in' },
  charges: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0.00 }
}, { tableName: 'tbl_guest', timestamps: true });

export const ParentStudent = sequelize.define('ParentStudent', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  parent_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_users', key: 'id' } },
  student_id: { type: DataTypes.INTEGER, allowNull: false }
}, { tableName: 'tbl_parentstudent', timestamps: true });

export const Outpass = sequelize.define('Outpass', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  student_id: { type: DataTypes.INTEGER, allowNull: false },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_hostel', key: 'id' } },
  purpose: { type: DataTypes.STRING, allowNull: false },
  destination: { type: DataTypes.STRING, allowNull: false },
  from_date: { type: DataTypes.DATE, allowNull: false },
  to_date: { type: DataTypes.DATE, allowNull: false },
  exit_time: { type: DataTypes.DATE, allowNull: true },
  return_time: { type: DataTypes.DATE, allowNull: true },
  late_return_cleared_at: { type: DataTypes.DATE, allowNull: true },
  late_return_cleared_by: { type: DataTypes.INTEGER, allowNull: true },
  late_return_clearance_reason: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM('pending', 'approved', 'rejected', 'cancelled', 'outside', 'completed', 'expired', 'late_return'), defaultValue: 'pending', allowNull: false },
  qr_token: { type: DataTypes.STRING, allowNull: true, unique: true },
  approved_by: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_users', key: 'id' } },
  approved_date: { type: DataTypes.DATE, allowNull: true },
  remarks: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: 'tbl_outpass', timestamps: true });

export const OutpassParentDecision = sequelize.define('OutpassParentDecision', {
  outpass_id: { type: DataTypes.INTEGER, primaryKey: true },
  parent_id: { type: DataTypes.INTEGER, allowNull: false },
  decision: { type: DataTypes.ENUM('approved', 'declined'), allowNull: false },
}, { tableName: 'tbl_outpassparentdecision', timestamps: true });

export const HostelNotice = sequelize.define('HostelNotice', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' } },
  title: { type: DataTypes.STRING, allowNull: false },
  content: { type: DataTypes.TEXT, allowNull: false },
  created_by: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_users', key: 'id' } }
}, { tableName: 'tbl_hostelnotice', timestamps: true });

export const InAppNotification = sequelize.define('InAppNotification', {
  exit_notice_id: DataTypes.INTEGER,
  link_type: DataTypes.STRING(32),
  link_id: DataTypes.STRING(64),
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_users', key: 'id' } },
  title: { type: DataTypes.STRING, allowNull: false },
  message: { type: DataTypes.TEXT, allowNull: false },
  type: { type: DataTypes.STRING, allowNull: false },
  status: { type: DataTypes.ENUM('unread', 'read'), defaultValue: 'unread', allowNull: false }
}, { tableName: 'tbl_inappnotification', timestamps: true,
  indexes:[{fields:['user_id','status','id']},{fields:['user_id','id']}] });

// ==========================================
// UNIFIED ASSOCIATIONS
// ==========================================

export const initAssociations = () => {
  // ==========================================
  // 1. CORE USER & ORG
  // ==========================================
  User.belongsTo(Role, { foreignKey: 'roleId', as: 'role' });
  Role.hasMany(User, { foreignKey: 'roleId', as: 'users' });

  User.belongsTo(Department, { foreignKey: 'departmentId', as: 'department' });
  Department.hasMany(User, { foreignKey: 'departmentId', as: 'users' });

  // ==========================================
  // 2. HOSTEL & ROOM INFRASTRUCTURE
  // ==========================================
  User.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(User, { foreignKey: 'hostel_id' });

  HostelRoom.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(HostelRoom, { foreignKey: 'hostel_id' });

  HostelRoom.belongsTo(RoomType, { foreignKey: 'room_type_id' });
  HostelRoom.belongsTo(User, { foreignKey: 'unavailable_by', as: 'UnavailableMarkedBy', targetKey: 'userId', constraints: false });
  RoomType.hasMany(HostelRoom, { foreignKey: 'room_type_id' });

  RoomType.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(RoomType, { foreignKey: 'hostel_id' });

  HostelLayout.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasOne(HostelLayout, { foreignKey: 'hostel_id' });

  // ==========================================
  // 3. STUDENT FLOW (ENROLLMENT & ALLOTMENT)
  // ==========================================
  Enrollment.belongsTo(User, {
    foreignKey: 'student_id',
    as: 'Student',
    targetKey: 'userId',
    constraints: false
  });
  User.hasMany(Enrollment, { 
    foreignKey: 'student_id', 
    as: 'tbl_Enrollment', 
    sourceKey: 'userId',
    constraints: false
  });

  Enrollment.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Enrollment.belongsTo(Session, { foreignKey: 'session_id' });
  Session.belongsTo(RoomType, { foreignKey: 'default_room_type_id', as: 'DefaultRoomType' });

  RoomAllotment.belongsTo(User, { foreignKey: 'student_id', as: 'AllotmentStudent', targetKey: 'userId', constraints: false });
  User.hasMany(RoomAllotment, { foreignKey: 'student_id', as: 'tbl_RoomAllotments', sourceKey: 'userId', constraints: false });

  RoomAllotment.belongsTo(HostelRoom, { foreignKey: 'room_id' });
  HostelRoom.hasMany(RoomAllotment, { foreignKey: 'room_id', as: 'tbl_RoomAllotments' });

  RoomRequest.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  RoomRequest.belongsTo(User, { foreignKey: 'approved_by', as: 'ProcessedBy', targetKey: 'userId' });
  RoomRequest.belongsTo(HostelRoom, { foreignKey: 'room_id', as: 'Room' });
  RoomRequest.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  User.hasMany(RoomRequest, { foreignKey: 'student_id', as: 'RoomRequests', sourceKey: 'userId', constraints: false });
  HostelRoom.hasMany(RoomRequest, { foreignKey: 'room_id', as: 'RoomRequests' });
  RoomAvailabilityLog.belongsTo(HostelRoom, { foreignKey: 'room_id' });
  HostelRoom.hasMany(RoomAvailabilityLog, { foreignKey: 'room_id', as: 'AvailabilityLogs' });
  Hostel.hasMany(RoomRequest, { foreignKey: 'hostel_id', as: 'RoomRequests' });

  // ==========================================
  // 4. ATTENDANCE & WORKFLOW
  // ==========================================
  Attendance.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  Attendance.belongsTo(User, { foreignKey: 'marked_by', as: 'MarkedBy', targetKey: 'userId' });
  Attendance.belongsTo(DayReductionRequest, { foreignKey: 'reduction_request_id', as: 'ReductionRequest', constraints: false });
  Attendance.belongsTo(Hostel, { foreignKey: 'hostel_id' });

  GPSAttendance.belongsTo(User, { foreignKey: 'user_id', targetKey: 'userId' });
  GPSAttendance.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  User.hasMany(GPSAttendance, { foreignKey: 'user_id', sourceKey: 'userId' });
  Hostel.hasMany(GPSAttendance, { foreignKey: 'hostel_id' });

  GPSAttendanceSession.belongsTo(User, { foreignKey: 'created_by', as: 'CreatedBy', targetKey: 'userId' });
  GPSAttendanceSession.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  User.hasMany(GPSAttendanceSession, { foreignKey: 'created_by', as: 'CreatedGpsAttendanceSessions', sourceKey: 'userId' });
  Hostel.hasMany(GPSAttendanceSession, { foreignKey: 'hostel_id' });

  Leave.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  Leave.belongsTo(User, { foreignKey: 'approved_by', as: 'ApprovedBy', targetKey: 'userId' });
  Leave.belongsTo(Hostel, { foreignKey: 'hostel_id', as: 'Hostel', constraints: false });
  Leave.belongsTo(Outpass, { foreignKey: 'linked_outpass_id', as: 'LinkedOutpass', constraints: false });
  User.hasMany(Leave, { foreignKey: 'student_id', as: 'StudentLeaves', sourceKey: 'userId', constraints: false });
  User.hasMany(Leave, { foreignKey: 'approved_by', as: 'ApprovedLeaves', sourceKey: 'userId' });

  Complaint.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  Complaint.belongsTo(User, { foreignKey: 'assigned_to', as: 'AssignedTo', targetKey: 'userId' });
  User.hasMany(Complaint, { foreignKey: 'student_id', as: 'StudentComplaints', sourceKey: 'userId', constraints: false });
  User.hasMany(Complaint, { foreignKey: 'assigned_to', as: 'AssignedComplaints', sourceKey: 'userId' });

  Suspension.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  Suspension.belongsTo(User, { foreignKey: 'issued_by', as: 'IssuedBy', targetKey: 'userId' });

  DayReductionRequest.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  DayReductionRequest.belongsTo(User, { foreignKey: 'admin_id', as: 'AdminProcessor', targetKey: 'userId' });
  DayReductionRequest.belongsTo(User, { foreignKey: 'warden_id', as: 'WardenProcessor', targetKey: 'userId' });
  DayReductionRequest.belongsTo(Hostel, { foreignKey: 'hostel_id', as: 'Hostel' });
  ReductionDay.belongsTo(DayReductionRequest, { foreignKey: 'request_id', as: 'Request' });
  DayReductionRequest.hasMany(ReductionDay, { foreignKey: 'request_id', as: 'ReductionDays' });
  DayReductionRequest.hasMany(ReductionDecision, { foreignKey: 'request_id', as: 'Decisions' });
  ReductionDecision.belongsTo(User, { foreignKey: 'actor_id', targetKey: 'userId', as: 'Actor' });

  Holiday.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(Holiday, { foreignKey: 'hostel_id' });

  // ==========================================
  // 5. MESS & INVENTORY MODULE
  // ==========================================
  Item.belongsTo(ItemCategory, { foreignKey: 'category_id', as: 'tbl_ItemCategory' });
  ItemCategory.hasMany(Item, { foreignKey: 'category_id', as: 'Items' });
  Item.belongsTo(UOM, { foreignKey: 'unit_id', as: 'UOM' });
  UOM.hasMany(Item, { foreignKey: 'unit_id' });

  ItemStock.belongsTo(Item, { foreignKey: 'item_id' });
  ItemStock.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Item.hasMany(ItemStock, { foreignKey: 'item_id' });
  Hostel.hasMany(ItemStock, { foreignKey: 'hostel_id' });

  ItemStore.belongsTo(Item, { foreignKey: 'item_id' });
  ItemStore.belongsTo(Store, { foreignKey: 'store_id' });
  Item.hasMany(ItemStore, { foreignKey: 'item_id' });
  Store.hasMany(ItemStore, { foreignKey: 'store_id' });

  RestockPlan.belongsTo(Item, { foreignKey: 'item_id' });
  RestockPlan.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Item.hasMany(RestockPlan, { foreignKey: 'item_id' });
  Hostel.hasMany(RestockPlan, { foreignKey: 'hostel_id' });

  InventoryBatch.belongsTo(Item, { foreignKey: 'item_id' });
  InventoryTransaction.belongsTo(Item, { foreignKey: 'item_id' });
  InventoryTransaction.belongsTo(Store, { foreignKey: 'store_id' });
  InventoryTransaction.belongsTo(User, { foreignKey: 'recorded_by', targetKey: 'userId', as: 'RecordedBy' });
  InventoryBatch.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Item.hasMany(InventoryBatch, { foreignKey: 'item_id' });
  Hostel.hasMany(InventoryBatch, { foreignKey: 'hostel_id', as: 'InventoryBatches' });

  DailyConsumption.belongsTo(Item, { foreignKey: 'item_id', as: 'tbl_Item' });
  DailyConsumption.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  DailyConsumption.belongsTo(User, { foreignKey: 'recorded_by', as: 'RecordedBy', targetKey: 'userId' });
  DailyConsumption.belongsTo(UOM, { foreignKey: 'unit', as: 'UOM' });
  Item.hasMany(DailyConsumption, { foreignKey: 'item_id', as: 'DailyConsumption' });

  DailyConsumption.hasMany(ConsumptionLog, { foreignKey: 'daily_consumption_id', as: 'ConsumptionLogs' });
  ConsumptionLog.belongsTo(DailyConsumption, { foreignKey: 'daily_consumption_id', as: 'DailyConsumption' });
  ConsumptionLog.belongsTo(InventoryBatch, { foreignKey: 'batch_id', as: 'Batch' });
  InventoryBatch.hasMany(ConsumptionLog, { foreignKey: 'batch_id', as: 'ConsumptionLogs' });

  DailyConsumptionReturn.belongsTo(DailyConsumption, { foreignKey: 'daily_consumption_id' });
  DailyConsumptionReturn.belongsTo(User, { foreignKey: 'returned_by', as: 'ConsumptionReturnedBy', targetKey: 'userId' });

  // Menu & Recipes
  Menu.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Menu.hasMany(MenuItem, { foreignKey: 'menu_id', as: 'tbl_Menu_Items' });
  MenuItem.belongsTo(Menu, { foreignKey: 'menu_id' });
  MenuItem.belongsTo(Item, { foreignKey: 'item_id', as: 'tbl_Item' });
  MenuItem.belongsTo(UOM, { foreignKey: 'unit_id', as: 'UOMDetail' });
  Item.hasMany(MenuItem, { foreignKey: 'item_id' });

  MenuSchedule.belongsTo(Menu, { foreignKey: 'menu_id' });
  MenuSchedule.belongsTo(Hostel, { foreignKey: 'hostel_id' });

  Recipe.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Recipe.hasMany(RecipeItem, { foreignKey: 'recipe_id', as: 'Ingredients' });
  RecipeItem.belongsTo(Recipe, { foreignKey: 'recipe_id' });
  RecipeItem.belongsTo(Item, { foreignKey: 'item_id', as: 'ItemDetail' });
  RecipeItem.belongsTo(UOM, { foreignKey: 'unit_id', as: 'UOMDetail' });

  // Token
  Token.belongsTo(User, { foreignKey: 'student_id', as: 'TokenStudent', targetKey: 'userId', constraints: false });
  User.hasMany(Token, { foreignKey: 'student_id', as: 'Tokens', sourceKey: 'userId', constraints: false });


  // ==========================================
  // 6. FINANCE & BILLING MODULE
  // ==========================================
  Fee.belongsTo(User, { foreignKey: 'student_id', as: 'FeeStudent', targetKey: 'userId', constraints: false });
  Fee.belongsTo(User, { foreignKey: 'collected_by', as: 'CollectedBy', targetKey: 'userId' });
  Fee.belongsTo(Enrollment, { foreignKey: 'enrollment_id', as: 'Enrollment' });
  Enrollment.hasMany(Fee, { foreignKey: 'enrollment_id', as: 'Fees' });
  User.hasMany(Fee, { foreignKey: 'student_id', as: 'Fees', sourceKey: 'userId', constraints: false });

  StudentFee.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  StudentFee.belongsTo(User, { foreignKey: 'issued_by', as: 'IssuedBy', targetKey: 'userId' });
  StudentFee.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  User.hasMany(StudentFee, { foreignKey: 'student_id', as: 'StudentFees', sourceKey: 'userId', constraints: false });

  MessBill.belongsTo(User, { foreignKey: 'student_id', as: 'MessBillStudent', targetKey: 'userId', constraints: false });
  MessBill.belongsTo(Hostel, { foreignKey: 'hostel_id' });

  DailyMessCharge.belongsTo(User, { foreignKey: 'student_id', as: 'DailyMessChargeStudent', targetKey: 'userId', constraints: false });
  DailyMessCharge.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  User.hasMany(DailyMessCharge, { foreignKey: 'student_id', as: 'DailyMessCharges', sourceKey: 'userId', constraints: false });

  DailyRateLog.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  DailyRateLog.belongsTo(User, { foreignKey: 'saved_by', as: 'SavedBy', targetKey: 'userId' });

  MessDailyExpense.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(MessDailyExpense, { foreignKey: 'hostel_id' });
  MessDailyExpense.belongsTo(ExpenseType, { foreignKey: 'expense_type_id', as: 'ExpenseType' });
  ExpenseType.hasMany(MessDailyExpense, { foreignKey: 'expense_type_id', as: 'MessDailyExpenses' });
  MessDailyExpense.belongsTo(User, { foreignKey: 'recorded_by', as: 'RecordedBy', targetKey: 'userId' });
  User.hasMany(MessDailyExpense, { foreignKey: 'recorded_by', as: 'RecordedMessExpenses', sourceKey: 'userId' });

  AdditionalIncome.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(AdditionalIncome, { foreignKey: 'hostel_id' });
  AdditionalIncome.belongsTo(IncomeType, { foreignKey: 'income_type_id', as: 'IncomeType' });
  IncomeType.hasMany(AdditionalIncome, { foreignKey: 'income_type_id', as: 'AdditionalIncomes' });
  AdditionalIncome.belongsTo(User, { foreignKey: 'received_by', as: 'IncomeReceivedBy', targetKey: 'userId' });
  User.hasMany(AdditionalIncome, { foreignKey: 'received_by', as: 'ReceivedAdditionalIncomes', sourceKey: 'userId' });

  Transaction.belongsTo(User, { foreignKey: 'student_id', as: 'TransactionStudent', targetKey: 'userId', constraints: false });
  Transaction.belongsTo(User, { foreignKey: 'processed_by', as: 'ProcessedBy', targetKey: 'userId' });

  // Rebate
  Rebate.belongsTo(User, { foreignKey: 'student_id', as: 'RebateStudent', targetKey: 'userId', constraints: false });
  Rebate.belongsTo(User, { foreignKey: 'approved_by', as: 'RebateApprovedBy', targetKey: 'userId' });
  User.hasMany(Rebate, { foreignKey: 'student_id', as: 'Rebates', sourceKey: 'userId', constraints: false });

  // Additional Collections
  AdditionalCollection.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  AdditionalCollection.belongsTo(User, { foreignKey: 'student_id', as: 'CollectionStudent', targetKey: 'userId', constraints: false });
  AdditionalCollection.belongsTo(User, { foreignKey: 'collected_by', as: 'CollectedBy', targetKey: 'userId' });
  AdditionalCollection.belongsTo(AdditionalCollectionType, { foreignKey: 'collection_type_id' });
  CreditToken.belongsTo(Concern, { foreignKey: 'concern_id', as: 'Concern' });
  CreditToken.belongsTo(User, { foreignKey: 'recorded_by', as: 'RecordedBy', targetKey: 'userId' });
  SpecialConsumption.belongsTo(User, { foreignKey: 'recorded_by', as: 'RecordedBy', targetKey: 'userId' });
  SpecialConsumption.hasMany(SpecialConsumptionItem, { foreignKey: 'special_consumption_id', as: 'ItemsConsumed' });
  SpecialConsumptionItem.belongsTo(Item, { foreignKey: 'item_id' });
  SpecialConsumptionItem.belongsTo(UOM, { foreignKey: 'unit_id' });

  // ==========================================
  // 7. FACILITY MANAGEMENT
  // ==========================================
  HostelFacility.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(HostelFacility, { foreignKey: 'hostel_id' });
  HostelFacility.belongsTo(HostelFacilityType, { foreignKey: 'facility_type_id' });
  HostelFacilityType.hasMany(HostelFacility, { foreignKey: 'facility_type_id' });

  HostelMaintenance.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Hostel.hasMany(HostelMaintenance, { foreignKey: 'hostel_id' });
  HostelMaintenance.belongsTo(HostelRoom, { foreignKey: 'room_id' });
  HostelRoom.hasMany(HostelMaintenance, { foreignKey: 'room_id' });
  HostelMaintenance.belongsTo(HostelFacility, { foreignKey: 'facility_id' });
  HostelFacility.hasMany(HostelMaintenance, { foreignKey: 'facility_id' });
  HostelMaintenance.belongsTo(User, { foreignKey: 'reported_by', as: 'ReportedBy', targetKey: 'userId' });
  User.hasMany(HostelMaintenance, { foreignKey: 'reported_by', as: 'ReportedMaintenance', sourceKey: 'userId' });

  HostelFacilityRegister.belongsTo(HostelFacility, { foreignKey: 'facility_id', as: 'facility' });
  HostelFacilityRegister.belongsTo(User, { foreignKey: 'student_id', as: 'FacilityRegisterStudent', targetKey: 'userId', constraints: false });
  User.hasMany(HostelFacilityRegister, { foreignKey: 'student_id', as: 'FacilityRegisters', sourceKey: 'userId', constraints: false });

  Guest.belongsTo(Hostel, { foreignKey: 'hostel_id' });
  Guest.belongsTo(User, { foreignKey: 'visiting_student_id', as: 'VisitingStudent', targetKey: 'userId', constraints: false });

  // ==========================================
  // 8. SPECIAL FOOD ORDER SYSTEM
  // ==========================================
  FoodOrder.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  User.hasMany(FoodOrder, { foreignKey: 'student_id', constraints: false });

  FoodOrder.hasMany(FoodOrderItem, { foreignKey: 'food_order_id' });
  FoodOrderItem.belongsTo(FoodOrder, { foreignKey: 'food_order_id' });

  FoodOrderItem.belongsTo(SpecialFoodItem, { foreignKey: 'food_item_id' });
  SpecialFoodItem.hasMany(FoodOrderItem, { foreignKey: 'food_item_id' });

  FoodOrder.belongsTo(Hostel, { foreignKey: 'hostel_id' });

  // ParentStudent associations
  ParentStudent.belongsTo(User, { foreignKey: 'parent_id', as: 'Parent', targetKey: 'userId' });
  ParentStudent.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  User.hasMany(ParentStudent, { foreignKey: 'parent_id', as: 'ParentLinks', sourceKey: 'userId' });
  User.hasMany(ParentStudent, { foreignKey: 'student_id', as: 'StudentLinks', sourceKey: 'userId', constraints: false });

  // Outpass & Workflow associations
  Hostel.hasOne(HostelWorkflowSettings, { foreignKey: 'hostel_id', as: 'WorkflowSettings' });
  HostelWorkflowSettings.belongsTo(Hostel, { foreignKey: 'hostel_id', as: 'Hostel' });
  Outpass.belongsTo(User, { foreignKey: 'student_id', as: 'Student', targetKey: 'userId', constraints: false });
  Outpass.belongsTo(Hostel, { foreignKey: 'hostel_id', as: 'Hostel' });
  Outpass.hasOne(OutpassParentDecision, { foreignKey: 'outpass_id', as: 'ParentDecision', constraints: false });
  Outpass.belongsTo(User, { foreignKey: 'approved_by', as: 'Approver', targetKey: 'userId' });
  User.hasMany(Outpass, { foreignKey: 'student_id', as: 'Outpasses', sourceKey: 'userId', constraints: false });



  // HostelNotice associations
  HostelNotice.belongsTo(Hostel, { foreignKey: 'hostel_id', as: 'Hostel' });
  HostelNotice.belongsTo(User, { foreignKey: 'created_by', as: 'Creator', targetKey: 'userId' });
  Hostel.hasMany(HostelNotice, { foreignKey: 'hostel_id', as: 'Notices' });

  // InAppNotification associations
  InAppNotification.belongsTo(User, { foreignKey: 'user_id', as: 'User', targetKey: 'userId' });
  User.hasMany(InAppNotification, { foreignKey: 'user_id', as: 'Notifications', sourceKey: 'userId' });
};

// Export sequelize instance
export { sequelize };
export { MonthlyConsumption } from './inventoryBilling.js';
