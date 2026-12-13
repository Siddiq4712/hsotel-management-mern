// Sample data for the Principal and Associate Warden pages (Today, Hostel Overview, Mess Overview, Students and Reports).
//
//   node scripts/seed-oversight-sample.mjs           create or refresh the sample data
//   node scripts/seed-oversight-sample.mjs --remove  delete all sample data
//
// Everything lives in its own "Sample Hostel (Demo)" with sample users, so real hostels and accounts are untouched.
// Sample logins (local development only; sign in with the email, password from SAMPLE_PASSWORD, default below):
//   sample.associate@sample.invalid  Associate Warden scoped to the sample hostel
//   sample.principal@sample.invalid  Principal scoped to NEC (also sees real NEC hostels)
//   sample.warden@sample.invalid     Warden of the sample hostel
// Dates are relative to today (Asia/Kolkata), so rerun the script to refresh "today".
// Mess: the last three months are finalized with a rate breakdown; last month also has mess bills (open Mess Overview
// for last month to see fee collection). This month's rate is calculated live from sample expenses.
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import {
  initAssociations, AdditionalIncome, Attendance, Complaint, Enrollment, ExpenseType, GPSAttendance, GPSAttendanceSession, Hostel,
  HostelRoom, IncomeType, Inventory, InventoryHostel, Item, ItemStock, Leave, MessBill, MessBillingSnapshot, MessDailyExpense,
  Outpass, OutpassParentDecision, ParentStudent, Role, RoomAllotment, RoomType, Session, User,
} from '../models/index.js';
import { InventoryBillingPolicy } from '../models/inventoryBilling.js';

initAssociations();

const HOSTEL_NAME = 'Sample Hostel (Demo)';
const INVENTORY_NAME = 'Sample Inventory (Demo)';
const PASSWORD = process.env.SAMPLE_PASSWORD || 'Sample@Demo2026';
const MAIL_DOMAIN = '@sample.invalid';
const remove = process.argv.includes('--remove');

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const today = localDate.format(new Date());
const dayOffset = (days, from = today) => {
  const date = new Date(from + 'T12:00:00+05:30');
  date.setUTCDate(date.getUTCDate() + days);
  return localDate.format(date);
};
const at = (date, clock) => new Date(`${date}T${clock}:00+05:30`);
// Raw queries format Date objects in local time; the app stores UTC, so pass UTC text.
const utc = date => date.toISOString().slice(0, 19).replace('T', ' ');
const hoursAgo = hours => new Date(Date.now() - hours * 3600000);
const hoursAhead = hours => new Date(Date.now() + hours * 3600000);

// Deterministic so every run produces the same picture.
let seed = 20261213;
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

const students = [
  ['Arjun Krishnan', 'CSE', 2023], ['Karthik Raman', 'CSE', 2024], ['Vignesh Subramanian', 'ECE', 2023],
  ['Pranav Iyer', 'MECH', 2025], ['Sanjay Kumar', 'EEE', 2024], ['Rahul Venkatesh', 'IT', 2023],
  ['Harish Babu', 'CSE', 2025], ['Dinesh Murugan', 'ECE', 2024], ['Aravind Selvam', 'MECH', 2023],
  ['Gokul Rajan', 'IT', 2025], ['Naveen Chandran', 'CSE', 2024], ['Surya Prakash', 'EEE', 2023],
  ['Manoj Pandian', 'ECE', 2025], ['Ashwin Sekar', 'CSE', 2023], ['Bharath Ganesan', 'IT', 2024],
  ['Deepak Natarajan', 'MECH', 2024], ['Hari Shankar', 'CSE', 2025], ['Kishore Mani', 'ECE', 2023],
  ['Lokesh Ravi', 'EEE', 2025], ['Mukesh Anand', 'IT', 2024],
];

async function removeSample(transaction, { keepHostel }) {
  const hostel = await Hostel.findOne({ where: { name: HOSTEL_NAME }, transaction });
  const users = await User.findAll({ where: { userMail: { [Op.like]: '%' + MAIL_DOMAIN } }, attributes: ['userId'], transaction });
  const userIds = users.map(user => user.userId);
  const hostelId = hostel?.id ?? -1;
  const byStudent = { student_id: { [Op.in]: userIds.length ? userIds : [-1] } };
  const outpasses = await Outpass.findAll({ where: { [Op.or]: [byStudent, { hostel_id: hostelId }] }, attributes: ['id'], transaction });
  await OutpassParentDecision.destroy({ where: { outpass_id: { [Op.in]: outpasses.map(row => row.id).concat(-1) } }, transaction });
  const inventory = await Inventory.findOne({ where: { name: INVENTORY_NAME }, transaction });
  const inSample = { [Op.or]: [{ hostel_id: hostelId }, { inventory_id: inventory?.id ?? -1 }] };
  for (const model of [MessBill, MessBillingSnapshot]) await model.destroy({ where: { hostel_id: hostelId }, transaction });
  // Expenses and income are stamped with the inventory, so they go before it.
  for (const model of [MessDailyExpense, AdditionalIncome, ItemStock]) await model.destroy({ where: inSample, transaction });
  await InventoryHostel.destroy({ where: { hostel_id: hostelId }, transaction });
  if (inventory) await InventoryBillingPolicy.destroy({ where: { inventory_id: inventory.id }, transaction });
  if (inventory) await inventory.destroy({ transaction });
  await GPSAttendance.destroy({ where: { hostel_id: hostelId }, transaction });
  await GPSAttendanceSession.destroy({ where: { hostel_id: hostelId }, transaction });
  await Attendance.destroy({ where: { [Op.or]: [byStudent, { hostel_id: hostelId }] }, transaction });
  await Outpass.destroy({ where: { [Op.or]: [byStudent, { hostel_id: hostelId }] }, transaction });
  await Leave.destroy({ where: { [Op.or]: [byStudent, { hostel_id: hostelId }] }, transaction });
  await Complaint.destroy({ where: byStudent, transaction });
  await ParentStudent.destroy({ where: byStudent, transaction });
  const rooms = await HostelRoom.findAll({ where: { hostel_id: hostelId }, attributes: ['id'], transaction });
  await RoomAllotment.destroy({ where: { [Op.or]: [byStudent, { room_id: { [Op.in]: rooms.map(row => row.id).concat(-1) } }] }, transaction });
  await HostelRoom.destroy({ where: { hostel_id: hostelId }, transaction });
  await RoomType.destroy({ where: { hostel_id: hostelId }, transaction });
  await Enrollment.destroy({ where: { [Op.or]: [byStudent, { hostel_id: hostelId }] }, transaction });
  await Session.destroy({ where: { hostel_id: hostelId }, transaction });
  if (userIds.length) await User.destroy({ where: { userId: { [Op.in]: userIds } }, transaction });
  if (hostel && !keepHostel) {
    try {
      await sequelize.transaction({ transaction }, inner => hostel.destroy({ transaction: inner }));
    } catch {
      // Other modules may have created settings rows for the hostel; hide it instead.
      await hostel.update({ is_active: false }, { transaction });
    }
  }
  return { hostel, users: userIds.length };
}

async function createSample(transaction) {
  const roles = Object.fromEntries((await Role.findAll({ transaction })).map(role => [role.roleName.toLowerCase(), role.roleId]));
  for (const name of ['student', 'warden', 'parent', 'principal', 'associate warden']) {
    if (!roles[name]) throw new Error(`Role "${name}" is missing. Run the app once so roles are created.`);
  }
  const [hostel] = await Hostel.findOrCreate({ where: { name: HOSTEL_NAME },
    defaults: { capacity: 40, address: 'Sample data for oversight pages', parent_approval_required: true }, transaction });
  await hostel.update({ is_active: true, parent_approval_required: true }, { transaction });
  const password = await bcrypt.hash(PASSWORD, 10);
  const account = (username, name, role, extra = {}) => User.create({
    userName: name, userMail: username + MAIL_DOMAIN, password, roleId: roles[role], resident_type: 'staff',
    status: true, must_change_password: false, ...extra,
  }, { transaction });

  // Sign in with the email, e.g. "sample.warden@sample.invalid".
  const warden = await account('sample.warden', 'Meena Rajasekar', 'warden', { hostel_id: hostel.id });
  const deputy = await account('sample.deputy', 'Arun Prakash', 'warden', { hostel_id: hostel.id });
  const parent = await account('sample.parent', 'Lakshmi Narayanan', 'parent');
  await account('sample.principal', 'Sample Principal', 'principal', { oversight_scope: { colleges: ['nec'], hostelIds: [] } });
  await account('sample.associate', 'Sample Associate Warden', 'associate warden',
    { oversight_scope: { colleges: ['nec'], hostelIds: [hostel.id] } });

  const roomType = await RoomType.create({ name: 'Sample Double', capacity: 2, hostel_id: hostel.id }, { transaction });
  const rooms = [];
  for (let index = 0; index < 10; index++) {
    rooms.push(await HostelRoom.create({ hostel_id: hostel.id, room_type_id: roomType.id, room_number: 'S-' + (101 + index), floor: 1 }, { transaction }));
  }

  const monthStart = today.slice(0, 8) + '01';
  const batches = {};
  for (const year of [...new Set(students.map(row => row[2]))]) {
    // Batches are unique per college, year and gender: reuse a real one (read only) when it exists.
    batches[year] = await Session.findOne({ where: { college: 'nec', erp_batch_year: year, gender: 'male' }, transaction }) || await Session.create({ name: `SAMPLE ${year}-${year + 4}`, erp_batch_year: year, college: 'nec', gender: 'male',
      hostel_id: hostel.id, default_room_type_id: roomType.id, start_date: `${year}-06-01`, end_date: `${year + 4}-05-31` }, { transaction });
  }
  const residents = [];
  for (const [index, [name, department, batch]] of students.entries()) {
    const roll = `SAMPLE-NEC-${String(index + 1).padStart(3, '0')}`;
    const user = await User.create({
      userName: name, userMail: `sample.student${index + 1}${MAIL_DOMAIN}`, password, roleId: roles.student, resident_type: 'student',
      roll_number: roll, hostel_id: hostel.id, department_name: department, gender: 'male', status: true,
    }, { transaction });
    const suspended = index === 7 || index === 15;
    await Enrollment.create({
      student_id: user.userId, roll_number: roll, hostel_id: hostel.id, session_id: batches[batch].id, erp_batch_year: batch, college: 'nec', department,
      status: suspended ? 'suspended' : 'active', requires_bed: true,
      enrollment_date: index < 3 ? at(dayOffset(-2 - index), '10:00') : at(`${batch}-07-01`, '10:00'),
    }, { transaction });
    // Two residents are still waiting for a room.
    if (index < 18) {
      const room = rooms[Math.floor(index / 2)];
      await RoomAllotment.create({ student_id: user.userId, room_id: room.id, allotted_by: warden.userId,
        allotment_date: at(monthStart, '09:00') }, { transaction });
      await room.update({ occupancy_count: room.occupancy_count + 1, is_occupied: true }, { transaction });
    }
    residents.push(user);
  }
  await ParentStudent.create({ parent_id: parent.userId, student_id: residents[0].userId }, { transaction });

  // Daily attendance from the 1st through yesterday for everyone; today only 14 of 20 are marked.
  const marks = [];
  for (let date = monthStart; date <= today; date = dayOffset(1, date)) {
    for (const [index, student] of residents.entries()) {
      if (date === today && index >= 14) continue;
      const roll = random();
      marks.push({ student_id: student.userId, hostel_id: hostel.id, date, marked_by: warden.userId, is_monthly: false,
        status: roll < 0.84 ? 'P' : roll < 0.93 ? 'A' : 'OD', reason: null });
    }
  }
  await Attendance.bulkCreate(marks.map(row => row.status === 'OD' ? { ...row, reason: 'NSS' } : row), { transaction });

  // A closed morning GPS session where five residents did not check in.
  const gps = await GPSAttendanceSession.create({ hostel_id: hostel.id, attendance_date: today, session: 'MORNING',
    start_time: at(today, '06:00'), end_time: at(today, '07:00'), closed_at: at(today, '07:05'), is_active: false,
    geofence_lat: 11.0168, geofence_lng: 76.9558, created_by: warden.userId }, { transaction });
  await GPSAttendance.bulkCreate(residents.slice(0, 15).map((student, index) => ({
    user_id: student.userId, hostel_id: hostel.id, attendance_date: today, session: gps.session, latitude: 11.0168, longitude: 76.9558,
    distance: 20 + index, status: 'P', device_id: 'sample-device-' + index, marked_at: at(today, '06:1' + (index % 10)),
  })), { transaction });

  // Gate passes: overdue, outside, late returns this month, pending and completed.
  const pass = (student, fields) => Outpass.create({ student_id: student.userId, hostel_id: hostel.id, ...fields }, { transaction });
  const approved = (by = warden, hoursBefore = 1, base = new Date()) => ({ approved_by: by.userId,
    approved_date: new Date(new Date(base).getTime() - hoursBefore * 3600000) });
  const overdue1 = await pass(residents[0], { purpose: 'Medical appointment', destination: 'KMCH Hospital, Coimbatore', status: 'outside',
    from_date: hoursAgo(9), exit_time: hoursAgo(8.5), to_date: hoursAgo(4), ...approved(warden, 1, hoursAgo(9)) });
  await pass(residents[3], { purpose: 'Visiting relatives', destination: 'Tiruppur', status: 'outside',
    from_date: hoursAgo(28), exit_time: hoursAgo(27), to_date: hoursAgo(6), ...approved(deputy, 2, hoursAgo(28)) });
  const outside1 = await pass(residents[5], { purpose: 'Shopping', destination: 'Brookefields Mall', status: 'outside',
    from_date: hoursAgo(2), exit_time: hoursAgo(1.5), to_date: hoursAhead(3), ...approved(warden, 0.5, hoursAgo(2)) });
  await pass(residents[9], { purpose: 'Bank work', destination: 'SBI Main Branch', status: 'outside',
    from_date: hoursAgo(1), exit_time: hoursAgo(0.75), to_date: hoursAhead(5), ...approved(deputy, 0.5, hoursAgo(1)) });
  const lateDays = [-1, -4, -9].map(days => dayOffset(days)).filter(date => date >= monthStart);
  for (const [index, date] of lateDays.entries()) {
    const student = residents[10 + index];
    const fields = { purpose: ['Family function', 'Hackathon at PSG Tech', 'Dental check-up'][index],
      destination: ['Erode', 'PSG Tech, Peelamedu', 'Gandhipuram'][index], status: 'late_return',
      from_date: at(date, '09:00'), exit_time: at(date, '09:20'), to_date: at(date, '20:00'),
      return_time: at(date, ['21:35', '22:10', '20:45'][index]), ...approved(warden, 12, at(date, '09:00')) };
    if (index === 1) Object.assign(fields, { late_return_cleared_by: deputy.userId, late_return_cleared_at: at(date, '22:30'),
      late_return_clearance_reason: 'Event ran late; organiser confirmed by phone.' });
    await pass(student, fields);
  }
  const pending1 = await pass(residents[1], { purpose: 'Going home for the weekend', destination: 'Salem', status: 'pending',
    from_date: at(dayOffset(1), '16:00'), to_date: at(dayOffset(3), '19:00') });
  await pass(residents[12], { purpose: 'Internship interview', destination: 'Tidel Park', status: 'pending',
    from_date: at(dayOffset(1), '08:30'), to_date: at(dayOffset(1), '18:00') });
  await pass(residents[6], { purpose: 'Library visit', destination: 'District Central Library', status: 'completed',
    from_date: at(dayOffset(-2), '10:00'), exit_time: at(dayOffset(-2), '10:05'), to_date: at(dayOffset(-2), '17:00'),
    return_time: at(dayOffset(-2), '16:40'), ...approved(warden, 1, at(dayOffset(-2), '10:00')) });
  await OutpassParentDecision.bulkCreate([
    { outpass_id: overdue1.id, parent_id: parent.userId, decision: 'approved' },
    { outpass_id: outside1.id, parent_id: parent.userId, decision: 'approved' },
    { outpass_id: pending1.id, parent_id: parent.userId, decision: 'approved' },
  ], { transaction });

  await Leave.bulkCreate([
    { student_id: residents[2].userId, hostel_id: hostel.id, leave_type: 'sick', status: 'pending_warden',
      from_date: at(dayOffset(1), '08:00'), to_date: at(dayOffset(3), '18:00'), reason: 'Fever; doctor advised rest at home.' },
    { student_id: residents[14].userId, hostel_id: hostel.id, leave_type: 'casual', status: 'pending_parent',
      from_date: at(dayOffset(4), '08:00'), to_date: at(dayOffset(6), '18:00'), reason: 'Cousin\'s wedding in Madurai.' },
  ], { transaction });

  const complaints = [
    [residents[4], 'Water leaking from bathroom ceiling', 'maintenance', 'urgent', 'in_progress', deputy, 30,
      'Water has been dripping from the ceiling of the second-floor common bathroom since last night. The floor is slippery and one student already fell. Please send a plumber as soon as possible.', 2],
    [residents[8], 'Fan not working in S-105', 'room', 'high', 'submitted', null, 52,
      'The ceiling fan in room S-105 stopped working three days ago. It is very hot at night and we cannot sleep properly.', 0],
    [residents[11], 'Food quality at dinner', 'mess', 'medium', 'submitted', null, 20,
      'The chapatis served at dinner on the last two days were undercooked and the dal was cold. Several students skipped dinner.', 1],
    [residents[13], 'Wi-Fi drops in the evening', 'facility', 'medium', 'in_progress', warden, 76,
      'The hostel Wi-Fi disconnects every few minutes between 8 PM and 11 PM, which is when most of us study and submit assignments. It works fine in the morning.', 0],
    [residents[16], 'Noise after lights-out', 'discipline', 'low', 'submitted', null, 8,
      'Students in the corner rooms play music loudly after 11 PM.', 0],
    [residents[18], 'Broken window latch', 'maintenance', 'low', 'submitted', warden, 110,
      'The window latch in room S-109 is broken, so the window cannot be closed during rain.', 0],
  ];
  for (const [student, subject, category, priority, status, assignee, hours, description, photos] of complaints) {
    const row = await Complaint.create({ student_id: student.userId, subject, description, category, priority, status,
      assigned_to: assignee?.userId ?? null, photos: photos ? Array.from({ length: photos }, (_, i) => `/uploads/sample-complaint-${i + 1}.jpg`) : null },
    { transaction });
    await sequelize.query('UPDATE tbl_complaint SET createdAt = ?, updatedAt = ? WHERE id = ?',
      { replacements: [utc(hoursAgo(hours)), utc(status === 'in_progress' ? hoursAgo(hours / 3) : hoursAgo(hours)), row.id], transaction });
  }
  await Complaint.create({ student_id: residents[17].userId, subject: 'Tap leaking in S-101', description: 'Fixed by maintenance.',
    category: 'maintenance', priority: 'low', status: 'resolved', resolution: 'Washer replaced.', resolved_date: hoursAgo(20) }, { transaction });

  const mess = await createMess(transaction, { hostel, residents, warden, deputy });
  return { hostel, residents: residents.length, marks: marks.length, mess };
}

// Finalized months (stored as billing snapshots, like real finalized months), last month's bills, this month's
// expenses, stock levels and mess complaints.
async function createMess(transaction, { hostel, residents, warden, deputy }) {
  const monthStart = offset => {
    const [year, month] = today.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1 + offset, 1));
    return { month: date.getUTCMonth() + 1, year: date.getUTCFullYear(), start: date.toISOString().slice(0, 10),
      end: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10) };
  };
  const finalized = [
    { offset: -3, rice: 38200, vegetables: 9100, chicken: 7400, milk: 6300, fuel: 2900, water: 1800, cash: 1900, guest: 650, manDays: 572, reductions: 8 },
    { offset: -2, rice: 39100, vegetables: 9600, chicken: 7900, milk: 6400, fuel: 3000, water: 1850, cash: 2100, guest: 800, manDays: 579, reductions: 11 },
    { offset: -1, rice: 40800, vegetables: 11200, chicken: 8600, milk: 6500, fuel: 3100, water: 1900, cash: 1700, guest: 500, manDays: 561, reductions: 19 },
  ];
  for (const row of finalized) {
    const period = monthStart(row.offset);
    const expenses = [['Rice & Grocery', row.rice], ['Vegetables', row.vegetables], ['Chicken', row.chicken], ['Milk', row.milk],
      ['Fuel expense (EB charges)', row.fuel], ['Water charges', row.water]].map(([name, amount]) => ({ name, amount }));
    const subTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
    const deductions = { cashToken: { amount: row.cash }, creditToken: { amount: 0 }, specialOrders: { amount: 0 }, guestIncome: { amount: row.guest } };
    const totalDeductions = row.cash + row.guest;
    const totalExpenses = subTotal - totalDeductions;
    const foodExpenses = totalExpenses - row.water;
    await MessBillingSnapshot.create({ hostel_id: hostel.id, month: period.month, year: period.year, payload: { data: [], summary: {}, calculation: {
      billing: { start: period.start, end: period.end, byStudent: [], totalManDays: row.manDays, totalBaseDays: row.manDays + row.reductions,
        totalReductionDays: row.reductions, operationalDays: 30 },
      expenses, subTotal, deductions, totalDeductions, totalExpenses, foodExpenses, waterTotal: row.water,
      waterRate: row.water / (row.manDays + row.reductions), totalManDays: row.manDays, totalBaseDays: row.manDays + row.reductions,
      totalReductionDays: row.reductions, dailyRate: foodExpenses / row.manDays, billingMode: 'hostel',
    } } }, { transaction });
  }

  // Last month's bills: most paid, the rest past the due date.
  const last = monthStart(-1);
  const rate = (finalized[2].rice + finalized[2].vegetables + finalized[2].chicken + finalized[2].milk + finalized[2].fuel
    - finalized[2].cash - finalized[2].guest) / finalized[2].manDays;
  await MessBill.bulkCreate(residents.map((student, index) => {
    const days = 30 - (index % 4 === 0 ? 3 : index % 7 === 0 ? 5 : 0);
    const amount = Math.round(rate * days + 95 + (index % 3) * 40);
    return { student_id: student.userId, hostel_id: hostel.id, month: last.month, year: last.year, amount,
      status: [2, 5, 9, 12, 15, 19].includes(index) ? 'pending' : 'paid', due_date: at(dayOffset(-3), '23:59'),
      billing_breakdown: { messDays: days, sample: true } };
  }), { transaction });

  // This month so far: daily expenses and income set against them, so the rate is calculated live.
  const types = Object.fromEntries((await ExpenseType.findAll({ transaction })).map(type => [type.name.toLowerCase(), type.id]));
  const incomes = Object.fromEntries((await IncomeType.findAll({ transaction })).map(type => [type.name.toLowerCase(), type.id]));
  const day = Number(today.slice(8, 10));
  const spending = [['rice & grocery', 1350], ['chicken', 290], ['fuel expense(eb charges)', 105], ['water charges', 62], ['snacks', 120]];
  const expenseRows = [];
  for (let date = 1; date <= day; date += 1) {
    const expenseDate = today.slice(0, 8) + String(date).padStart(2, '0');
    for (const [name, base] of spending) if (types[name]) expenseRows.push({ hostel_id: hostel.id, expense_type_id: types[name],
      amount: Math.round(base * (0.85 + random() * 0.3)), expense_date: expenseDate, description: 'Sample expense', recorded_by: warden.userId });
  }
  await MessDailyExpense.bulkCreate(expenseRows, { transaction });
  if (incomes['cash token']) await AdditionalIncome.create({ hostel_id: hostel.id, income_type_id: incomes['cash token'], amount: 820,
    received_date: at(dayOffset(-2), '18:00'), description: 'Sample cash tokens', received_by: warden.userId }, { transaction });

  // Stock: its own inventory so real stock is untouched. Four items sit at or below their minimum.
  const inventory = await Inventory.create({ name: INVENTORY_NAME, description: 'Sample data for oversight pages' }, { transaction });
  await InventoryHostel.create({ hostel_id: hostel.id, inventory_id: inventory.id }, { transaction });
  const items = await Item.findAll({ attributes: ['id', 'name'], order: [['id', 'ASC']], limit: 8, transaction });
  const levels = [[0, 25], [18, 100], [6, 10], [14, 20], [160, 100], [45, 30], [80, 40], [22, 15]];
  await ItemStock.bulkCreate(items.map((item, index) => ({ item_id: item.id, hostel_id: hostel.id, inventory_id: inventory.id,
    current_stock: levels[index][0], minimum_stock: levels[index][1], last_updated: new Date(),
    last_purchase_date: dayOffset(-(4 + index * 3)) })), { transaction });

  const messComplaints = [
    [residents[6], 'Rice undercooked at lunch', 'high', 'submitted', null, 6,
      'The rice served at lunch today was hard in the middle. Many students left their plates half full and asked for bread instead.'],
    [residents[14], 'Less sambar for late dinner', 'low', 'in_progress', deputy, 40,
      'Students who come to dinner after 8:45 PM are told the sambar is over. Please keep some aside for late arrivals.'],
  ];
  for (const [student, subject, priority, status, assignee, hours, description] of messComplaints) {
    const row = await Complaint.create({ student_id: student.userId, subject, description, category: 'mess', priority, status,
      assigned_to: assignee?.userId ?? null }, { transaction });
    await sequelize.query('UPDATE tbl_complaint SET createdAt = ?, updatedAt = ? WHERE id = ?',
      { replacements: [utc(hoursAgo(hours)), utc(hoursAgo(hours / 2)), row.id], transaction });
  }
  const resolved = await Complaint.create({ student_id: residents[3].userId, subject: 'Insects in breakfast upma', category: 'mess',
    description: 'Found small insects in the upma served at breakfast.', priority: 'urgent', status: 'resolved',
    resolution: 'Rava stock replaced and storage bins cleaned.', resolved_date: hoursAgo(90) }, { transaction });
  await sequelize.query('UPDATE tbl_complaint SET createdAt = ? WHERE id = ?', { replacements: [utc(hoursAgo(120)), resolved.id], transaction });
  return { bills: residents.length, stock: items.length };
}


const transaction = await sequelize.transaction();
try {
  const removed = await removeSample(transaction, { keepHostel: !remove });
  if (remove) {
    await transaction.commit();
    console.log(removed.hostel ? `Removed sample data (${removed.users} sample users) and "${HOSTEL_NAME}".` : 'No sample data found.');
  } else {
    const created = await createSample(transaction);
    await transaction.commit();
    console.log(`Created "${HOSTEL_NAME}" (id ${created.hostel.id}) with ${created.residents} residents and ${created.marks} attendance marks for ${today}.`);
    console.log(`Mess: 3 finalized months, ${created.mess.bills} bills for last month, this month's expenses and ${created.mess.stock} stock items.`);
    console.log('Sample logins: sample.associate@sample.invalid, sample.principal@sample.invalid, sample.warden@sample.invalid (password: SAMPLE_PASSWORD or the default in this script).');
  }
} catch (error) {
  await transaction.rollback();
  console.error('Sample data was not changed:', error.message, error.errors?.map(item => `${item.path}: ${item.message}`).join('; ') || '', error.sql ? '' : '');
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
