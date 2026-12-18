import { ExitRequest } from '../models/exitRequest.js';
import { activeCampus, campusSummary } from '../services/campusPresence.js';
import { expectedReturn, lastHostelEvent, movementStatus } from '../services/exitMovement.js';
import { access } from '../services/exitApprovals.js';
import { Router } from 'express';
import { createHash } from 'node:crypto';
import { managementReports, managementFormats, managementReportRoles } from '../../shared/managementReports.js';
import { getDetailedRoomOccupancyAnalysis, listRoomOccupancyDetails } from '../services/roomOccupancy.js';
import { studentReport, attendanceReport, managementPeriod, financeReport, exportReportTables, reportWorkbook, reportCsv, reportPdf } from '../services/managementReports.js';
import { Op } from 'sequelize';
import { auth, authorize } from '../middleware/auth.js';
import {
  Attendance, Complaint, DailyConsumption, DayReductionRequest, Enrollment, GPSAttendance, GPSAttendanceSession, Hostel, HostelRoom,
  Inventory, Item, ItemCategory, ItemStock, MessBill, Outpass, OutpassParentDecision, Role, RoomAllotment, RoomRequest, RoomType, Session, UOM, User,
} from '../models/index.js';
import { OVERSIGHT_COLLEGES, OVERSIGHT_ROLES, normalizeRole } from '../../shared/roles.js';
import { datePeriod, hostelPolicy, schoolToday } from '../services/inventoryBilling.js';
import { loadDailyRateReport } from '../services/dailyRateReport.js';
import { rateBreakdown } from '../services/messRateBreakdown.js';
import { inventoryScope } from '../services/inventoryScope.js';
import { consumptionMonth, dailyConsumptionInScope, findMonthlyConsumption, importedMonthlyConsumption } from '../services/monthlyConsumptionPeriod.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { readStudentProfileRecords } from '../controllers/wardenController.js';
import { readStudentMonthlyAttendance } from '../controllers/attendanceController.js';
import { mergeRecordedAttendance } from '../utils/recordedAttendance.js';
import { can, ROLE_LABELS } from '../../shared/permissions.js';
import { normalizeRoll, readImsAcademicOverview } from '../services/imsStudentRecords.js';
import { oversightCollegeMap } from '../services/oversightAssignments.js';
import { compareConsumptionPrices } from '../services/consumptionPrices.js';

const router = Router();
const within = values => ({ [Op.in]: values });
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const residentStatuses = ['active', 'suspended'];

async function loadScope(user) {
  const assignment = user.oversight_scope;
  const colleges = Array.isArray(assignment?.colleges)
    ? [...new Set(assignment.colleges)].filter(value => OVERSIGHT_COLLEGES.includes(value)) : [];
  if (!colleges.length || (user.role === 'associate_warden' && colleges.length !== 1)) {
    throw fail('Ask Admin to assign your college and hostel access.', 403);
  }
  const hostelIds = user.role === 'associate_warden'
    ? (Array.isArray(assignment.hostelIds) ? assignment.hostelIds.filter(Number.isSafeInteger) : [])
    : (await Enrollment.findAll({
      attributes: ['hostel_id'], where: { college: within(colleges), status: within(residentStatuses) },
      group: ['hostel_id'], raw: true,
    })).map(row => row.hostel_id);
  const hostels = await Hostel.findAll({
    where: { is_active: true, id: within(hostelIds) }, attributes: ['id', 'name'], order: [['name', 'ASC']], raw: true,
  });
  if (user.role === 'associate_warden') {
    const eligible = await oversightCollegeMap(hostels.map(hostel => hostel.id));
    const assigned = hostels.filter(hostel => eligible.get(hostel.id).has(colleges[0]));
    if (!assigned.length) throw fail('Ask Admin to review your college and hostel assignments.', 403);
    return { colleges, hostels: assigned };
  }
  return { colleges, hostels };
}

function selectScope(scope, query) {
  const college = query.college;
  const hostelId = query.hostel ? Number(query.hostel) : null;
  if ((college && !scope.colleges.includes(college)) || (query.hostel && !scope.hostels.some(hostel => hostel.id === hostelId))) {
    throw fail('This college or hostel is outside your assignment.', 403);
  }
  return {
    colleges: college ? [college] : scope.colleges,
    hostels: hostelId ? scope.hostels.filter(hostel => hostel.id === hostelId) : scope.hostels,
  };
}

async function residents(scope, studentId) {
  const names = new Map(scope.hostels.map(hostel => [hostel.id, hostel.name]));
  const enrollments = await Enrollment.findAll({
    attributes: ['id', 'student_id', 'hostel_id', 'college', 'department', 'erp_batch_year', 'roll_number', 'status', 'enrollment_date'],
    where: { hostel_id: within([...names.keys()]), college: within(scope.colleges), status: within(residentStatuses),
      ...(studentId && { student_id: studentId }) },
    include: [{ model: Session, attributes: ['erp_batch_year', 'name'], required: false }],
    order: [['id', 'DESC']],
  });
  const ids = [...new Set(enrollments.map(row => row.student_id))];
  const [users, activeEnrollments] = await Promise.all([
    User.findAll({
      attributes: ['userId', 'userName', 'roll_number', 'department_name', 'hostel_id', 'gender'],
      where: { userId: within(ids), status: true, resident_type: 'student' },
      include: [{ model: Role, as: 'role', attributes: ['roleName'], required: true }],
    }),
    Enrollment.findAll({
      attributes: ['id', 'student_id', 'hostel_id'],
      where: { student_id: within(ids), status: within(residentStatuses) },
      order: [['id', 'ASC']], raw: true,
    }),
  ]);
  const byId = new Map(users.filter(user => normalizeRole(user.role) === 'student').map(user => [user.userId, user]));
  const current = new Map(activeEnrollments.filter(row => byId.get(row.student_id)?.hostel_id === row.hostel_id)
    .map(row => [row.student_id, row.id]));
  return enrollments.flatMap(row => {
    const user = byId.get(row.student_id);
    if (!user || current.get(row.student_id) !== row.id) return [];
    return [{
      id: user.userId, name: user.userName, roll: row.roll_number || user.roll_number, college: row.college,
      hostelId: row.hostel_id, hostel: names.get(row.hostel_id), department: row.department || user.department_name,
      batch: row.erp_batch_year || row.Session?.erp_batch_year || row.Session?.name || null, status: row.status,
      enrolledOn: row.enrollment_date, gender: user.gender, session: row.Session?.name,
    }];
  }).sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}

function groupResidents(values, field) {
  const groups = new Map();
  for (const row of values) {
    const key = String(row[field] ?? '');
    const item = groups.get(key) || { key, label: String((field === 'hostelId' ? row.hostel : row[field]) ?? 'Unspecified'), count: 0 };
    item.count++;
    groups.set(key, item);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

async function academicOverview(rows, start, through) {
  const nec = rows.filter(row => row.college === 'nec');
  if (!nec.length) return { status: 'outside-ims-scope' };
  const uniqueRolls = new Map();
  for (const row of nec) {
    const roll = normalizeRoll(row.roll);
    if (roll) uniqueRolls.set(roll, (uniqueRolls.get(roll) || 0) + 1);
  }
  const rolls = [...uniqueRolls].filter(([, count]) => count === 1).map(([roll]) => roll);
  const report = await readImsAcademicOverview(rolls, start, through).catch(error => {
    console.warn('IMS academic overview unavailable:', error.name);
    return null;
  });
  if (!report) return { status: 'unavailable', eligible: nec.length };

  const cohorts = new Map();
  const departments = new Map();
  const attendanceByRoll = new Map((report.attendance || []).map(row => [normalizeRoll(row.roll), row]));
  for (const student of report.students) {
    const department = String(student.department ?? '').trim() || 'Department unavailable';
    const course = String(student.course ?? '').trim() || null;
    const admissionYear = String(student.admissionYear ?? '').trim() || null;
    const key = JSON.stringify([department, course, admissionYear]);
    const cohort = cohorts.get(key) || { key, department, course, admissionYear, count: 0 };
    cohort.count++;
    cohorts.set(key, cohort);

    const summary = departments.get(department) || { key: department, department, count: 0, recorded: 0, present: 0, absent: 0, latest: null };
    summary.count++;
    const marks = attendanceByRoll.get(normalizeRoll(student.roll));
    if (marks) {
      summary.recorded++;
      summary.present += Number(marks.present);
      summary.absent += Number(marks.absent);
      if (!summary.latest || summary.latest < marks.latest) summary.latest = marks.latest;
    }
    departments.set(department, summary);
  }
  const sort = (a, b) => b.count - a.count || a.department.localeCompare(b.department);
  return {
    status: 'available', eligible: nec.length, matched: report.students.length,
    cohorts: [...cohorts.values()].sort(sort),
    campusAttendance: report.attendance === null ? null : {
      recorded: [...departments.values()].reduce((sum, row) => sum + row.recorded, 0),
      latest: [...departments.values()].map(row => row.latest).filter(Boolean).sort().at(-1) || null,
      departments: [...departments.values()].sort(sort),
    },
  };
}

function filterResidents(rows, query) {
  const fields = { department: 'department', batch: 'batch', cohortHostel: 'hostelId', cohortCollege: 'college', status: 'status' };
  const search = String(query.q || '').trim().toLowerCase();
  return rows.filter(row =>
    Object.entries(fields).every(([param, field]) => query[param] === undefined || String(row[field] ?? '') === query[param]) &&
    (!search || [row.name, row.roll].some(value => String(value ?? '').toLowerCase().includes(search)))
  );
}

// Quick views: residents with two or more late returns in 30 days, or with no hostel mark today.
async function flagResidents(rows, flag) {
  if (!flag) return rows;
  if (!['late', 'unmarked'].includes(flag)) throw fail('Choose a valid quick view.');
  const ids = rows.map(row => row.id);
  const today = schoolToday();
  if (flag === 'late') {
    const since = new Date(Date.now() - 30 * 86400000);
    const late = await Outpass.findAll({ where: { student_id: within(ids), status: 'late_return', return_time: { [Op.gte]: since } },
      attributes: ['student_id', 'hostel_id'], raw: true });
    const counts = new Map();
    const hostelOf = new Map(rows.map(row => [row.id, row.hostelId]));
    for (const row of late) if (hostelOf.get(row.student_id) === row.hostel_id) counts.set(row.student_id, (counts.get(row.student_id) || 0) + 1);
    return rows.filter(row => (counts.get(row.id) || 0) >= 2);
  }
  const marked = await Attendance.findAll({ where: { student_id: within(ids), date: today,
    [Op.or]: [{ is_monthly: false }, { is_monthly: null }] }, attributes: ['student_id', 'hostel_id'], raw: true });
  const hostelOf = new Map(rows.map(row => [row.id, row.hostelId]));
  const done = new Set(marked.filter(row => hostelOf.get(row.student_id) === row.hostel_id).map(row => row.student_id));
  return rows.filter(row => !done.has(row.id));
}

// Names and role labels for staff (or parents) who acted on a record.
async function staffNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const users = await User.findAll({ where: { userId: within(unique) }, attributes: ['userId', 'userName'],
    include: [{ model: Role, as: 'role', attributes: ['roleName'], required: false }] });
  return new Map(users.map(user => [user.userId, { name: user.userName, role: ROLE_LABELS[normalizeRole(user.role)] || null }]));
}

async function roomNumbers(studentIds, hostelIds) {
  if (!studentIds.length) return new Map();
  const rows = await RoomAllotment.findAll({ where: { student_id: within(studentIds), is_active: true }, attributes: ['student_id'],
    include: [{ model: HostelRoom, attributes: ['room_number'], where: { hostel_id: within(hostelIds) } }], raw: true });
  return new Map(rows.map(row => [row.student_id, row['HostelRoom.room_number']]));
}

const read = handler => async (req, res) => {
  try {
    const access = await loadScope(req.user);
    const scope = selectScope(access, req.query);
    await handler(req, res, scope, access);
  } catch (error) {
    if (!error.status) console.error('Oversight report:', error.message);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'The report could not be loaded. Try again.' });
  }
};
const json = (res, data) => res.json({ success: true, data });

async function managementScope(req) {
  if (req.staffWorkspace) throw fail('Open this page in the Admin workspace.', 403);
  if (req.user.role !== 'admin') return loadScope(req.user);
  const hostels = await Hostel.findAll({ attributes: ['id', 'name'], order: [['name', 'ASC']], raw: true });
  return { hostels, colleges: OVERSIGHT_COLLEGES };
}

function management(handler) {
  return [auth, authorize(managementReportRoles), async (req, res) => {
    try {
      const access = await managementScope(req);
      await handler(req, res, access);
    } catch (error) {
      if (!error.status) console.error('Management report:', error);
      res.status(error.status || 500).json({ message: error.status ? error.message : 'Unable to load the report. Try again.' });
    }
  }];
}

router.get('/reports', ...management((req, res, access) => json(res, { ...access, today: schoolToday() })));

async function loadManagementReport(req, access) {
  const config = managementReports.find(report => report.id === req.params.kind);
  if (!config) throw fail('Report not found.', 404);
  const query = req.query;
  const scope = selectScope(access, query);
  const summary = [];
  if (config.id === 'students') {
    const rows = await studentReport(scope, roomNumbers);
    const counts = new Map();
    for (const row of rows.filter(row => row.Status !== 'inactive')) {
      const group = row.Hostel + ' · ' + row.College;
      counts.set(group, (counts.get(group) || 0) + 1);
    }
    return { ...config, rows, summary: [...counts].map(([group, count]) => [group + ' · Current residents', count]) };
  }
  if (config.id === 'attendance') {
    const rows = await attendanceReport(scope, await residents(scope), query, roomNumbers);
    if (query.view === 'monthly') summary.push(['Attendance basis', 'Present and on duty divided by present, on duty and absent']);
    const counts = new Map();
    const statuses = ['Present', 'Absent', 'Approved leave', 'On duty', 'Unmarked'];
    for (const row of rows) {
      for (const status of statuses) {
        const key = row.Hostel + ' · ' + status;
        counts.set(key, (counts.get(key) || 0) + (query.view === 'monthly' ? Number(row[status]) : Number(row.Status === status)));
      }
    }
    summary.push(...counts);
    return { ...config, rows, summary };
  }
  const period = managementPeriod(query.month);
  const checkScope = ids => req.user.role === 'admin' || allowedMessHostels(access, access, ids);
  const rows = [], groups = new Set(), notes = new Set();
  const totals = [['Month', query.month]];
  for (const hostel of scope.hostels) {
    let report;
    try {
      report = await financeReport(config.id, hostel, period, checkScope, req.user.role === 'principal');
    } catch (error) {
      if (!query.hostel && error.status === 403) {
        notes.add('Some shared billing groups are outside your assignment.');
        continue;
      }
      throw error;
    }
    if (groups.has(report.group)) continue;
    groups.add(report.group);
    const group = access.hostels.filter(row => report.coveredIds.includes(row.id)).map(row => row.name).join(' + ') || hostel.name;
    rows.push(...report.rows.map(row => ({ 'Billing scope': group, ...row })));
    totals.push(...report.summary.map(([label, value]) => [group + ' · ' + label, value]));
    if (report.note) notes.add(report.note);
  }
  return { ...config, rows, summary: totals, note: [...notes].join(' ') };
}

function reportVersion(report) {
  return createHash('sha256').update(JSON.stringify(report)).digest('hex');
}

router.get('/reports/:kind', ...management(async (req, res, access) => {
  const report = await loadManagementReport(req, access);
  json(res, { ...report, version: reportVersion(report) });
}));

router.post('/reports/:kind/download', ...management(async (req, res, access) => {
  const { format, version, ...view } = req.body || {};
  if (!managementFormats.some(([value]) => value === format)) throw fail('Choose Excel, PDF or CSV.');
  const report = await loadManagementReport(req, access);
  if (version !== reportVersion(report)) throw fail('The report changed. Refresh the preview before downloading.', 409);
  const tables = exportReportTables(report, view);
  const buffer = format === 'xlsx' ? await reportWorkbook(tables)
    : format === 'pdf' ? await reportPdf(tables, report.title) : reportCsv(tables);
  const filename = report.title.replaceAll(' ', '-') + '.' + format;
  const mime = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', csv: 'text/csv' }[format];
  if (req.query.encoding === 'base64') return json(res, { filename, mime, base64: buffer.toString('base64') });
  res.attachment(filename).type(mime).send(buffer);
}));

const occupancyModels = { Hostel, HostelRoom, RoomType, RoomAllotment, Enrollment, User, RoomRequest, Session };
router.get('/room-occupancy/scope', ...management((req, res, access) => json(res, access.hostels)));
router.get('/room-occupancy', ...management(async (req, res, access) => {
  const hostel = req.query.hostel_id === 'all' ? undefined : req.query.hostel_id;
  const scope = selectScope(access, { hostel });
  const hostelIds = scope.hostels.map(row => row.id);
  const colleges = req.user.role === 'admin' ? null : scope.colleges;
  if (req.query.summary === '1') {
    return json(res, { roomAnalysis: await getDetailedRoomOccupancyAnalysis({ ...occupancyModels, hostelIds, colleges }) });
  }
  const { floor, room_type_id, status, search, category, availability } = req.query;
  const result = await listRoomOccupancyDetails({ ...occupancyModels, hostelIds, floor, roomTypeId: room_type_id, status, search, category, availability });
  if (colleges) {
    const allowed = new Set((await residents(scope)).map(row => row.id));
    for (const room of result.rooms) {
      room.occupants = room.occupants.filter(person => allowed.has(person.userId));
      room.unavailable_by = null;
      room.unavailable_by_name = null;
      room.unavailable_reason = null;
    }
  }
  res.json({ success: true, data: result.rooms, summary: result.summary });
}));

router.use(auth, authorize(OVERSIGHT_ROLES));
router.get('/scope', read((req, res, scope) => json(res, scope)));
router.get('/academics', read(async (req, res, scope) => {
  const month = reportMonth(req.query.month);
  const rows = await residents(scope);
  const groups = Object.fromEntries(['college', 'department', 'batch', 'hostelId'].map(field => [field, groupResidents(rows, field)]));
  const studentIds = within(rows.map(row => row.id));
  const hostelIds = within(scope.hostels.map(hostel => hostel.id));
  const today = schoolToday();
  const through = month.end < today ? month.end : today;
  const range = { [Op.between]: [month.start, through] };
  const [manual, gps, ims] = await Promise.all([
    Attendance.findAll({ where: { hostel_id: hostelIds, student_id: studentIds, date: range,
      [Op.or]: [{ is_monthly: false }, { is_monthly: null }] },
    attributes: ['student_id', 'hostel_id', 'date', 'status', 'reduction_request_id'], order: [['id', 'DESC']] }),
    GPSAttendance.findAll({ where: { hostel_id: hostelIds, user_id: studentIds, attendance_date: range },
      attributes: ['id', 'user_id', 'hostel_id', 'attendance_date', 'status'], order: [['marked_at', 'DESC'], ['id', 'DESC']] }),
    academicOverview(rows, month.start, through),
  ]);
  const byStudent = new Map(rows.map(row => [row.id, row]));
  const byDepartment = new Map(groups.department.map(row => [row.key, { ...row, P: 0, A: 0, OD: 0, marked: 0 }]));
  const marked = new Set();
  for (const day of mergeRecordedAttendance(
    manual.filter(row => byStudent.get(row.student_id)?.hostelId === row.hostel_id),
    gps.filter(row => byStudent.get(row.user_id)?.hostelId === row.hostel_id)
  )) {
    if (!['P', 'A', 'OD'].includes(day.status)) continue;
    const group = byDepartment.get(byStudent.get(day.student_id).department ?? '');
    group[day.status]++;
    if (!marked.has(day.student_id)) group.marked++;
    marked.add(day.student_id);
  }
  const monthKey = month.start.slice(0, 7);
  const localMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' });
  const intakes = rows.filter(row => row.enrolledOn && localMonth.format(new Date(row.enrolledOn)) === monthKey);
  json(res, {
    count: rows.length, groups, month: monthKey, ims,
    newEnrollments: intakes.length, active: rows.filter(row => row.status === 'active').length,
    suspended: rows.filter(row => row.status === 'suspended').length,
    missingDepartment: byDepartment.get('')?.count ?? 0,
    attendance: { marked: marked.size, byDepartment: [...byDepartment.values()] },
  });
}));

router.get('/students', read(async (req, res, scope) => {
  const rows = await residents(scope);
  json(res, { rows: await flagResidents(filterResidents(rows, req.query), req.query.flag), groups: {
    department: groupResidents(rows, 'department'), batch: groupResidents(rows, 'batch'),
  } });
}));

router.get('/students/export', read(async (req, res, scope) => {
  const rows = await flagResidents(filterResidents(await residents(scope), req.query), req.query.flag);
  const quoted = value => {
    let cell = String(value ?? '');
    if (/^\s*[=+@-]|^[\t\r\n]/.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  };
  const csv = [['Student', 'Roll number', 'College', 'Hostel', 'Department', 'Batch', 'Status'],
    ...rows.map(row => [row.name, row.roll, row.college.toUpperCase(), row.hostel, row.department, row.batch, row.status])]
    .map(row => row.map(quoted).join(',')).join('\r\n');
  res.type('text/csv').attachment('student-report.csv').send('\ufeff' + csv);
}));

async function scopedStudent(scope, param) {
  const id = Number(param);
  if (!Number.isSafeInteger(id) || id < 1) throw fail('Student unavailable in this scope.', 404);
  const [student] = await residents(scope, id);
  if (!student) throw fail('Student unavailable in this scope.', 404);
  return student;
}

function studentRoom(student) {
  return RoomAllotment.findOne({
    where: { student_id: student.id, is_active: true }, attributes: ['room_id', 'allotment_date', 'is_active'],
    include: [{ model: HostelRoom, attributes: ['id', 'room_number', 'floor'], where: { hostel_id: student.hostelId },
      include: [{ model: RoomType, attributes: ['name'] }] }],
    order: [['id', 'DESC']],
  });
}

router.get('/students/:id', read(async (req, res, scope) => {
  const student = await scopedStudent(scope, req.params.id);
  const [identity, room] = await Promise.all([
    User.findOne({ where: { userId: student.id, hostel_id: student.hostelId, status: true },
      attributes: ['userId', 'userName', 'userMail', 'profile_picture', 'resident_type', 'status'] }),
    studentRoom(student),
  ]);
  if (!identity) throw fail('Student unavailable in this scope.', 404);
  json(res, { ...identity.toJSON(), roll_number: student.roll, hostel: student.hostel,
    tbl_Enrollment: [{ college: student.college, status: student.status, department: student.department,
      enrollment_date: student.enrolledOn, Session: { name: student.session ?? student.batch } }],
    tbl_RoomAllotments: room ? [room] : [] });
}));

router.get('/students/:id/profile-records', read(async (req, res, scope) => {
  const student = await scopedStudent(scope, req.params.id);
  const allowed = screen => can(req.screenPermissions?.grants, req.user.role, screen === 'mess-fees' || screen === 'warden-reductions' || screen === 'rebate-approvals'
    ? 'oversight-mess' : 'oversight-hostel');
  json(res, await readStudentProfileRecords({ hostel_id: student.hostelId, student_id: student.id, allowed,
    enrollment: { college: student.college, roll_number: student.roll, status: student.status } }));
}));

router.get('/students/:id/monthly-attendance', read(async (req, res, scope) => {
  const student = await scopedStudent(scope, req.params.id);
  res.json({ success: true, ...await readStudentMonthlyAttendance(student.hostelId, student.id) });
}));

router.get('/students/:id/roommates', read(async (req, res, scope) => {
  const student = await scopedStudent(scope, req.params.id);
  const room = await studentRoom(student);
  if (!room) return json(res, []);
  const allotments = await RoomAllotment.findAll({ where: { room_id: room.room_id, is_active: true },
    attributes: ['student_id'], raw: true });
  const ids = new Set(allotments.map(row => row.student_id));
  const roommates = (await residents({ ...scope, hostels: scope.hostels.filter(value => value.id === student.hostelId) }))
    .filter(row => row.id !== student.id && ids.has(row.id));
  json(res, roommates.map(row => ({ userId: row.id, userName: row.name, roll_number: row.roll })));
}));

router.get('/hostel', read(async (req, res, scope) => {
  const period = datePeriod(req.query.date || schoolToday());
  const end = new Date(period.date + 'T23:59:59.999+05:30');
  const start = new Date(period.start + 'T00:00:00+05:30');
  const rows = await residents(scope);
  const byStudent = new Map(rows.map(row => [row.id, row]));
  const studentFilter = { student_id: within([...byStudent.keys()]) };
  const hostelFilter = { hostel_id: within(scope.hostels.map(hostel => hostel.id)) };
  if (period.date > schoolToday()) throw fail('Choose today or an earlier date.');
  const [attendance, exits, reductions, complaints, allotments, sessions, gpsMarks] = await Promise.all([
    Attendance.findAll({ where: { ...studentFilter, ...hostelFilter, [Op.or]: [{ is_monthly: false }, { is_monthly: null }],
      date: { [Op.between]: [period.start, period.date] } }, attributes: ['id', 'student_id', 'hostel_id', 'date', 'status'], order: [['id', 'DESC']], raw: true }),
    Outpass.findAll({ where: { ...studentFilter, ...hostelFilter, [Op.or]: [
      { status: 'pending' }, { exit_time: { [Op.ne]: null }, return_time: null },
      { status: 'late_return', return_time: { [Op.between]: [start, end] } },
    ] }, attributes: ['id', 'student_id', 'hostel_id', 'status', 'purpose', 'destination', 'from_date', 'exit_time', 'to_date', 'return_time',
      'approved_by', 'approved_date', 'late_return_cleared_at', 'late_return_cleared_by', 'late_return_clearance_reason'], raw: true }),
    DayReductionRequest.findAll({ where: { ...studentFilter, ...hostelFilter, status: within(['pending_admin', 'needs_correction']) },
      attributes: ['id', 'student_id', 'hostel_id', 'status'], raw: true }),
    Complaint.findAll({ where: { ...studentFilter, status: within(['submitted', 'in_progress']) },
      attributes: ['id', 'student_id', 'subject', 'description', 'category', 'priority', 'status', 'assigned_to', 'photos', 'createdAt', 'updatedAt'],
      order: [['createdAt', 'ASC']], raw: true }),
    RoomAllotment.findAll({ where: { ...studentFilter, is_active: true }, attributes: ['student_id'],
      include: [{ model: HostelRoom, attributes: ['hostel_id', 'room_number'], where: hostelFilter }], raw: true }),
    GPSAttendanceSession.findAll({ where: { ...hostelFilter, attendance_date: period.date },
      attributes: ['id', 'hostel_id', 'session', 'end_time', 'closed_at'], raw: true }),
    GPSAttendance.findAll({ where: { ...hostelFilter, user_id: within([...byStudent.keys()]), attendance_date: period.date },
      attributes: ['hostel_id', 'user_id', 'session'], raw: true }),
  ]);
  const inResidentHostel = row => row.hostel_id == null || byStudent.get(row.student_id)?.hostelId === row.hostel_id;
  // Who approved each gate pass, who cleared a late return, the parent's decision, and who handles each complaint.
  const parentDecisions = exits.length ? await OutpassParentDecision.findAll({ where: { outpass_id: within(exits.map(row => row.id)) },
    attributes: ['outpass_id', 'parent_id', 'decision', 'updatedAt'], raw: true }) : [];
  const staff = await staffNames([...exits.flatMap(row => [row.approved_by, row.late_return_cleared_by]),
    ...complaints.map(row => row.assigned_to), ...parentDecisions.map(row => row.parent_id)]);
  const parentOf = new Map(parentDecisions.map(row => [row.outpass_id, {
    ...(staff.get(row.parent_id) || { name: null }), role: 'Parent', decision: row.decision, at: row.updatedAt }]));
  const gatePass = row => ({
    purpose: row.purpose, destination: row.destination, from: row.from_date,
    approvedBy: row.approved_by ? staff.get(row.approved_by) || { name: null } : null, approvedAt: row.approved_date,
    parent: parentOf.get(row.id) || null,
    clearedBy: row.late_return_cleared_by ? staff.get(row.late_return_cleared_by) || { name: null } : null,
    clearedAt: row.late_return_cleared_at, clearanceReason: row.late_return_clearance_reason,
  });
  const complaintDetails = row => ({
    subject: row.subject, body: row.description, category: row.category, priority: row.priority,
    raisedAt: row.createdAt, updatedAt: row.updatedAt, assignedTo: row.assigned_to ? staff.get(row.assigned_to) || { name: null } : null,
    photoCount: Array.isArray(row.photos) ? row.photos.length : 0,
  });
  const roomOf = new Map(allotments.filter(row => byStudent.get(row.student_id)?.hostelId === row['HostelRoom.hostel_id'])
    .map(row => [row.student_id, row['HostelRoom.room_number']]));
  const withRoom = student => student && { ...student, room: roomOf.get(student.id) ?? null };
  const entry = (row, type, description) => ({
    key: type + '-' + row.id, student: withRoom(byStudent.get(row.student_id)), description,
    status: row.status, exit: row.exit_time, due: row.to_date, returned: row.return_time,
  });
  const outside = exits.filter(row => row.exit_time && !row.return_time && inResidentHostel(row));
  const now = new Date();
  const trips=await ExitRequest.findAll({where:{...studentFilter,...hostelFilter,college:within(scope.colleges),
    status:['Currently outside','Overdue']}});
  const campusTrips=trips.filter(row=>inResidentHostel(row)&&activeCampus(row)&&
    ['View','Notify','Approve'].includes(access(row.snapshot,'Checkout',ROLE_LABELS[req.user.role])))
    .map(row=>({...entry(row,'checkout','Hostel checkout'),campus:campusSummary(row),
      exit:lastHostelEvent(row).at,due:new Date(expectedReturn(row)),status:movementStatus(row,+now)}));
  const pastDue = outside.filter(row => new Date(row.to_date) < now);
  const graceMinutes = new Map(await Promise.all([...new Set(pastDue.map(row => row.hostel_id))].map(async id => {
    const { configuration } = await getHostelWorkflowSettings(id);
    return [id, configuration.outpass.late_return_grace_minutes];
  })));
  const records = new Map();
  for (const row of attendance.filter(inResidentHostel)) {
    const key = row.date + ':' + row.student_id;
    if (!records.has(key)) records.set(key, row);
  }
  const trend = new Map();
  for (const row of records.values()) {
    const day = trend.get(row.date) || { date: row.date, P: 0, A: 0, OD: 0 };
    day[row.status]++;
    trend.set(row.date, day);
  }
  const occupied = new Set(allotments.filter(row => byStudent.get(row.student_id)?.hostelId === row['HostelRoom.hostel_id']).map(row => row.student_id));
  const unmarked = rows.filter(row => !records.has(period.date + ':' + row.id));
  const markedGps = new Set(gpsMarks.map(row => [row.hostel_id, row.session, row.user_id].join(':')));
  const unmarkedSessions = sessions.flatMap(session => {
    if (!session.closed_at && new Date(session.end_time) > now) return [];
    const missing = rows.filter(row => row.hostelId === session.hostel_id && !markedGps.has([row.hostelId, session.session, row.id].join(':')));
    return missing.length ? [{
      key: session.id, name: session.session, hostel: missing[0].hostel,
      description: missing.length + (missing.length === 1 ? ' resident unmarked' : ' residents unmarked'),
    }] : [];
  });
  json(res, {
    date: period.date, asOf: now, attendance: [...trend.values()].sort((a, b) => a.date.localeCompare(b.date)),
    occupied: rows.filter(row => occupied.has(row.id)).map(withRoom), residents: rows.length,
    unmarked: unmarked.map(withRoom), unmarkedSessions,
    outside: outside.map(row => ({ ...entry(row, 'outpass', 'Gate pass'), ...gatePass(row) })).concat(campusTrips),
    overdue: pastDue.filter(row => now.getTime() > new Date(row.to_date).getTime() + graceMinutes.get(row.hostel_id) * 60000)
      .map(row => ({ ...entry(row, 'outpass', 'Return deadline passed'), ...gatePass(row) })).concat(campusTrips.filter(t=>t.status==='Overdue')),
    late: exits.filter(row => row.status === 'late_return' && inResidentHostel(row))
      .map(row => ({ ...entry(row, 'outpass', 'Late return'), ...gatePass(row) })),
    pending: [
      ...exits.filter(row => row.status === 'pending' && inResidentHostel(row))
        .map(row => ({ ...entry(row, 'outpass', 'Gate pass'), ...gatePass(row) })),
      ...reductions.filter(inResidentHostel).map(row => entry(row, 'reduction', 'Mess reduction')),
    ],
    complaints: complaints.map(row => ({ ...entry(row, 'complaint', row.subject), ...complaintDetails(row) })),
  });
}));

async function allowedMessHostels(scope, access, hostelIds) {
  const assigned = new Set(access.hostels.map(hostel => hostel.id));
  if (!hostelIds.every(id => assigned.has(Number(id)))) return false;
  const outside = await Enrollment.count({ where: {
    hostel_id: within(hostelIds), status: within(residentStatuses),
    [Op.or]: [{ college: null }, { college: { [Op.notIn]: scope.colleges } }],
  } });
  return outside === 0;
}

async function rateFor(hostel, start, scope, access) {
  const period = datePeriod(start);
  if (!await allowedMessHostels(scope, access, [hostel.id])) return null;
  const report = await loadDailyRateReport(hostel.id, period.month, period.year);
  const data = report.data;
  if (!data || data.dailyRate == null || !Number.isFinite(Number(data.dailyRate)) ||
     (!report.approvedStatement && !data.rateOnly && !Number(data.totalManDays))) return null;
  const hostelIds = data.coveredHostelIds || data.sharedSummary?.hostelIds || (data.billingMode === 'shared' ? [] : [hostel.id]);
  if (!hostelIds.length || !await allowedMessHostels(scope, access, hostelIds)) return null;
  const source = report.approvedStatement || data.finalized || data.legacyFinalized ? 'Finalized'
    : data.rateOnly ? 'Historical monthly rate' : 'Calculated';
  const scopeLabel = data.billingMode === 'shared'
    ? 'Shared mess · ' + access.hostels.filter(row => hostelIds.includes(row.id)).map(row => row.name).join(' + ')
    : hostel.name;
  return { value: Number(data.dailyRate), month: start.slice(0, 7), source, scope: scopeLabel,
    spend: data.rateOnly ? null : Number(data.foodExpenses ?? data.totalExpenses ?? 0),
    manDays: data.rateOnly ? null : Number(data.totalManDays || 0), data };
}

const publicRate = rate => {
  if (!rate) return rate;
  const { data, ...rest } = rate;
  return rest;
};

// Mess bills for the month: collected, outstanding and who still owes.
async function messFees(hostel, period, people) {
  const bills = await MessBill.findAll({ where: { hostel_id: hostel.id, month: period.month, year: period.year },
    attributes: ['id', 'student_id', 'amount', 'status', 'due_date', 'updatedAt'], raw: true });
  if (!bills.length) return { status: 'not-generated' };
  const rooms = await roomNumbers(bills.map(row => row.student_id), [hostel.id]);
  const users = new Map((await User.findAll({ where: { userId: within(bills.map(row => row.student_id)) },
    attributes: ['userId', 'userName', 'roll_number'], raw: true })).map(row => [row.userId, row]));
  const now = new Date();
  const sum = rows => Math.round(rows.reduce((total, row) => total + Number(row.amount), 0) * 100) / 100;
  const paid = bills.filter(row => row.status === 'paid');
  const unpaid = bills.filter(row => row.status !== 'paid');
  const isOverdue = row => row.status === 'overdue' || new Date(row.due_date) < now;
  const overdue = unpaid.filter(isOverdue);
  const student = id => {
    const known = people.get(id);
    const user = users.get(id);
    return { id, name: known?.name || user?.userName || 'Student ' + id, roll: known?.roll || user?.roll_number || null,
      room: rooms.get(id) ?? null, hostel: hostel.name };
  };
  return {
    status: 'generated',
    billed: { count: bills.length, amount: sum(bills) },
    paid: { count: paid.length, amount: sum(paid) },
    unpaid: { count: unpaid.length, amount: sum(unpaid) },
    overdue: { count: overdue.length, amount: sum(overdue) },
    dueDate: bills.map(row => row.due_date).sort()[0],
    dues: unpaid.map(row => ({ key: 'bill-' + row.id, student: student(row.student_id), amount: Number(row.amount),
      dueDate: row.due_date, overdue: isOverdue(row) })).sort((a, b) => b.amount - a.amount || a.student.name.localeCompare(b.student.name)),
  };
}

async function messComplaints(period, people) {
  const ids = [...people.keys()];
  if (!ids.length) return { open: [], raised: 0, resolved: 0 };
  const monthEnd = new Date(Date.UTC(period.year, period.month, 1)).toISOString().slice(0, 10);
  const inMonth = { createdAt: { [Op.gte]: new Date(period.start + 'T00:00:00+05:30'), [Op.lt]: new Date(monthEnd + 'T00:00:00+05:30') } };
  const base = { student_id: within(ids), category: 'mess' };
  const [open, raised, resolved] = await Promise.all([
    Complaint.findAll({ where: { ...base, status: within(['submitted', 'in_progress']) },
      attributes: ['id', 'student_id', 'subject', 'description', 'category', 'priority', 'status', 'assigned_to', 'photos', 'createdAt', 'updatedAt'],
      order: [['createdAt', 'ASC']], raw: true }),
    Complaint.count({ where: { ...base, ...inMonth } }),
    Complaint.count({ where: { ...base, ...inMonth, status: within(['resolved', 'closed']) } }),
  ]);
  return { open, raised, resolved };
}

async function lowStock(hostel, policy) {
  let where;
  try {
    where = policy.mode === 'shared' ? { inventory_id: policy.inventory_id } : await inventoryScope(hostel.id);
  } catch (error) {
    if (error.status === 409) return null;
    throw error;
  }
  const rows = await ItemStock.findAll({ where: { ...where, minimum_stock: { [Op.gt]: 0 } },
    attributes: ['id', 'current_stock', 'minimum_stock', 'last_purchase_date'],
    include: [{ model: Item, attributes: ['name'], include: [{ model: UOM, as: 'UOM', attributes: ['abbreviation'] }] }] });
  const tracked = rows.length;
  const low = rows.filter(row => Number(row.current_stock) <= Number(row.minimum_stock)).map(row => ({
    key: 'stock-' + row.id, item: row.Item?.name || 'Item', unit: row.Item?.UOM?.abbreviation || '',
    current: Number(row.current_stock), minimum: Number(row.minimum_stock), lastPurchase: row.last_purchase_date,
  })).sort((a, b) => a.current / a.minimum - b.current / b.minimum || a.item.localeCompare(b.item));
  return { tracked, low };
}

function reportMonth(value) {
  const month = value ?? schoolToday().slice(0, 7);
  if (typeof month !== 'string' || !/^20\d\d-\d\d$/.test(month)) throw fail('Choose a valid month.');
  const period = consumptionMonth(month + '-01');
  if (period.start > schoolToday()) throw fail('Choose the current month or an earlier month.');
  return period;
}

router.get('/mess', read(async (req, res, scope, access) => {
  const period = reportMonth(req.query.month);
  const month = period.start.slice(0, 7);
  if (scope.hostels.length !== 1) {
    const previousStart = new Date(Date.UTC(period.year, period.month - 2, 1)).toISOString().slice(0, 10);
    const safeRate = (hostel, start) => rateFor(hostel, start, scope, access).catch(error => {
      if (error.status === 409) return null;
      throw error;
    });
    const hostels = await Promise.all(scope.hostels.map(async hostel => {
      const [current, previous] = await Promise.all([safeRate(hostel, period.start), safeRate(hostel, previousStart)]);
      return { id: hostel.id, name: hostel.name, rate: publicRate(current),
        previous: previous?.scope === current?.scope ? publicRate(previous) : null };
    }));
    return json(res, { month, status: 'all-hostels', hostels });
  }
  const [hostel] = scope.hostels;
  const policy = await hostelPolicy(hostel.id, period.start);
  const rate = await rateFor(hostel, period.start, scope, access);
  const historyStarts = Array.from({ length: 3 }, (_, index) =>
    new Date(Date.UTC(period.year, period.month - 4 + index, 1)).toISOString().slice(0, 10));
  const history = rate ? await Promise.all(historyStarts.map(start =>
    rateFor(hostel, start, scope, access).catch(error => {
      if (error.status === 409) return null;
      throw error;
    }))) : [];
  const trend = (rate ? [...history, rate].filter(value => value?.scope === rate.scope && value?.source === rate.source) : [])
    .map(publicRate);
  const previous = history.at(-1)?.scope === rate?.scope ? history.at(-1) : null;
  const breakdown = rate && rateBreakdown(rate.data);
  // An open month sets spending so far against the whole month's man-days, so comparing it with a closed month misleads.
  if (breakdown && rate.source === 'Calculated' && month === schoolToday().slice(0, 7)) breakdown.inProgress = true;
  else if (breakdown && previous?.spend != null && previous.manDays) breakdown.previous = { food: previous.spend, manDays: previous.manDays, rate: previous.value };
  const ownHostel = await allowedMessHostels(scope, access, [hostel.id]);
  const people = ownHostel ? new Map((await residents({ ...scope, hostels: [hostel] })).map(row => [row.id, row])) : null;
  const [fees, complaintRows] = ownHostel ? await Promise.all([messFees(hostel, period, people), messComplaints(period, people)]) : [null, null];
  let complaints = null;
  if (complaintRows) {
    const staff = await staffNames(complaintRows.open.map(row => row.assigned_to));
    const rooms = await roomNumbers(complaintRows.open.map(row => row.student_id), [hostel.id]);
    complaints = { raised: complaintRows.raised, resolved: complaintRows.resolved, open: complaintRows.open.map(row => ({
      key: 'complaint-' + row.id, status: row.status, description: row.subject,
      student: people.get(row.student_id) && { ...people.get(row.student_id), room: rooms.get(row.student_id) ?? null },
      subject: row.subject, body: row.description, category: row.category, priority: row.priority,
      raisedAt: row.createdAt, updatedAt: row.updatedAt, assignedTo: row.assigned_to ? staff.get(row.assigned_to) || { name: null } : null,
      photoCount: Array.isArray(row.photos) ? row.photos.length : 0,
    })) };
  }
  const details = { fees, complaints, breakdown: breakdown || null };
  const consumptionIds = policy.mode === 'shared' ? policy.hostel_ids : [hostel.id];
  if (!await allowedMessHostels(scope, access, consumptionIds)) {
    return json(res, { month, rate: publicRate(rate), trend, consumption: null, stock: null, ...details });
  }
  const inventory = policy.mode === 'shared' ? await Inventory.findByPk(policy.inventory_id, { attributes: ['name'] }) : null;
  const currentItems = await consumptionItems(policy, hostel, period, consumptionIds);
  const previousPeriod = consumptionMonth(historyStarts.at(-1));
  const previousPolicy = currentItems.length ? await hostelPolicy(hostel.id, previousPeriod.start).catch(error => {
    if (error.status === 409) return null;
    throw error;
  }) : null;
  const priorIds = previousPolicy?.mode === 'shared' ? previousPolicy.hostel_ids : [hostel.id];
  const sameScope = previousPolicy && policy.mode === previousPolicy.mode && policy.inventory_id === previousPolicy.inventory_id
    && priorIds.length === consumptionIds.length && priorIds.every(id => consumptionIds.includes(id));
  const previousItems = currentItems.length && sameScope && await allowedMessHostels(scope, access, priorIds)
    ? await consumptionItems(previousPolicy, hostel, previousPeriod, priorIds) : [];
  const catalog = await Item.findAll({ where: { id: within(currentItems.map(row => row.itemId)) }, attributes: ['id'],
    include: [{ model: ItemCategory, as: 'tbl_ItemCategory', attributes: ['name'] }] });
  const categories = new Map(catalog.map(item => [item.id, item.tbl_ItemCategory?.name]));
  const consumption = {
    scope: policy.mode === 'shared' ? 'Shared inventory · ' + (inventory?.name || access.hostels.filter(row => consumptionIds.includes(row.id)).map(row => row.name).join(' + ')) : hostel.name,
    previousMonth: previousPeriod.start.slice(0, 7),
    ...compareConsumptionPrices(currentItems, previousItems, categories),
  };
  const stock = await lowStock(hostel, policy);
  json(res, { month, rate: publicRate(rate), trend, consumption, stock, ...details });
}));

async function consumptionItems(policy, hostel, period, consumptionIds) {
  const [daily, monthly, imported] = await Promise.all([
    DailyConsumption.findAll({ where: dailyConsumptionInScope(policy, hostel.id, period),
      attributes: ['item_id', 'unit', 'quantity_consumed', 'total_cost'],
      include: [{ model: Item, as: 'tbl_Item', attributes: ['name'] }, { model: UOM, as: 'UOM', attributes: ['abbreviation'] }] }),
    findMonthlyConsumption(policy, hostel.id, period),
    policy.mode === 'shared' ? importedMonthlyConsumption(policy.inventory_id, period, undefined, [{ model: Item, attributes: ['name'] }]) : [],
  ]);
  const items = new Map();
  const record = (id, name, unit, quantity, cost) => {
    const key = id + ':' + String(unit).trim().toLowerCase();
    const row = items.get(key) || { key, itemId: Number(id), item: name, unit, quantity: 0, cost: 0, priceAvailable: true };
    if (cost == null || !Number.isFinite(Number(cost))) row.priceAvailable = false;
    row.quantity += Number(quantity);
    row.cost += Number(cost);
    items.set(key, row);
  };
  for (const row of daily) record(row.item_id, row.tbl_Item?.name || 'Item ' + row.item_id,
    row.UOM?.abbreviation || String(row.unit), row.quantity_consumed, row.total_cost);
  for (const row of monthly?.items || []) record(row.item_id, row.name, row.unit, row.quantity, row.cost);
  if (!monthly && !daily.length && imported.every(row => consumptionIds.includes(row.hostel_id))) for (const row of imported) {
    record(row.item_id, row.Item?.name || 'Item ' + row.item_id, row.unit, row.quantity,
      row.unit_price == null ? null : Number(row.quantity) * Number(row.unit_price));
  }
  return [...items.values()].sort((a, b) => a.item.localeCompare(b.item));
}

export default router;
