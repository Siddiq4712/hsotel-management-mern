import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { DailyConsumption, InventoryBatch, InventoryTransaction, Item, ItemStock, RestockPlan, UOM } from '../models/index.js';
import { MonthlyConsumption } from '../models/inventoryBilling.js';
import { assertBillingOpen, inventoryPolicy, policyError, schoolToday } from '../services/inventoryBilling.js';
import { messInventoryContext } from '../services/inventoryScope.js';
import { loadHistoricalMessInput } from '../services/historicalMonthlyRate.js';
import { allocateWeightedStockIssue } from '../services/weightedStockIssue.js';
import { consumptionMonth, dailyConsumptionInScope, findMonthlyConsumption, importedMonthlyConsumption, monthlyConsumptionWhere, positiveConsumptionOnDate } from '../services/monthlyConsumptionPeriod.js';

async function entryScope(req, month, transaction) {
  if (typeof month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw policyError('Choose a billing month.', 400);
  const period = consumptionMonth(`${month}-01`);
  const requested = Number(req.body?.hostel_id ?? req.query?.hostel_id ?? 0);
  if (!Number.isSafeInteger(requested) || requested < 0) throw policyError('Choose a valid hostel.', 400);
  if (req.staffWorkspace && req.staffWorkspace.role !== 'mess') throw policyError('Open the Mess workspace to record consumption.', 403);
  const assigned = Number(req.staffWorkspace?.hostel?.id || (!req.staffWorkspace && req.user.hostel_id) || 0);
  if (requested && assigned && requested !== assigned) throw policyError('Choose the hostel assigned to this workspace.', 403);
  const inventorySelected = req.inventory_id || req.staffWorkspace?.inventory?.id;
  const request = !assigned && !inventorySelected && req.user.role === 'admin' && requested
    ? { user: { ...req.user, hostel_id: requested } }
    : { ...req, user: { ...req.user, hostel_id: assigned || null } };
  const context = await messInventoryContext(request, transaction);
  if (!context.inventory_id) throw policyError('Assign an inventory to this hostel before recording monthly consumption.');
  const policy = await inventoryPolicy(context.inventory_id, period.start, transaction);
  const selected = assigned || requested || (policy.hostel_ids.length === 1 ? policy.hostel_ids[0] : 0);
  if (selected && (!context.hostel_ids.includes(selected) || !policy.hostel_ids.includes(selected))) {
    throw policyError('The selected hostel does not belong to this inventory for the chosen month.', 403);
  }
  if (!policy.hostel_ids.length) throw policyError('No hostels use this inventory for the chosen month.');
  if (policy.mode === 'hostel' && !selected && (req.method !== 'GET' || req.query.entry !== 'menu')) {
    throw policyError('Choose a hostel for this billing month.', 400);
  }
  const hostel = context.hostels.find(row => Number(row.id) === selected);
  return { policy, period, hostelId: selected, label: policy.mode === 'shared' ? context.inventory.name : hostel?.name, month, transaction };
}

async function monthStatus(scope) {
  const { policy, hostelId, period, transaction } = scope;
  const posted = await findMonthlyConsumption(policy, hostelId, period, transaction);
  if (posted) return { method: 'monthly', posted_at: posted.createdAt, total_cost: Number(posted.total_cost), items: posted.items };
  if ((await importedMonthlyConsumption(policy.inventory_id, period, transaction)).length) {
    return { method: 'monthly', historical: true };
  }
  const daily = await DailyConsumption.findOne({
    where: dailyConsumptionInScope(policy, hostelId, period),
    attributes: ['id'], transaction,
  });
  return { method: daily ? 'daily' : null };
}

async function monthlyBlock(scope, status) {
  const { policy, hostelId, period, transaction } = scope;
  if (status.method === 'daily') return 'This month already has daily consumption. Open the Consumption Report to review the entries.';
  if (status.method === 'monthly') return 'Monthly consumption is already recorded for this scope.';
  if (period.end > schoolToday()) return 'Monthly totals can be posted on the last day of the month or later.';
  const billingScope = policy.mode === 'shared' ? policy : { ...policy, hostel_ids: [hostelId] };
  if (await loadHistoricalMessInput(policy.inventory_id, period.month, period.year, transaction)) return 'This month has an archived billing statement.';
  try { await assertBillingOpen(billingScope, period.start, transaction); }
  catch (error) {
    if (error.status === 409) return error.message;
    throw error;
  }
  return null;
}

function entryQuantities(items) {
  if (!Array.isArray(items) || !items.length) throw policyError('Enter a quantity for at least one item.', 400);
  const quantities = new Map();
  for (const row of items) {
    const id = Number(row?.item_id);
    const quantity = Number(row?.quantity);
    if (!Number.isSafeInteger(id) || id < 1 || !['number', 'string'].includes(typeof row?.quantity)
      || !/^\d+(?:\.\d{1,2})?$/.test(String(row.quantity)) || quantity <= 0 || quantity >= 100000000) {
      throw policyError('Enter a valid item and a positive quantity with up to two decimal places.', 400);
    }
    if (quantities.has(id)) throw policyError('Enter one monthly total per item.', 400);
    quantities.set(id, quantity);
  }
  return quantities;
}

async function preparePosting(scope, quantities) {
  const { policy, period, transaction } = scope;
  const inventory = { inventory_id: policy.inventory_id };
  const selected = { item_id: { [Op.in]: [...quantities.keys()] } };
  const laterIssues = await DailyConsumption.findOne({
    where: {
      [Op.or]: [inventory, { inventory_id: null, hostel_id: { [Op.in]: policy.hostel_ids } }],
      ...selected, consumption_date: { [Op.gt]: period.end },
    },
    attributes: ['id'], transaction,
  });
  const laterImported = await InventoryTransaction.findOne({
    where: { ...inventory, ...selected, transaction_type: 'consumption', transaction_date: { [Op.gt]: period.end } },
    attributes: ['id'], transaction,
  });
  const laterMonths = await MonthlyConsumption.findAll({
    where: { ...inventory, period_start: { [Op.gt]: period.start } },
    attributes: ['items'], transaction,
  });
  if (laterIssues || laterImported || laterMonths.some(row => row.items.some(item => quantities.has(item.item_id)))) {
    throw policyError('An item has stock usage after this month. Reconcile the later movements before posting an older monthly total.');
  }

  const stocks = await ItemStock.findAll({
    where: { ...inventory, ...selected },
    include: [{ model: Item, include: [{ model: UOM, as: 'UOM' }] }],
    order: [['item_id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE,
  });
  const batches = await InventoryBatch.findAll({
    where: { ...inventory, ...selected, purchase_date: { [Op.lte]: period.end }, status: 'active', quantity_remaining: { [Op.gt]: 0 } },
    order: [['item_id', 'ASC'], ['purchase_date', 'ASC'], ['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE,
  });
  if (stocks.length !== quantities.size) throw policyError('One or more items do not have stock in this inventory.', 400);
  return stocks.map(stock => {
    const item = stock.Item;
    const quantity = quantities.get(stock.item_id);
    const lots = batches.filter(batch => batch.item_id === stock.item_id);
    const available = lots.reduce((sum, batch) => sum + Number(batch.quantity_remaining), 0);
    if (!item?.UOM) throw policyError('Each item must have a base unit before posting consumption.', 400);
    if (quantity > Number(available.toFixed(8)) || quantity > Number(stock.current_stock)) {
      throw policyError(`${item.name} has only ${Math.min(Number(stock.current_stock), Number(available.toFixed(8)))} ${item.UOM.abbreviation} available for this period.`, 400);
    }
    const value = lots.reduce((sum, batch) => sum + Number(batch.quantity_remaining) * Number(batch.unit_price), 0);
    const rate = value / available;
    const allocations = allocateWeightedStockIssue(lots, quantity);
    return { stock, allocations, line: {
      item_id: item.id, name: item.name, unit: item.UOM.abbreviation, quantity,
      unit_cost: Number(rate.toFixed(8)), cost: Number((quantity * rate).toFixed(2)),
      batches: allocations.map(({ batch, used }) => ({ batch_id: batch.id, quantity: used })),
    } };
  });
}

async function postStock(scope, prepared) {
  const { policy, hostelId, period, transaction } = scope;
  for (const { stock, allocations, line } of prepared) {
    for (const { batch, remaining } of allocations) {
      await batch.update({ quantity_remaining: remaining, status: remaining > 0 ? 'active' : 'depleted' }, { transaction });
    }
    await stock.update({ current_stock: Number(stock.current_stock) - line.quantity, last_updated: new Date() }, { transaction });
    const [restock, created] = await RestockPlan.findOrCreate({
      where: { inventory_id: policy.inventory_id, item_id: line.item_id, month: period.month, year: period.year },
      defaults: { hostel_id: hostelId || policy.hostel_ids[0], quantity_needed: line.quantity, last_consumed_at: period.end },
      transaction,
    });
    if (!created) await restock.update({ quantity_needed: Number(restock.quantity_needed) + line.quantity, last_consumed_at: period.end }, { transaction });
  }
}

export async function monthlyConsumptionStatus(req, res) {
  try {
    const scope = await entryScope(req, req.query.month);
    if (scope.policy.mode === 'hostel' && !scope.hostelId) {
      return res.json({ success: true, data: { hostel_required: true } });
    }
    const status = await monthStatus(scope);
    const forEntry = req.query.entry === 'monthly';
    let daily_entry_type;
    if (req.query.date) {
      const selected = consumptionMonth(req.query.date);
      if (selected.start !== scope.period.start) throw policyError('Choose a date in the selected month.', 400);
      const daily = await DailyConsumption.findOne({
        where: positiveConsumptionOnDate(scope.policy, scope.hostelId, selected.date),
        attributes: ['meal_type'], order: [['id', 'ASC']],
      });
      daily_entry_type = daily?.meal_type ?? null;
    }
    const details = forEntry ? { ...status, blocked_reason: await monthlyBlock(scope, status) } : { method: status.method };
    res.json({ success: true, data: { ...details, label: scope.label, daily_entry_type } });
  } catch (error) { sendError(res, error); }
}

function writeMonthlyConsumption(post) {
  return async (req, res) => {
    try {
      const quantities = entryQuantities(req.body?.items);
      const data = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, async transaction => {
        const scope = await entryScope(req, req.body.month, transaction);
        const status = await monthStatus(scope);
        const blocked = await monthlyBlock(scope, status);
        if (blocked) throw policyError(blocked);
        const prepared = await preparePosting(scope, quantities);
        const items = prepared.map(row => row.line);
        const total_cost = items.reduce((sum, line) => sum + Math.round(line.cost * 100), 0) / 100;
        if (!post) return { items, total_cost, label: scope.label };
        if (req.body.expected_total_cost !== total_cost) throw policyError('Stock valuation changed. Review the monthly total again before posting.');
        await postStock(scope, prepared);
        const { policy, hostelId, period } = scope;
        const record = await MonthlyConsumption.create({
          ...monthlyConsumptionWhere(policy, hostelId, period.start),
          hostel_id: policy.mode === 'shared' ? null : hostelId,
          items, total_cost, recorded_by: req.user.userId,
        }, { transaction });
        return { items, total_cost, label: scope.label, posted_at: record.createdAt };
      });
      res.status(post ? 201 : 200).json({ success: true, data });
    } catch (error) { sendError(res, error); }
  };
}

function sendError(res, error) {
  if (!error.status) console.error('[monthly consumption]', error);
  res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to load or post monthly consumption.' });
}

export const previewMonthlyConsumption = writeMonthlyConsumption(false);
export const postMonthlyConsumption = writeMonthlyConsumption(true);
