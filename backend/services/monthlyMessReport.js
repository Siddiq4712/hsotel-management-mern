import { Op } from 'sequelize';
import { billingMonth } from './billingDays.js';
import { Enrollment, User, StudentFee, MessBill } from '../models/index.js';
import { assertBillingDetails, getMessCalculation, studentWaterCharge } from './messCalculation.js';
import { historicalDailyReport } from './historicalDailyReport.js';
import { historicalMonthlyRate } from './historicalMonthlyRate.js';
import { policyError } from './inventoryBilling.js';
import { monthlyHistoricalReport } from '../utils/historicalBilling.js';

export function roundBill(amount) {
  const floor = Math.floor(amount);
  return amount - floor <= 0.20 + 1e-7 ? floor : Math.ceil(amount);
}

export async function loadMonthlyMessReport(hostelId, month, year, college) {
  const statement = await historicalDailyReport(hostelId, month, year);
  if (statement) return monthlyHistoricalReport(statement, college);
  return await loadWorkbookMonthlyMessReport(hostelId, month, year, { college }) ?? buildMonthlyMessReport(hostelId, month, year, college);
}

export async function loadWorkbookMonthlyMessReport(hostelId, month, year, { college, group = false, transaction } = {}) {
  if (Number(month) !== 9 || Number(year) !== 2026) return null;
  const historical = await historicalMonthlyRate(hostelId, month, year, transaction, { includeSourceStudents: true });
  if (!historical) return null;
  const { sourceStudents, ...calculation } = historical;
  const dailyRate = Number(calculation.dailyRate.toFixed(2));
  const rows = sourceStudents.filter(source =>
    (group || Number(source.hostel_id) === Number(hostelId)) && (!college || college === 'all' || source.college === college)
  ).map(source => {
    const { days, mess, additional, guest, fine, bed, newspaper, total, final } = source;
    const additionalAmount = additional + guest + fine;
    if (![mess, additional, guest, fine, bed, newspaper, total, final].every(Number.isFinite) ||
        Math.abs(mess - Number(days) * dailyRate) >= 0.005 ||
        Math.abs(total - (mess + additionalAmount + bed + newspaper)) >= 0.005) {
      throw policyError('A September workbook charge is missing or inconsistent. Review the archived statement.');
    }
    return {
      studentId: String(source.student_id), hostelId: Number(source.hostel_id), name: source.source_name || source.name,
      regNo: source.roll, college: source.college, baseDays: null, approvedReductionDays: null,
      messDays: Number(days), dailyRate, messAmount: mess, waterCharges: 0, specialFoodAmount: 0,
      additionalAmount, sourceAdditionalAmount: additional, bedCharges: bed, guestIncome: guest, hinduIndianExpress: newspaper, aprilFine: fine,
      total, netAmount: total, finalAmount: final, roundingUp: Number((final - total).toFixed(2)),
      sourceSheet: source.sheet, sourceRow: source.row
    };
  });
  const report = summarize(rows, { ...calculation, dailyRate });
  return { ...report, workbookStatement: true, summary: { ...report.summary,
    messDays: rows.reduce((total, row) => total + row.messDays, 0),
    billingBasis: 'September 2026 workbook amounts'
  } };
}

function adminMessRow(row, charges = row, includeRoll = false) {
  const breakdownAvailable = !row.breakdownUnavailable;
  const hasSplit = charges.guestIncome != null && charges.aprilFine != null;
  const additionalAmount = row.sourceAdditionalAmount ?? Number(row.additionalAmount) - (hasSplit ? charges.guestIncome + charges.aprilFine : 0);
  return {
    name: row.name,
    ...(includeRoll && { roll: row.regNo }),
    messDays: row.messDays ?? null,
    dailyRate: breakdownAvailable ? row.dailyRate : null,
    messAmount: breakdownAvailable ? row.messAmount : null,
    additionalAmount: breakdownAvailable ? additionalAmount : null,
    bedCharges: breakdownAvailable ? row.bedCharges : null,
    guestIncome: breakdownAvailable && hasSplit ? charges.guestIncome : null,
    hinduIndianExpress: breakdownAvailable ? row.hinduIndianExpress : null,
    aprilFine: breakdownAvailable && hasSplit ? charges.aprilFine : null,
    total: breakdownAvailable ? row.total : null,
    netAmount: row.finalAmount
  };
}

export async function loadAdminMonthlyMessReport(hostelId, month, year, { includeRoll = false } = {}) {
  const project = (row, charges) => adminMessRow(row, charges, includeRoll);
  const statement = await historicalDailyReport(hostelId, month, year);
  if (!statement) {
    const report = await loadWorkbookMonthlyMessReport(hostelId, month, year) ?? await buildMonthlyMessReport(hostelId, month, year);
    const status = report.workbookStatement ? 'September 2026 workbook' :
      report.calculation.finalized || report.calculation.legacyFinalized ? 'Finalized' : 'Calculated preview';
    return { rows: report.data.map(row => project(row)), status };
  }

  // Legacy imports stored these three columns together in the approved snapshot.
  // Recover the split only when the source-linked fees still reconcile to that snapshot.
  const fees = await StudentFee.findAll({
    where: { hostel_id: statement.sourceHostelId ?? hostelId, month, year, fee_type: { [Op.in]: ['additional', 'guest', 'fine'] } },
    attributes: ['student_id', 'fee_type', 'amount', 'description'], raw: true
  });
  const byStudent = new Map();
  for (const fee of fees) {
    const key = String(fee.student_id);
    if (!byStudent.has(key)) byStudent.set(key, []);
    byStudent.get(key).push(fee);
  }
  const rows = statement.rows.map(row => {
    if (row.sourceSheet == null || row.sourceRow == null) return project(row);
    const description = `Historical August workbook ${row.sourceSheet} row ${row.sourceRow}`;
    const imported = (byStudent.get(String(row.studentId)) || []).filter(fee => fee.description === description);
    const sum = type => imported.filter(fee => fee.fee_type === type).reduce((total, fee) => total + Number(fee.amount), 0);
    const guestIncome = sum('guest');
    const aprilFine = sum('fine');
    if (Math.abs(sum('additional') + guestIncome + aprilFine - Number(row.additionalAmount)) >= 0.005) return project(row);
    return project(row, { guestIncome, aprilFine });
  });
  return { rows, status: 'Approved historical statement', scopeLabel: statement.daily.scopeLabel };
}

export async function buildMonthlyMessReport(hostelId, month, year, college, transaction) {
  const calculation = await getMessCalculation(hostelId, month, year, transaction);
  assertBillingDetails(calculation, 'Historical monthly rate is reconciled, but student charges and legacy identity links require reconciliation before generating bills.');
  const { billing } = calculation;
  const daysInMonth = billing.dates?.length ?? billingMonth(month, year).dates.length;
  if (calculation.frozenRows?.length) return summarize(calculation.frozenRows.filter(row=>!college||college==='all'||row.college===college),calculation,daysInMonth);
  const enrollments = await Enrollment.findAll({ where: { hostel_id: hostelId, status: 'active',
    ...(college && college !== 'all' ? { college } : {}) },
    include: [{ model: User, as: 'Student', required: false }], transaction });
  const fees = await StudentFee.findAll({ where: { hostel_id: hostelId, month, year }, raw: true, transaction });
  if (calculation.legacyFinalized || calculation.finalized) {
    const bills = await MessBill.findAll({ where: { hostel_id: hostelId, month, year }, order: [['student_id', 'ASC']], transaction });
    const ids = bills.map(bill => bill.student_id);
    const people = await User.findAll({ where: { userId: { [Op.in]: ids } },
      attributes: ['userId', 'userName', 'roll_number'], transaction });
    const names = new Map(people.map(person => [String(person.userId), person]));
    const enrolled = new Map(enrollments.map(entry => [String(entry.student_id), entry]));
    const data = bills.filter(bill => !college || college === 'all' || enrolled.has(String(bill.student_id))).map(bill => {
      const studentId = String(bill.student_id);
      const person = names.get(studentId);
      const detail = bill.billing_breakdown;
      const amount = Number(bill.amount);
      const complete = detail?.messAmount != null && detail?.additionalAmount != null && detail?.bedCharges != null;
      return {
        studentId, name: detail?.name || person?.userName || `Student #${studentId}`,
        regNo: detail?.regNo || person?.roll_number || '', college: detail?.college || enrolled.get(studentId)?.college,
        messAmount: 0, additionalAmount: 0, bedCharges: 0, hinduIndianExpress: 0, waterCharges: 0, ...detail,
        breakdownUnavailable: !complete || detail.breakdownUnavailable,
        messDays: detail?.messDays ?? null, netAmount: amount, finalAmount: amount,
      };
    });
    return { ...summarize(data, calculation, daysInMonth), legacyFinalized: calculation.legacyFinalized };
  }
  const unique = new Map();
  for (const entry of enrollments) if (!unique.has(String(entry.student_id))) unique.set(String(entry.student_id), entry);
  const data = [...unique].map(([studentId, entry]) => {
    const person = entry.Student;
    const days = billing.byStudent.get(studentId) || { baseDays: 0, approvedReductionDays: 0, billableDays: 0, billableDates: [], reductionDates: [] };
    const ownFees = fees.filter(f => String(f.student_id) === studentId);
    const sum = type => ownFees.filter(f => f.fee_type === type).reduce((total, row) => total + Number(row.amount), 0);
    const aprilFine = ownFees.filter(fee => fee.fee_type === 'fine' && (Number(month) === 4 || /\bapril\s+fine\b/i.test(fee.description || '')))
      .reduce((total, fee) => total + Number(fee.amount), 0);
    const waterCharges = studentWaterCharge(calculation, days, ownFees);
    const additionalAmount = ownFees.filter(f => !['bed_charge', 'newspaper', 'water_bill'].includes(f.fee_type)).reduce((total, row) => total + Number(row.amount), 0) + waterCharges;
    const messAmount = days.billableDays * calculation.dailyRate;
    const total = messAmount + additionalAmount + sum('bed_charge') + sum('newspaper');
    const finalAmount = roundBill(total);
    return { studentId, name: person?.userName || `Student ${entry.roll_number || studentId}`, regNo: person?.roll_number || entry.roll_number || '',
      email: person?.userMail || '', college: entry.college, baseDays: days.baseDays, approvedReductionDays: days.approvedReductionDays,
      messDays: days.billableDays, billableDates: days.billableDates, reductionDates: days.reductionDates,
      dailyRate: calculation.dailyRate, messAmount, waterCharges, specialFoodAmount: sum('special_food_charge'),
      additionalAmount, bedCharges: sum('bed_charge'), guestIncome: sum('guest'), hinduIndianExpress: sum('newspaper'), aprilFine,
      total, netAmount: total, finalAmount, roundingUp: finalAmount - total };
  });
  return summarize(data, calculation, daysInMonth);
}

function summarize(data, calculation, daysInMonth) {
  const {billing}=calculation;
  const summary = data.reduce((sum, row) => {
    sum.totalMessAmount += row.messAmount; sum.totalAdditionalAmount += row.additionalAmount;
    sum.totalBedCharges += row.bedCharges; sum.totalHinduIndianExpress += row.hinduIndianExpress;
    sum.totalWaterCharges += row.waterCharges; sum.grandTotal += row.finalAmount;
    return sum;
  }, { totalMessAmount: 0, totalAdditionalAmount: 0, totalBedCharges: 0, totalHinduIndianExpress: 0, totalWaterCharges: 0, grandTotal: 0 });
  return { success: true, data, summary: { ...summary, operationalDays: billing.operationalDays, daysInMonth,
    holidayCount: billing.operationalDays == null ? null : daysInMonth - billing.operationalDays, dailyRate: calculation.dailyRate, messDays: billing.totalManDays,
    baseDays: billing.totalBaseDays, approvedReductionDays: billing.totalReductionDays,
    totalFoodIngredientCost: calculation.expenses?.[0]?.amount ?? null, foodExpenses: calculation.foodExpenses,
    billingBasis: calculation.historicalImport ? 'Approved historical import; original days, water treatment and rounding preserved' : calculation.legacyFinalized ? 'Recorded finalized legacy bill; detailed breakdown unavailable' : 'Operational days minus approved reductions; food only' }, calculation };
}
