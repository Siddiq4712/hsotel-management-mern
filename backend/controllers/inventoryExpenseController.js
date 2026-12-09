import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { MessDailyExpense, ExpenseType, User, Hostel } from '../models/index.js';
import { consumptionPolicy, hostelPolicy, inventoryFinancialWhere, inventoryPolicy, schoolToday, policyError } from '../services/inventoryBilling.js';

const include = [{ model: ExpenseType, as: 'ExpenseType', attributes: ['id', 'name'] }, { model: User, as: 'RecordedBy', attributes: ['userId', 'userName'] }];
function valid(body) {
  if (!Number.isInteger(Number(body.expense_type_id)) || Number(body.expense_type_id) <= 0 || !Number.isFinite(Number(body.amount)) || Number(body.amount) <= 0 || !body.expense_date) throw policyError('Category, positive amount and expense date are required.', 400);
  return { expense_type_id: Number(body.expense_type_id), amount: Number(body.amount), expense_date: body.expense_date, description: body.description || null };
}
function accessible(row, policy, hostelId) {
  if (row.inventory_id != null && Number(row.inventory_id) !== Number(policy.inventory_id)) return false;
  if (policy.mode === 'shared') return policy.hostel_ids.includes(row.hostel_id) || row.hostel_id === null && row.inventory_id != null;
  return row.hostel_id != null && (hostelId ? row.hostel_id === Number(hostelId) : policy.hostel_ids.includes(row.hostel_id));
}
async function readPolicy(req, date) {
  const inventoryId = req.inventory_id || req.staffWorkspace?.inventory?.id;
  if (inventoryId) return inventoryPolicy(inventoryId, date);
  return hostelPolicy(req.user.hostel_id, date);
}
async function writePolicy(req, date, transaction) {
  const inventoryId = req.inventory_id || req.staffWorkspace?.inventory?.id;
  const target = req.user.hostel_id || (inventoryId ? { inventory_id: inventoryId } : null);
  const policy = await consumptionPolicy(target, date, transaction);
  if (inventoryId && (Number(policy.inventory_id) !== Number(inventoryId)
      || req.user.hostel_id && !policy.hostel_ids.includes(Number(req.user.hostel_id)))) {
    throw policyError('This hostel used a different inventory for the billing period.');
  }
  return policy;
}
export async function createScopedExpense(req, res) {
  try {
    const body = valid(req.body);
    const data = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, async transaction => {
      const policy = await writePolicy(req, body.expense_date, transaction);
      return MessDailyExpense.create({ ...body, hostel_id: policy.mode === 'shared' ? null : req.user.hostel_id,
        inventory_id: policy.inventory_id || null, recorded_by: req.user.userId }, { transaction });
    });
    res.status(201).json({ success: true, data });
  } catch (error) { res.status(error.status || 500).json({ success: false, message: error.message }); }
}
export async function listScopedExpenses(req, res) {
  try {
    const policy = await readPolicy(req, req.query.from_date || schoolToday());
    const hostelIdsForPolicy = policy.mode === 'shared' || !req.user.hostel_id ? policy.hostel_ids : [Number(req.user.hostel_id)];
    const where = policy.inventory_id
      ? inventoryFinancialWhere(policy.inventory_id, hostelIdsForPolicy, policy.mode === 'shared')
      : { hostel_id: { [Op.in]: hostelIdsForPolicy } };
    if (req.query.from_date && req.query.to_date) where.expense_date = { [Op.between]: [req.query.from_date, req.query.to_date] };
    if (req.query.expense_type_id && req.query.expense_type_id !== 'all') where.expense_type_id = req.query.expense_type_id;
    const rows = await MessDailyExpense.findAll({ where, include, order: [['expense_date', 'DESC'], ['id', 'DESC']] });
    const hostelIds = [...new Set(rows.map(row => row.hostel_id).filter(Boolean))];
    const hostels = hostelIds.length ? await Hostel.findAll({ where: { id: { [Op.in]: hostelIds } }, attributes: ['id', 'name'], raw: true }) : [];
    const names = new Map(hostels.map(hostel => [hostel.id, hostel.name]));
    const data = rows.map(row => ({ ...row.toJSON(), hostel_name: names.get(row.hostel_id) }));
    res.json({ success: true, data });
  } catch (error) { res.status(error.status || 500).json({ success: false, message: error.message }); }
}
export async function getScopedExpense(req, res) {
  try {
    const row = await MessDailyExpense.findByPk(req.params.id, { include });
    const policy = await readPolicy(req, row?.expense_date || schoolToday());
    if (!row || !accessible(row, policy, req.user.hostel_id)) throw policyError('Expense not found in this billing scope.', 404);
    res.json({ success: true, data: row });
  } catch (error) { res.status(error.status || 500).json({ success: false, message: error.message }); }
}
async function mutate(req, res, remove) {
  try {
    const body = remove ? null : valid(req.body);
    await sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, async transaction => {
      let row = await MessDailyExpense.findByPk(req.params.id, { transaction });
      const policy = await writePolicy(req, row?.expense_date || schoolToday(), transaction);
      if (!row || !accessible(row, policy, req.user.hostel_id)) throw policyError('Expense not found in this billing scope.', 404);
      const originalDate = row.expense_date;
      row = await MessDailyExpense.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row || row.expense_date !== originalDate || !accessible(row, policy, req.user.hostel_id)) throw policyError('This expense changed. Refresh before editing it.');

      if (remove) await row.destroy({ transaction });
      else {
        const next = await writePolicy(req, body.expense_date, transaction);
        if (next.mode !== policy.mode || next.inventory_id !== policy.inventory_id) throw policyError('An expense cannot be moved between billing scopes. Record a separate correction.');
        await row.update(body, { transaction });
      }
    });
    res.json({ success: true });
  } catch (error) { res.status(error.status || 500).json({ success: false, message: error.message }); }
}
export const updateScopedExpense = (req, res) => mutate(req, res, false);
export const deleteScopedExpense = (req, res) => mutate(req, res, true);
