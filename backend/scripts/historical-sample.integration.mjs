import assert from 'node:assert/strict';
import sequelize from '../config/database.js';
import { initAssociations, Hostel, Role, User, Attendance, ExpenseType, MessDailyExpense } from '../models/index.js';
import { Inventory, InventoryHostel } from '../models/inventory.js';
import { InventoryBillingPolicy } from '../models/inventoryBilling.js';
import { HistoricalBilling } from '../utils/historicalBilling.js';
import { historicalMonthlyRate } from '../services/historicalMonthlyRate.js';
import { historicalDailyReport } from '../services/historicalDailyReport.js';
import { sampleBilling } from './fixtures/historicalBilling.mjs';

initAssociations();
const transaction = await sequelize.transaction();
const options = { transaction };
const tag = 'QA' + Date.now();
try {
  const role = await Role.create({ roleName: tag }, options);
  const inventory = await Inventory.create({ name: tag }, options);
  const inventory_id = inventory.id;
  const students = [];
  for (const days of [20, 15]) {
    const roll = tag + days;
    const { id: hostel_id } = await Hostel.create({ name: roll, capacity: 10 }, options);
    await InventoryHostel.create({ inventory_id, hostel_id }, options);
    const { userId: student_id } = await User.create({ userName: roll, roll_number: roll, hostel_id,
      roleId: role.roleId, password: 'fixture', userMail: roll + '@example.invalid' }, options);
    await Attendance.create({ student_id, hostel_id, date: '2026-07-01', is_monthly: true,
      totalManDays: days, status: 'P', marked_by: student_id }, options);
    students.push({ student_id, hostel_id, roll, days });
  }
  const hostel_ids = students.map(row => row.hostel_id);
  const [first, second] = hostel_ids;
  await InventoryBillingPolicy.create({ inventory_id, effective_from: '2026-07-01', mode: 'shared', hostel_ids }, options);
  const statement = { year: 2026, month: 8, source_hash: 'a'.repeat(64), payload: sampleBilling };
  await HistoricalBilling.create({ ...statement, hostel_id: second }, options);
  for (const id of hostel_ids) {
    const report = await historicalDailyReport(id, 8, 2026, transaction);
    assert.equal(report.sourceHostelId, second);
    assert.equal(report.daily.dailyRate, 50.25);
    assert.deepEqual(report.daily.coveredHostelIds, hostel_ids);
  }
  await HistoricalBilling.create({ ...statement, hostel_id: first }, options);
  await assert.rejects(historicalDailyReport(first, 8, 2026, transaction), /Multiple historical statements/);

  const type = await ExpenseType.create({ name: tag }, options);
  await MessDailyExpense.create({ expense_type_id: type.id, amount: 1050, hostel_id: first,
    expense_date: '2026-07-01', recorded_by: students[0].student_id }, options);
  const payload = { students, expenses: [{ name: tag, amount: 1050 }], deductions: [] };
  // A connection-local table keeps the fixture separate from any imported archive.
  await sequelize.query(`CREATE TEMPORARY TABLE tbl_historicalmessinputs (
    inventory_id INT, month INT, year INT, total_man_days INT, gross_expenses DECIMAL(12,2),
    total_deductions DECIMAL(12,2), payload JSON)`, options);
  try {
    await sequelize.query('INSERT INTO tbl_historicalmessinputs VALUES (?,7,2026,35,1050,0,?)',
      { transaction, replacements: [inventory_id, JSON.stringify(payload)] });
    for (const student of students) {
      const result = await historicalMonthlyRate(student.hostel_id, 7, 2026, transaction);
      assert.equal(result.dailyRate, 30);
      assert.equal(result.totalManDays, 35);
      assert.equal(result.billing.totalManDays, student.days);
    }
    await sequelize.query('UPDATE tbl_historicalmessinputs SET total_man_days=34', options);
    await assert.rejects(historicalMonthlyRate(first, 7, 2026, transaction), /attendance controls disagree/);
  } finally {
    await sequelize.query('DROP TEMPORARY TABLE tbl_historicalmessinputs', options);
  }
} finally {
  await transaction.rollback();
  await sequelize.close();
}
