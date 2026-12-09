import { Op } from 'sequelize';
import { DailyConsumption, InventoryTransaction } from '../models/index.js';
import { MonthlyConsumption } from '../models/inventoryBilling.js';
import { datePeriod, inventoryFinancialWhere, policyError } from './inventoryBilling.js';

export const DAILY_TOTAL = 'daily_total';

export function consumptionMonth(date) {
  const period = datePeriod(date);
  return { ...period, end: new Date(Date.UTC(period.year, period.month, 0)).toISOString().slice(0, 10) };
}

export function monthlyConsumptionWhere(policy, hostelId, periodStart) {
  return {
    inventory_id: policy.inventory_id,
    scope_key: policy.mode === 'shared' ? 'shared' : `hostel:${hostelId}`,
    period_start: periodStart,
  };
}

export async function importedMonthlyConsumption(inventoryId, period, transaction, include = []) {
  if (!inventoryId) return [];
  const rows = await InventoryTransaction.findAll({
    where: {
      inventory_id: inventoryId, transaction_type: 'consumption',
      transaction_date: { [Op.between]: [period.start, period.end] },
      notes: { [Op.like]: '%monthly_consumption_summary%' },
    },
    include, order: [['id', 'ASC']], transaction,
  });
  return rows.filter(row => {
    try { return JSON.parse(row.notes)?.kind === 'monthly_consumption_summary'; }
    catch { return false; }
  });
}

export async function findMonthlyConsumption(policy, hostelId, period, transaction) {
  if (!policy.inventory_id) return null;
  return MonthlyConsumption.findOne({ where: monthlyConsumptionWhere(policy, hostelId, period.start), transaction });
}

export function dailyConsumptionInScope(policy, hostelId, period) {
  const shared = policy.mode === 'shared';
  const where = policy.inventory_id
    ? inventoryFinancialWhere(policy.inventory_id, shared ? policy.hostel_ids : [Number(hostelId)], shared)
    : { hostel_id: Number(hostelId) };
  return { ...where, consumption_date: { [Op.between]: [period.start, period.end] } };
}

export function positiveConsumptionOnDate(policy, hostelId, date) {
  return { ...dailyConsumptionInScope(policy, hostelId, { start: date, end: date }), consumption_date: date,
    quantity_consumed: { [Op.gt]: 0 } };
}

export async function assertDailyEntryCompatible(policy, hostelId, date, type, transaction) {
  const where = positiveConsumptionOnDate(policy, hostelId, date);
  if (type !== DAILY_TOTAL) where.meal_type = DAILY_TOTAL;
  if (await DailyConsumption.findOne({ where, attributes: ['id'], transaction })) {
    throw policyError(type === DAILY_TOTAL
      ? 'Consumption is already recorded for this date. Open the Consumption Report to review the entries.'
      : 'A daily total is already recorded for this date. Open the Consumption Report to review it.');
  }
}

export async function assertDailyConsumptionAllowed(policy, hostelId, date, transaction) {
  if (!policy.inventory_id) return;
  const period = consumptionMonth(date);
  if (await findMonthlyConsumption(policy, hostelId, period, transaction)
    || (await importedMonthlyConsumption(policy.inventory_id, period, transaction)).length) {
    throw policyError('This month is already recorded as monthly consumption. Open the Consumption Report to review the totals.');
  }
}
