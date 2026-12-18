import { Op, fn, col } from 'sequelize';
import { DailyConsumption, ExpenseType, Hostel, MessDailyExpense, User } from '../models/index.js';
import { historicalDailyReport } from './historicalDailyReport.js';
import { loadHistoricalMessInput } from './historicalMonthlyRate.js';
import { hostelPolicy, policyError } from './inventoryBilling.js';
import { MonthlyConsumption } from '../models/inventoryBilling.js';

const cents = amount => Math.round(Number(amount) * 100);

function expenseSummary(rows) {
  const totals = new Map();
  for (const { category, amount } of rows) {
    totals.set(category, (totals.get(category) ?? 0) + cents(amount));
  }
  return {
    categories: [...totals].map(([category, amount]) => ({ category, amount: amount / 100 })),
    total: [...totals.values()].reduce((sum, amount) => sum + amount, 0) / 100
  };
}

function archivedExpenses(expenses, expectedTotal, scopeLabel, status) {
  if (!Array.isArray(expenses) || !expenses.length || expenses.some(row => !row.name || row.amount == null || !Number.isFinite(Number(row.amount)))) {
    throw policyError('The archived mess expense categories are incomplete. Review the monthly source.');
  }
  const summary = expenseSummary(expenses.map(row => ({ category: row.name, amount: row.amount })));
  if (summary.total !== cents(expectedTotal) / 100) {
    throw policyError('The archived mess expense categories do not match the monthly total.');
  }
  return { ...summary, scopeLabel, status, note: 'The archive contains monthly category totals. Individual expense entries are unavailable in this report.' };
}

export async function loadMessExpenseReport(hostelId, { start, end, month, year }) {
  const approved = await historicalDailyReport(hostelId, month, year);
  if (approved) {
    return { ...archivedExpenses(approved.daily.expenses, approved.daily.subTotal, approved.daily.scopeLabel, 'Approved historical statement'),
      coveredHostelIds: approved.daily.coveredHostelIds || [Number(hostelId)] };
  }

  const policy = await hostelPolicy(hostelId, start);
  const archive = await loadHistoricalMessInput(policy.inventory_id, month, year);
  const archivedHostels = [...new Set((archive?.payload?.students ?? []).map(row => Number(row.hostel_id)).filter(Boolean))];
  if (archivedHostels.includes(Number(hostelId))) {
    const hostels = await Hostel.findAll({ where: { id: { [Op.in]: archivedHostels } }, attributes: ['name'], order: [['id', 'ASC']], raw: true });
    return { ...archivedExpenses(archive.payload.expenses, archive.gross_expenses, hostels.map(row => row.name).join(' + '), 'Monthly workbook'), coveredHostelIds: archivedHostels };
  }

  const shared = policy.mode === 'shared' && policy.hostel_ids.includes(Number(hostelId));
  const ids = shared ? policy.hostel_ids : [hostelId];
  const scope = shared ? { [Op.or]: [{ hostel_id: { [Op.in]: ids } }, { hostel_id: null, inventory_id: policy.inventory_id }] } : { hostel_id: hostelId };
  const range = { [Op.between]: [start, end] };
  const [expenses, consumption, monthlyConsumption, hostels] = await Promise.all([
    MessDailyExpense.findAll({ where: { ...scope, expense_date: range }, attributes: ['hostel_id', 'expense_date', 'amount', 'description'],
      include: [{ model: ExpenseType, as: 'ExpenseType', attributes: ['name'] }, { model: User, as: 'RecordedBy', attributes: ['userName'] }],
      order: [['expense_date', 'ASC'], ['id', 'ASC']] }),
    DailyConsumption.findAll({ where: { ...scope, consumption_date: range }, attributes: ['hostel_id', 'consumption_date', [fn('SUM', col('total_cost')), 'amount']],
      group: ['hostel_id', 'consumption_date'], raw: true }),
    MonthlyConsumption.findAll({ where: { ...scope, period_start: start }, attributes: ['hostel_id', 'period_start', 'total_cost'], raw: true }),
    Hostel.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'name'], order: [['id', 'ASC']], raw: true })
  ]);
  const hostelNames = new Map(hostels.map(row => [Number(row.id), row.name]));
  const expenseScope = id => id == null ? 'Shared inventory' : hostelNames.get(Number(id));
  const entries = [
    ...consumption.map(row => ({ date: row.consumption_date, category: 'Rice & Grocery', scope: expenseScope(row.hostel_id),
      description: 'Stock consumption for the day', recordedBy: null, amount: Number(row.amount) })),
    ...monthlyConsumption.map(row => ({ date: row.period_start.slice(0, 7), category: 'Rice & Grocery', scope: expenseScope(row.hostel_id),
      description: 'Stock consumption for the month', recordedBy: null, amount: Number(row.total_cost) })),
    ...expenses.map(row => ({ date: row.expense_date, category: row.ExpenseType?.name || 'Other expenses', scope: expenseScope(row.hostel_id),
      description: row.description, recordedBy: row.RecordedBy?.userName ?? null, amount: Number(row.amount) }))
  ].sort((a, b) => a.date.localeCompare(b.date));
  return { ...expenseSummary(entries), entries, scopeLabel: hostels.map(row => row.name).join(' + '), status: 'Expense ledger' };
}
