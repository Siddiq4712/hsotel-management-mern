import assert from 'node:assert/strict';
import test from 'node:test';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { AdditionalIncome, DailyConsumption, Enrollment, FoodOrder, Holiday, Hostel, Inventory, InventoryHostel, MessBill,
  MessBillingSnapshot, MessDailyExpense, ReductionDay, StudentFee } from '../models/index.js';
import { InventoryBillingPolicy, MonthlyConsumption } from '../models/inventoryBilling.js';
import { getAdminDailyRateReport } from '../controllers/adminReportController.js';
import { inventoryReport } from '../controllers/inventoryReportController.js';
import { loadAdminMonthlyMessReport } from '../services/monthlyMessReport.js';
import { billingMonth } from '../services/billingDays.js';
import { loadMessExpenseReport } from '../services/messExpenseReport.js';
import { HistoricalBilling } from '../utils/historicalBilling.js';

test('monthly report separates open-month fees and preserves the final rounded bill', async t => {
  t.mock.method(InventoryBillingPolicy, 'findAll', async () => []);
  t.mock.method(InventoryHostel, 'findByPk', async () => null);
  t.mock.method(MessBillingSnapshot, 'findOne', async () => null);
  t.mock.method(MessBill, 'count', async () => 0);
  t.mock.method(DailyConsumption, 'sum', async () => 2700.5);
  t.mock.method(MonthlyConsumption, 'sum', async () => null);
  t.mock.method(FoodOrder, 'sum', async () => 0);
  for (const model of [Holiday, ReductionDay, MessDailyExpense, AdditionalIncome]) t.mock.method(model, 'findAll', async () => []);
  const student = { student_id: 3, Student: { userName: 'Example Student' } };
  t.mock.method(Enrollment, 'findAll', async () => [{ ...student, get: () => student }]);
  t.mock.method(StudentFee, 'findAll', async () => [
    ['guest', '30.00'], ['fine', '20.00'], ['other_expense', '10.00'], ['bed_charge', '25.00'], ['newspaper', '15.00']
  ].map(([fee_type, amount]) => ({ student_id: 3, fee_type, amount })));

  const april = await loadAdminMonthlyMessReport(2, 4, 2027);
  assert.deepEqual(april.rows[0], {
    name: 'Example Student', messDays: 30, dailyRate: 2700.5 / 30, messAmount: 2700.5, additionalAmount: 10,
    bedCharges: 25, guestIncome: 30, hinduIndianExpress: 15, aprilFine: 20, total: 2800.5, netAmount: 2801
  });
  const may = await loadAdminMonthlyMessReport(2, 5, 2027);
  assert.equal(may.rows[0].additionalAmount, 30);
  assert.equal(may.rows[0].aprilFine, 0);
  assert.equal(may.rows[0].netAmount, 2801);
});

test('shared August report uses source-linked fees and keeps unexplained splits blank', async t => {
  const imported = { sourceSheet: 'MANDAYS', studentId: 3, sourceRow: 4, name: 'Example Student', additionalAmount: 90, total: 110.5, finalAmount: 111 };
  const payload = { daily: {}, rows: [imported, { ...imported, studentId: 4, sourceRow: 5 }] };
  t.mock.method(InventoryBillingPolicy, 'findAll', async () => [{ inventory_id: 10, mode: 'shared', hostel_ids: [1, 2] }]);
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, name: 'North' }, { id: 2, name: 'South' }]);
  t.mock.method(HistoricalBilling, 'findAll', async () => [{ hostel_id: 2, payload }]);
  t.mock.method(StudentFee, 'findAll', async ({ where }) => {
    assert.equal(where.hostel_id, 2);
    return [
      { student_id: 3, fee_type: 'additional', amount: 60, description: 'Historical August workbook MANDAYS row 4' },
      { student_id: 3, fee_type: 'guest', amount: 20, description: 'Historical August workbook MANDAYS row 4' },
      { student_id: 3, fee_type: 'fine', amount: 10, description: 'Historical August workbook MANDAYS row 4' },
      { student_id: 4, fee_type: 'additional', amount: 90, description: 'Later charge' }
    ];
  });

  const report = await loadAdminMonthlyMessReport(1, 8, 2026);
  assert.equal(report.scopeLabel, 'North + South');
  assert.equal(report.rows.length, 2);
  assert.deepEqual(report.rows.map(row => [row.additionalAmount, row.guestIncome, row.aprilFine, row.total, row.netAmount]), [
    [60, 20, 10, 110.5, 111], [90, null, null, 110.5, 111]
  ]);
});

test('expense details uses archive categories without inventing entry dates', async t => {
  t.mock.method(InventoryBillingPolicy, 'findAll', async () => [{ inventory_id: 10, mode: 'shared', hostel_ids: [1, 2, 156] }]);
  const archive = { gross_expenses: '107.24', payload: {
    students: [{ hostel_id: 1 }, { hostel_id: 2 }, { hostel_id: 156 }],
    expenses: [{ name: 'Rice & Grocery', amount: 102.2399 }, { name: 'Water Charges', amount: 5 }]
  } };
  t.mock.method(sequelize, 'query', async () => [[archive]]);
  t.mock.method(Hostel, 'findAll', async () => [{ name: 'North' }, { name: 'South' }, { name: 'LAPC' }]);
  const report = await loadMessExpenseReport(156, billingMonth(9, 2026));
  assert.equal(report.scopeLabel, 'North + South + LAPC');
  assert.equal(report.status, 'Monthly workbook');
  assert.equal(report.entries, undefined);
  assert.deepEqual(report.categories, [{ category: 'Rice & Grocery', amount: 102.24 }, { category: 'Water Charges', amount: 5 }]);
  assert.equal(report.total, 107.24);
  archive.gross_expenses = '107.22';
  await assert.rejects(loadMessExpenseReport(156, billingMonth(9, 2026)), /do not match the monthly total/);
});

test('expense details combines shared records and stock consumption within the selected month', async t => {
  t.mock.method(InventoryBillingPolicy, 'findAll', async () => [{ inventory_id: 10, mode: 'shared', hostel_ids: [1, 2] }]);
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, name: 'North' }, { id: 2, name: 'South' }]);
  const scope = [{ hostel_id: { [Op.in]: [1, 2] } }, { hostel_id: null, inventory_id: 10 }];
  t.mock.method(MessDailyExpense, 'findAll', async ({ where }) => {
    assert.deepEqual(where[Op.or], scope);
    assert.deepEqual(where.expense_date[Op.between], ['2026-12-01', '2026-12-31']);
    return [{ hostel_id: 1, expense_date: '2026-12-10', amount: '42.10', ExpenseType: { name: 'Gas' }, RecordedBy: { userName: 'Mess Staff' } },
      { hostel_id: null, expense_date: '2026-12-12', amount: '10.30', ExpenseType: { name: 'Gas' } }];
  });
  t.mock.method(DailyConsumption, 'findAll', async ({ where }) => {
    assert.deepEqual(where[Op.or], scope);
    assert.deepEqual(where.consumption_date[Op.between], ['2026-12-01', '2026-12-31']);
    return [{ hostel_id: 2, consumption_date: '2026-12-11', amount: '27.99' }];
  });
  t.mock.method(MonthlyConsumption, 'findAll', async () => []);
  const report = await loadMessExpenseReport(2, billingMonth(12, 2026));
  assert.deepEqual(report.entries.map(row => [row.date, row.scope, row.recordedBy]), [
    ['2026-12-10', 'North', 'Mess Staff'], ['2026-12-11', 'South', null], ['2026-12-12', 'Shared inventory', null]
  ]);
  assert.deepEqual(report.categories, [{ category: 'Gas', amount: 52.4 }, { category: 'Rice & Grocery', amount: 27.99 }]);
  assert.equal(report.total, 80.39);
});

test('admin daily rate report resolves shared scope label, status, and separate water food cost', async t => {
  t.mock.method(InventoryBillingPolicy, 'findAll', async () => [{ inventory_id: 10, mode: 'shared', hostel_ids: [1, 2] }]);
  t.mock.method(InventoryHostel, 'findByPk', async () => null);
  t.mock.method(MessBillingSnapshot, 'findOne', async () => null);
  t.mock.method(MessBill, 'count', async () => 0);
  t.mock.method(DailyConsumption, 'sum', async () => 0);
  t.mock.method(MonthlyConsumption, 'sum', async (_field, { where }) => {
    assert.equal(where.period_start, '2026-12-01');
    return where.inventory_id === 10 && where.hostel_id === null ? 1000 : 0;
  });
  t.mock.method(FoodOrder, 'sum', async () => 0);
  t.mock.method(Holiday, 'findAll', async () => []);
  t.mock.method(ReductionDay, 'findAll', async () => []);
  t.mock.method(AdditionalIncome, 'findAll', async () => []);
  t.mock.method(MessDailyExpense, 'findAll', async ({ where }) => (
    where.hostel_id?.[Op.in]?.includes(1) ? [{ amount: '200.00', ExpenseType: { name: 'Water Charges' } }] : []
  ));
  t.mock.method(Enrollment, 'findAll', async ({ where }) => (
    where.hostel_id === 1 ? [{ student_id: 3, get() { return this; } }] : [{ student_id: 4, get() { return this; } }]
  ));
  t.mock.method(Hostel, 'findAll', async () => [{ name: 'North Hostel' }, { name: 'South Hostel' }]);

  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await getAdminDailyRateReport({ reportHostel: { id: 1 }, query: { month: '12', year: '2026' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.scopeLabel, 'North Hostel + South Hostel');
  assert.equal(res.body.data.status, 'Calculated preview');
  assert.equal(res.body.data.waterTotal, 200);
  assert.equal(res.body.data.totalExpenses, 1200);
  assert.equal(res.body.data.foodExpenses, 1000);
  assert.equal(res.body.data.dailyRate, 1000 / 62);
});

test('inventory rate report uses covered group man-days for historical monthly summaries even under hostel policy', async t => {
  const archive = {
    inventory_id: 10, month: 9, year: 2026, total_man_days: 35, gross_expenses: 1100, total_deductions: 100,
    payload: {
      students: [{ student_id: 10, hostel_id: 1, roll: 'A', days: 20 }, { student_id: 20, hostel_id: 2, roll: 'B', days: 15 }],
      expenses: [{ name: 'Rice & Grocery', amount: 1100 }],
      deductions: [{ name: 'Cash Token', amount: 100 }],
    }
  };
  t.mock.method(sequelize, 'transaction', async () => ({ commit: async () => {}, rollback: async () => {} }));
  t.mock.method(Inventory, 'findByPk', async () => ({ id: 10, name: 'Pool' }));
  t.mock.method(InventoryBillingPolicy, 'findAll', async () => [{ inventory_id: 10, mode: 'hostel', hostel_ids: [1, 2] }]);
  t.mock.method(InventoryBillingPolicy, 'findOne', async () => ({ inventory_id: 10, mode: 'hostel', hostel_ids: [1, 2] }));
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, name: 'North' }, { id: 2, name: 'South' }]);
  t.mock.method(sequelize, 'query', async () => [[archive]]);
  const attendanceRows = archive.payload.students.map(row => ({ ...row, totalManDays: row.days }));
  const { Attendance, User } = await import('../models/index.js');
  t.mock.method(Attendance, 'findAll', async () => attendanceRows);
  t.mock.method(User, 'findAll', async () => archive.payload.students.map(r => ({ userId: r.student_id, roll_number: r.roll })));
  t.mock.method(MessDailyExpense, 'findAll', async () => [{ amount: 1100, ExpenseType: { name: 'Rice & Grocery' } }]);
  t.mock.method(AdditionalIncome, 'findAll', async () => [{ amount: 100, IncomeType: { name: 'Cash Token' } }]);
  for (const model of [Attendance, (await import('../models/index.js')).GPSAttendance, DailyConsumption, FoodOrder, MessBill, MessBillingSnapshot]) {
    t.mock.method(model, 'count', async () => 0);
  }

  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await inventoryReport({ user: { role: 'admin' }, params: { id: '10' }, query: { month: '9', year: '2026', kind: 'rate', format: 'preview', hostel_id: '1' } }, res);
  assert.equal(res.statusCode, 200, res.body?.message);
  assert.equal(res.body.data.summary.totalManDays, 35);
  assert.equal(res.body.data.summary.dailyRate, 1000 / 35);
});
