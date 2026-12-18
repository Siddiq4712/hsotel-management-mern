import { Op } from 'sequelize';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { Attendance, GPSAttendance, Leave, Enrollment, User, Session, Item, ItemCategory, ItemStock,
  DailyConsumption, InventoryBatch, InventoryTransaction, Store, UOM } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import { billingMonth } from './billingDays.js';
import { loadDailyRateReport } from './dailyRateReport.js';
import { loadMessExpenseReport } from './messExpenseReport.js';
import { loadAdminMonthlyMessReport } from './monthlyMessReport.js';
import { datePeriod, hostelPolicy, schoolToday } from './inventoryBilling.js';
import { mergeRecordedAttendance } from '../utils/recordedAttendance.js';
import { reportKeys, reportView, reportViewDescription } from '../../shared/reportView.js';

const money = value => value == null || !Number.isFinite(Number(value)) ? null : Math.round(Number(value) * 100) / 100;
const problem = (message, status = 400) => Object.assign(new Error(message), { status });
const day = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw problem('Choose a valid date.');
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) throw problem('Choose a valid date.');
  return date;
};
const iso = date => date.toISOString().slice(0, 10);

export async function studentReport(scope, roomsFor) {
  const hostels = new Map(scope.hostels.map(row => [row.id, row.name]));
  const enrollments = await Enrollment.findAll({
    where: { hostel_id: { [Op.in]: [...hostels.keys()] }, college: { [Op.in]: scope.colleges } },
    include: [{ model: Session, attributes: ['name', 'erp_batch_year'], required: false }],
    order: [['id', 'DESC']],
  });
  const active = new Set(), seen = new Set();
  const current = enrollments.filter(row => {
    const key = [row.student_id, row.hostel_id, row.college, row.status === 'inactive' ? 'inactive' : 'current'].join(':');
    if (seen.has(key)) return false;
    seen.add(key);
    if (row.status !== 'inactive') active.add(row.student_id);
    return true;
  });
  const ids = [...new Set(current.map(row => row.student_id))];
  const [people, rooms] = await Promise.all([
    User.findAll({ where: { userId: { [Op.in]: ids }, resident_type: 'student' },
      attributes: ['userId', 'userName', 'roll_number', 'department_name', 'hostel_id', 'gender'], raw: true }),
    roomsFor([...active], [...hostels.keys()]),
  ]);
  const byId = new Map(people.map(person => [person.userId, person]));
  return current.flatMap(row => {
    const person = byId.get(row.student_id);
    if (!person || (row.status !== 'inactive' && person.hostel_id !== row.hostel_id)) return [];
    return [{ Student: person.userName, 'Roll number': row.roll_number || person.roll_number,
      College: row.college.toUpperCase(), Department: row.department || person.department_name,
      Batch: row.erp_batch_year || row.Session?.erp_batch_year || row.Session?.name,
      Gender: person.gender, Hostel: hostels.get(row.hostel_id),
      Room: row.status !== 'inactive' ? rooms.get(row.student_id) : null,
      'Enrollment date': row.enrollment_date ? datePeriod(row.enrollment_date).date : null, Status: row.status }];
  });
}

export async function attendanceReport(scope, students, query, roomsFor) {
  const today = schoolToday();
  const from = day(query.from || today);
  const to = day(query.to || query.from || today);
  if (to < from || iso(to) > today || (to - from) / 86400000 >= 31) {
    throw problem('Choose up to 31 days ending today or earlier.');
  }
  const dates = [];
  for (let t = +from; t <= +to; t += 86400000) dates.push(iso(new Date(t)));
  const ids = students.map(row => row.id);
  const hostelIds = scope.hostels.map(row => row.id);
  const host = { hostel_id: { [Op.in]: hostelIds } };
  const inRange = { [Op.between]: [iso(from), iso(to)] };
  const studentsWhere = { student_id: { [Op.in]: ids } };
  const [manual, gps, monthly, leave, trips, rooms] = await Promise.all([
    Attendance.findAll({ where: { ...host, ...studentsWhere, date: inRange,
      [Op.or]: [{ is_monthly: false }, { is_monthly: null }] }, order: [['id', 'DESC']] }),
    GPSAttendance.findAll({ where: { ...host, user_id: { [Op.in]: ids }, attendance_date: inRange }, order: [['id', 'DESC']] }),
    Attendance.findAll({ where: { ...host, ...studentsWhere, is_monthly: true,
      date: { [Op.between]: [iso(from).slice(0, 7) + '-01', iso(to)] } }, raw: true }),
    Leave.findAll({ where: { ...studentsWhere, status: 'approved',
      [Op.or]: [host, { hostel_id: null }],
      from_date: { [Op.lte]: new Date(iso(to) + 'T23:59:59.999+05:30') },
      to_date: { [Op.gte]: new Date(iso(from) + 'T00:00:00.000+05:30') } },
      attributes: ['student_id', 'hostel_id', 'from_date', 'to_date'], raw: true }),
    ExitRequest.findAll({ where: { ...host, ...studentsWhere, status: { [Op.in]: ['Ready for checkout', 'Currently outside', 'Overdue', 'Completed'] } },
      attributes: ['student_id', 'hostel_id', 'trip', 'items'], raw: true }),
    roomsFor(ids, hostelIds),
  ]);
  const current = new Map(students.map(row => [row.id, row.hostelId]));
  const belongs = (row, id) => current.get(id) === row.hostel_id;
  const marks = new Map(mergeRecordedAttendance(manual.filter(row => belongs(row, row.student_id)),
    gps.filter(row => belongs(row, row.user_id))).map(row => [row.student_id + ':' + row.date, row]));
  const leaveDays = new Set();
  const markLeave = (id, start, end) => {
    for (const date of dates) if (date >= start && date <= end) leaveDays.add(id + ':' + date);
  };
  for (const row of leave) {
    if (row.hostel_id == null || belongs(row, row.student_id)) {
      markLeave(row.student_id, datePeriod(row.from_date).date, datePeriod(row.to_date).date);
    }
  }
  for (const row of trips) {
    if (belongs(row, row.student_id) && row.items?.some(item => item.name === 'Leave letter' && item.status === 'Approved')) {
      markLeave(row.student_id, row.trip?.depart?.slice(0, 10), row.trip?.returnAt?.slice(0, 10));
    }
  }
  const imported = new Map(monthly.filter(row => belongs(row, row.student_id))
    .map(row => [row.student_id + ':' + row.date.slice(0, 7), row.totalManDays]));
  return students.flatMap(student => {
    const info = { Student: student.name, 'Roll number': student.roll, Department: student.department, Batch: student.batch,
      College: student.college.toUpperCase(), Gender: student.gender, Hostel: student.hostel, Room: rooms.get(student.id) };
    const enrolledOn = student.enrolledOn ? datePeriod(student.enrolledOn).date : null;
    const daily = dates.filter(date => !enrolledOn || date >= enrolledOn).map(Date => {
      const key = student.id + ':' + Date;
      const mark = marks.get(key);
      const Status = mark?.status === 'P' ? 'Present' : leaveDays.has(key) ? 'Approved leave'
        : mark?.status === 'OD' ? 'On duty' : mark?.status === 'A' ? 'Absent'
          : imported.has(key.slice(0, -3)) ? 'Monthly totals only' : 'Unmarked';
      return { Date, ...info, Status };
    });
    if (query.view !== 'monthly') return daily;
    const months = [...new Set(daily.map(row => row.Date.slice(0, 7)))];
    return months.map(Month => {
      const rows = daily.filter(row => row.Date.startsWith(Month));
      const counts = status => rows.filter(row => row.Status === status).length;
      const Present = counts('Present'), Absent = counts('Absent'), duty = counts('On duty');
      let streak = 0, longest = 0;
      for (const row of rows) {
        streak = row.Status === 'Absent' ? streak + 1 : 0;
        longest = Math.max(streak, longest);
      }
      return { Month, ...info, Present, Absent, 'Approved leave': counts('Approved leave'), 'On duty': duty,
        Unmarked: counts('Unmarked'), 'Attendance %': Present + duty + Absent ? money(100 * (Present + duty) / (Present + duty + Absent)) : null,
        'Consecutive absent days': longest, 'Imported monthly man-days': imported.get(student.id + ':' + Month) };
    });
  });
}

export function managementPeriod(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw problem('Choose a valid month.');
  return billingMonth(Number(month.slice(5)), Number(month.slice(0, 4)));
}

export async function financeReport(kind, hostel, period, checkScope, principal) {
  const policy = await hostelPolicy(hostel.id, period.start);
  const ids = policy.mode === 'shared' ? policy.hostel_ids : [hostel.id];
  if (!await checkScope(ids)) throw problem('Your assignment does not cover the entire billing group.', 403);

  if (kind === 'inventory') {
    const stockScope = policy.mode === 'shared' ? { inventory_id: policy.inventory_id } : { hostel_id: hostel.id };
    const [transactions, stocks, batches, consumption] = await Promise.all([
      InventoryTransaction.findAll({ where: { ...stockScope, transaction_type: { [Op.ne]: 'consumption' }, transaction_date: { [Op.between]: [period.start, period.end] } },
        include: [{ model: Item, attributes: ['name'] }, { model: Store, attributes: ['name'], required: false }],
        order: [['transaction_date', 'ASC'], ['id', 'ASC']] }),
      ItemStock.findAll({ where: stockScope, include: [{ model: Item, attributes: ['name'],
        include: [{ model: ItemCategory, as: 'tbl_ItemCategory', attributes: ['name'] }] }] }),
      InventoryBatch.findAll({ where: { ...stockScope, status: 'active' }, raw: true }),
      DailyConsumption.findAll({ where: { ...stockScope, consumption_date: { [Op.between]: [period.start, period.end] } },
        include: [{ model: Item, as: 'tbl_Item', attributes: ['name'] }, { model: UOM, as: 'UOM', attributes: ['abbreviation'] }],
        order: [['consumption_date', 'ASC'], ['id', 'ASC']] }),
    ]);
    const values = new Map();
    for (const row of batches) values.set(row.item_id, (values.get(row.item_id) || 0) + Number(row.quantity_remaining) * Number(row.unit_price));
    const lines = transactions.map(row => {
      const isReturn = row.transaction_type === 'purchase' && Number(row.quantity) < 0;
      return { Date: row.transaction_date, Type: isReturn ? 'Purchase return' : row.transaction_type.replaceAll('_', ' '),
        Item: row.Item?.name, Supplier: row.Store?.name, Quantity: Number(row.quantity), Unit: row.unit,
        'Unit price': money(row.unit_price), Amount: row.unit_price == null ? null : money(Number(row.quantity) * Number(row.unit_price)) };
    });
    lines.push(...consumption.map(row => ({ Date: row.consumption_date,
      Type: Number(row.quantity_consumed) < 0 ? 'Stock return' : 'Consumption', Item: row.tbl_Item?.name,
      Quantity: Number(row.quantity_consumed), Unit: row.UOM?.abbreviation, Amount: money(row.total_cost) })));
    lines.sort((a, b) => a.Date.localeCompare(b.Date));
    const stockRows = stocks.map(row => ({ Date: schoolToday(), Type: 'Current stock', Item: row.Item?.name,
      Category: row.Item?.tbl_ItemCategory?.name, Quantity: Number(row.current_stock), Minimum: Number(row.minimum_stock),
      'Low stock': Number(row.current_stock) <= Number(row.minimum_stock), Amount: money(values.get(row.item_id)) }));
    const purchases = lines.filter(row => ['purchase', 'Purchase return'].includes(row.Type));
    const stats = [['Net purchases (INR)', money(purchases.reduce((sum, row) => sum + (row.Amount || 0), 0))],
      ['Current stock value (INR)', money(stockRows.reduce((sum, row) => sum + (row.Amount || 0), 0))],
      ['Low-stock items', stockRows.filter(row => row['Low stock']).length]];
    return { rows: principal ? stats.map(([Metric, Value]) => ({ Metric, Value })) : [...lines, ...stockRows],
      summary: principal ? [] : stats, group: policy.mode === 'shared' ? 'inventory:' + policy.inventory_id : 'hostel:' + hostel.id, coveredIds: ids };
  }

  const effectiveRate = await loadDailyRateReport(hostel.id, period.month, period.year);
  const rate = effectiveRate.data;
  const covered = rate.coveredHostelIds || rate.sharedSummary?.hostelIds || ids;
  if (!await checkScope(covered)) throw problem('Your assignment does not cover the entire statement.', 403);
  if (kind === 'bills') {
    const bill = await loadAdminMonthlyMessReport(hostel.id, period.month, period.year, { includeRoll: true });
    const summary = [['Statement', bill.status], ['Bills', bill.rows.length],
      ['Net billed (INR)', money(bill.rows.reduce((sum, row) => sum + Number(row.netAmount || 0), 0))]];
    const rows = bill.rows.map(row => ({ Student: row.name, 'Roll number': row.roll, 'Mess days': row.messDays, 'Daily rate': row.dailyRate,
      'Mess amount': row.messAmount, 'Additional charges': row.additionalAmount, 'Bed charges': row.bedCharges,
      'Guest income': row.guestIncome, Newspaper: row.hinduIndianExpress, Fine: row.aprilFine, 'Net amount': row.netAmount }));
    return { rows, summary, group: effectiveRate.approvedStatement ? 'archive:' + [...covered].sort().join(',') : 'hostel:' + hostel.id,
      coveredIds: effectiveRate.approvedStatement ? covered : [hostel.id] };
  }

  const expense = await loadMessExpenseReport(hostel.id, period);
  if (expense.coveredHostelIds && !await checkScope(expense.coveredHostelIds)) {
    throw problem('Your assignment does not cover the entire expense workbook.', 403);
  }
  const summary = [['Statement', expense.status], ['Gross ledger expenses (INR)', expense.total], ['Billing gross (INR)', money(rate.subTotal)],
    ['Deductions (INR)', money(rate.totalDeductions)], ['Net mess expenses (INR)', money(rate.totalExpenses)],
    ['Water charged separately (INR)', rate.waterIncluded ? null : money(rate.waterTotal)],
    ['Food cost used for daily rate (INR)', money(rate.foodExpenses ?? rate.totalExpenses)],
    ['Billable man-days', rate.totalManDays ?? null], ['Daily mess rate (INR)', Number(rate.totalManDays) > 0 ? money(rate.dailyRate) : null]];
  const previous = managementPeriod(iso(new Date(Date.parse(period.start) - 86400000)).slice(0, 7));
  const priorPolicy = await hostelPolicy(hostel.id, previous.start);
  const priorIds = priorPolicy.mode === 'shared' ? priorPolicy.hostel_ids : [hostel.id];
  if (priorIds.length === covered.length && priorIds.every(id => covered.includes(id)) && await checkScope(priorIds)) {
    const { data: prior } = await loadDailyRateReport(hostel.id, previous.month, previous.year).catch(() => ({ data: null }));
    const priorCovered = prior?.coveredHostelIds || prior?.sharedSummary?.hostelIds || priorIds;
    if (prior?.totalManDays > 0 && await checkScope(priorCovered) && priorCovered.length === covered.length &&
      priorCovered.every(id => covered.includes(id))) {
      summary.push(['Previous month daily rate (INR)', money(prior.dailyRate)],
        ['Daily rate change (INR)', Number(rate.totalManDays) > 0 ? money(rate.dailyRate - prior.dailyRate) : null]);
    }
  }
  const savedCategories = !expense.entries?.length && !expense.categories.length && rate.finalized && Array.isArray(rate.expenses)
    ? rate.expenses.map(row => ({ category: row.name, amount: money(row.amount) })) : [];
  const categories = savedCategories.length ? savedCategories : expense.categories;
  summary.push(...categories.map(row => ['Category · ' + row.category + ' (INR)', row.amount]));
  const rows = (expense.entries?.length ? expense.entries : categories).map(row => ({
    Date: row.date && row.date.length === 7 ? row.date + '-01' : row.date ?? null, Category: row.category, Scope: row.scope || expense.scopeLabel || hostel.name,
    Description: row.description ?? (savedCategories.length ? 'Finalized monthly category total' : null), Amount: row.amount,
  }));
  const deductions = Object.entries(rate.deductions || {}).flatMap(([category, row]) => Number(row?.amount)
    ? [{ Date: null, Category: category, Scope: expense.scopeLabel || hostel.name, Description: 'Billing deduction', Amount: -Number(row.amount) }] : []);
  const coveredIds = expense.coveredHostelIds || ids;
  return { rows: [...rows, ...deductions], summary, note: expense.note, coveredIds,
    group: 'expense:' + [...coveredIds].sort().join(',') };
}

export function exportReportTables(report, query) {
  const view = { search: String(query.search || ''), filters: query.filters || {}, sort: query.sort || {} };
  const rows = reportView(report.rows, view);
  const keys = reportKeys(report.rows);
  return [
    { name: 'Report details', rows: [['Metric', 'Value'], ...report.summary, ...reportViewDescription(view), ['Matching rows', rows.length]] },
    { name: 'Report', rows: [keys, ...rows.map(row => keys.map(key => row[key] ?? ''))] },
  ];
}

export async function reportWorkbook(tables) {
  const workbook = new ExcelJS.Workbook();
  for (const table of tables) {
    const sheet = workbook.addWorksheet(table.name);
    sheet.addRows(table.rows);
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function reportCsv(tables) {
  const cell = value => {
    const text = String(value ?? '');
    const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return Buffer.from('\uFEFF' + tables.map(table => table.rows.map(row => row.map(cell).join(',')).join('\r\n')).join('\r\n\r\n'));
}

export async function reportPdf(tables, title) {
  const document = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
  const font = process.env.REPORT_PDF_FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  if (existsSync(font)) document.font(font);
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    document.on('data', chunk => chunks.push(chunk));
    document.once('end', () => resolve(Buffer.concat(chunks)));
    document.once('error', reject);
  });
  document.fontSize(18).text(title).moveDown();
  for (const table of tables) {
    const [headers, ...rows] = table.rows;
    document.fontSize(13).text(table.name).moveDown(0.5);
    document.fontSize(9);
    for (const row of rows) {
      document.text(row.flatMap((value, index) => value === '' || value == null ? [] : [headers[index] + '  ' + value]).join('   ·   '));
      document.moveDown(0.35);
    }
    document.moveDown();
  }
  document.end();
  return finished;
}
