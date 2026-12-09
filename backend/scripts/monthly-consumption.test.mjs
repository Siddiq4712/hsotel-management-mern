import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { DailyConsumption, Hostel, Inventory, InventoryBatch, InventoryHostel, InventoryTransaction,
  ItemStock, MessBill, MessBillingSnapshot, RestockPlan } from '../models/index.js';
import { InventoryBillingPolicy, MonthlyConsumption } from '../models/inventoryBilling.js';
import { monthlyConsumptionStatus, postMonthlyConsumption, previewMonthlyConsumption } from '../controllers/monthlyConsumptionController.js';
import { assertDailyConsumptionAllowed, assertDailyEntryCompatible, DAILY_TOTAL } from '../services/monthlyConsumptionPeriod.js';

const month = '2025-04';
const transaction = { LOCK: { UPDATE: 'UPDATE' } };
const scope = { inventory_id: 10, mode: 'shared', hostel_ids: [1, 2] };
const request = (body = {}, hostel = 1) => ({
  user: { role: 'mess', userId: 99, hostel_id: hostel },
  body: { month, items: [{ item_id: 7, quantity: 25 }], ...body },
  query: { month, entry: 'monthly' },
});
async function call(handler, req) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler(req, res);
  return res;
}

function fixture(t) {
  const state = { posted: null, daily: null, later: null, finalized: false };
  const update = function(values, options) {
    assert.equal(options.transaction, transaction);
    Object.assign(this, values);
  };
  const stock = { item_id: 7, current_stock: 110, Item: { id: 7, name: 'Rice', UOM: { abbreviation: 'kg' } }, update };
  const batches = [
    { id: 8, item_id: 7, quantity_remaining: 40, unit_price: 40, update },
    { id: 9, item_id: 7, quantity_remaining: 60, unit_price: 50, update },
  ];
  t.mock.method(sequelize, 'transaction', async (options, work) => {
    assert.equal(options.isolationLevel, 'READ COMMITTED');
    return work(transaction);
  });
  t.mock.method(InventoryHostel, 'findByPk', async () => ({ inventory_id: 10 }));
  t.mock.method(InventoryHostel, 'findAll', async () => [{ hostel_id: 1 }, { hostel_id: 2 }]);
  t.mock.method(Inventory, 'findByPk', async (id, options) => {
    assert.equal(id, 10);
    if (options.transaction) assert.equal(options.lock, transaction.LOCK.UPDATE);
    return { id, name: 'Shared kitchen' };
  });
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, name: 'North' }, { id: 2, name: 'South' }]);
  t.mock.method(InventoryBillingPolicy, 'findOne', async () => scope);
  t.mock.method(MonthlyConsumption, 'findOne', async ({ where }) => {
    assert.deepEqual(where, { inventory_id: 10, scope_key: 'shared', period_start: '2025-04-01' });
    return state.posted;
  });
  t.mock.method(MonthlyConsumption, 'findAll', async () => []);
  t.mock.method(MonthlyConsumption, 'create', async (record, options) => {
    assert.equal(options.transaction, transaction);
    state.posted = { ...record, createdAt: '2025-05-01T00:00:00Z' };
    return state.posted;
  });
  t.mock.method(DailyConsumption, 'findOne', async ({ where }) => where.consumption_date?.[Op.gt] ? state.later : state.daily);
  t.mock.method(InventoryTransaction, 'findAll', async () => []);
  t.mock.method(InventoryTransaction, 'findOne', async () => null);
  t.mock.method(MessBill, 'findOne', async () => null);
  t.mock.method(MessBillingSnapshot, 'findOne', async () => state.finalized);
  t.mock.method(ItemStock, 'findAll', async () => [stock]);
  t.mock.method(InventoryBatch, 'findAll', async ({ where }) => {
    assert.equal(where.purchase_date[Op.lte], '2025-04-30');
    return batches;
  });
  t.mock.method(RestockPlan, 'findOrCreate', async () => [null, true]);
  return { state, stock, batches };
}

test('monthly preview leaves stock intact and confirmed posting deducts and records weighted costs once', async t => {
  const { state, stock, batches } = fixture(t);
  const preview = await call(previewMonthlyConsumption, request());
  assert.equal(preview.statusCode, 200, preview.body.message);
  assert.equal(preview.body.data.total_cost, 1150);
  assert.equal(stock.current_stock, 110);
  assert.equal(state.posted, null);

  assert.equal((await call(postMonthlyConsumption, request({ expected_total_cost: 1149 }))).statusCode, 409);
  assert.equal(stock.current_stock, 110);
  const posted = await call(postMonthlyConsumption, request({ expected_total_cost: 1150 }));
  assert.equal(posted.statusCode, 201, posted.body.message);
  assert.equal(stock.current_stock, 85);
  assert.deepEqual(batches.map(row => row.quantity_remaining), [30, 45]);
  assert.deepEqual(state.posted.items[0].batches, [{ batch_id: 8, quantity: 10 }, { batch_id: 9, quantity: 15 }]);
  assert.equal(state.posted.hostel_id, null);

  assert.equal((await call(postMonthlyConsumption, request({ expected_total_cost: 1150 }, 2))).statusCode, 409);
  assert.equal(stock.current_stock, 85);
  await assert.rejects(assertDailyConsumptionAllowed(scope, 2, '2025-04-30', transaction), /already recorded as monthly/);
});

test('monthly posting rejects daily overlap, later stock use, and finalized bills', async t => {
  const { state, stock } = fixture(t);
  state.daily = { id: 3, meal_type: DAILY_TOTAL };
  const status = await call(monthlyConsumptionStatus, request());
  assert.equal(status.body.data.method, 'daily');
  assert.match(status.body.data.blocked_reason, /already has daily consumption/);
  assert.match((await call(previewMonthlyConsumption, request())).body.message, /already has daily consumption/);
  await assert.rejects(assertDailyEntryCompatible(scope, 2, '2025-04-30', 'meal', transaction), /daily total is already recorded/);

  state.daily = null;
  state.later = { id: 4 };
  assert.match((await call(previewMonthlyConsumption, request())).body.message, /stock usage after this month/);
  state.later = null;
  state.finalized = true;
  assert.match((await call(previewMonthlyConsumption, request())).body.message, /finalized/);
  assert.equal(stock.current_stock, 110);
  assert.equal(state.posted, null);
});

test('weekly menu status waits for hostel attribution in a hostel-billed inventory', async t => {
  fixture(t);
  InventoryBillingPolicy.findOne.mock.mockImplementation(async () => ({ ...scope, mode: 'hostel' }));
  const req = {
    method: 'GET', user: { role: 'admin', userId: 99, hostel_id: 3 },
    staffWorkspace: { role: 'mess', inventory: { id: 10 } },
    query: { month, date: '2025-04-30', entry: 'menu' },
  };
  const status = await call(monthlyConsumptionStatus, req);
  assert.equal(status.statusCode, 200, status.body.message);
  assert.deepEqual(status.body.data, { hostel_required: true });
  assert.equal((await call(monthlyConsumptionStatus, { ...req, query: { ...req.query, hostel_id: 3 } })).statusCode, 403);
});
