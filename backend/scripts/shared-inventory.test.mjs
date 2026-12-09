import { InventoryBillingPolicy, InventoryMealEntry, MonthlyConsumption } from '../models/inventoryBilling.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import { installAdminWorkspace } from '../middleware/adminWorkspace.js';
import { requireMessWorkspaceInventory } from '../middleware/workspaceScope.js';
import { ConsumptionLog, DailyConsumption, Hostel, Inventory, InventoryBatch, InventoryHostel, InventoryTransaction, ItemStock, MessBill, MessBillingSnapshot, RestockPlan } from '../models/index.js';
import { _recordBulkConsumptionLogic } from '../controllers/messController.js';
import { inventoryScope, messInventoryContext } from '../services/inventoryScope.js';

test('inventory scope and Admin routing enforce assigned pools and preserve consuming hostel', async () => {
  const savedPolicy = InventoryBillingPolicy.findOne;
  InventoryBillingPolicy.findOne = async () => null;
  const saved = [Hostel.findAll, Hostel.findByPk, Inventory.findByPk, InventoryHostel.findAll, InventoryHostel.findByPk];
  const hostels = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
  const assignments = [{ hostel_id: 1, inventory_id: 10 }, { hostel_id: 2, inventory_id: 10 }, { hostel_id: 3, inventory_id: 20 }];
  Hostel.findAll = async options => options?.where?.id ? hostels.filter(hostel => options.where.id[Op.in].includes(hostel.id)) : hostels;
  Hostel.findByPk = async id => hostels.find(row => row.id === Number(id));
  Inventory.findByPk = async id => [10,20].includes(Number(id)) ? { id: Number(id), name: `Pool ${id}` } : null;
  InventoryHostel.findAll = async options => options?.where ? assignments.filter(row => row.inventory_id === options.where.inventory_id) : assignments;
  InventoryHostel.findByPk = async id => assignments.find(row => row.hostel_id === Number(id));
  try {
    assert.deepEqual(await inventoryScope(1), { inventory_id: 10 });
    assert.deepEqual(await inventoryScope(2), { inventory_id: 10 });
    assert.deepEqual(await inventoryScope(3), { inventory_id: 20 });
    await assert.rejects(() => inventoryScope(4), /no inventory/);
    const inventoryWorkspace = { role: 'mess', inventory: { id: 10 } };
    const context = await messInventoryContext({ user: { role: 'admin', hostel_id: 3 }, staffWorkspace: inventoryWorkspace });
    assert.equal(context.inventory_id, 10);
    assert.deepEqual(context.hostel_ids, [1, 2]);
    const routes = {};
    const router = Object.fromEntries(['get','post','put','patch','delete'].map(method => [method, (path,...handlers) => { routes[`${method} ${path}`] = handlers.at(-1); }]));
    installAdminWorkspace(router, 'mess');
    let actor;
    router.post('/consumption/single-page', async (req,res) => { actor = req.user; res.json({ success: true }); });
    router.get('/stock', async (req,res) => res.json({ success: true, data: [{ id: req.user.hostel_id }] }));
    const request = (extra = {}) => ({ user: { role: 'admin', hostel_id: null }, query: {}, body: {}, params: {}, get: key => key === 'X-Inventory-Id' ? '10' : undefined, ...extra });
    const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
    const required = response(); await routes['post /consumption/single-page'](request(), required);
    assert.equal(required.statusCode, 409); assert.equal(required.body.code, 'HOSTEL_REQUIRED');
    assert.deepEqual(required.body.hostels.map(row => row.id), [1,2]);
    await routes['post /consumption/single-page'](request({ body: { hostel_id: 2 } }), response());
    assert.equal(actor.hostel_id, 2);
    const forbidden = response(); await routes['post /consumption/single-page'](request({ body: { hostel_id: 3 } }), forbidden);
    assert.equal(forbidden.statusCode, 400); assert.equal(actor.hostel_id, 2);
    const all = response(); await routes['get /stock'](request({ get: () => undefined }), all);
    assert.deepEqual(all.body.data.map(row => row.id), [1,3], 'shared inventory appears once in all-inventory totals');
    await routes['post /consumption/single-page'](request({ user: { role: 'mess', hostel_id: 3 }, body: { hostel_id: 1 } }), response());
    assert.equal(actor.hostel_id, 3, 'staff cannot override assigned hostel or inventory');
  } finally { InventoryBillingPolicy.findOne = savedPolicy; [Hostel.findAll, Hostel.findByPk, Inventory.findByPk, InventoryHostel.findAll, InventoryHostel.findByPk] = saved; }
});

test('Mess routes require the selected inventory and reject an inventory that conflicts with the workspace', () => {
  const run = (workspace, staffWorkspace, inventory_id) => {
    let nextCalled = false;
    const req = { user: { role: 'admin' }, staffWorkspace, query: { inventory_id }, get: key => key === 'X-Workspace' ? workspace : undefined };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json() {} };
    requireMessWorkspaceInventory(req, res, () => { nextCalled = true; });
    return [res.statusCode, nextCalled];
  };
  const staffWorkspace = { inventory: { id: 10 } };
  assert.deepEqual(run('mess'), [409, false]);
  assert.deepEqual(run('mess', staffWorkspace, '20'), [403, false]);
  assert.deepEqual(run('mess', staffWorkspace, '10'), [200, true]);
  assert.deepEqual(run('admin'), [200, true]);
});

test('shared consumption records cost once and keeps the legacy restock hostel populated', async t => {
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const policy = { mode: 'shared', hostel_ids: [1, 2], effective_from: '1900-01-01' };
  const stock = { current_stock: 25, minimum_stock: 0, async save() {} };
  const batch = { id: 1, quantity_remaining: 25, unit_price: 8, async save() {} };
  const claims = [];
  t.mock.method(Inventory, 'findByPk', async id => ({ id }));
  t.mock.method(InventoryBillingPolicy, 'findOne', async () => policy);
  t.mock.method(MessBillingSnapshot, 'findOne', async () => null);
  t.mock.method(MessBill, 'findOne', async () => null);
  t.mock.method(DailyConsumption, 'findOne', async () => null);
  t.mock.method(MonthlyConsumption, 'findOne', async () => null);
  t.mock.method(InventoryTransaction, 'findAll', async () => []);
  t.mock.method(InventoryMealEntry, 'create', async row => claims.push(row));
  t.mock.method(InventoryBatch, 'findAll', async () => [batch]);
  t.mock.method(DailyConsumption, 'create', async row => ({ ...row, id: 1 }));
  t.mock.method(RestockPlan, 'findOrCreate', async ({ where, defaults }) => {
    assert.equal(where.inventory_id, 10);
    assert.equal(defaults.hostel_id, 1);
    return [defaults, true];
  });
  t.mock.method(ConsumptionLog, 'create', async () => {});
  t.mock.method(ItemStock, 'findOne', async () => stock);

  const { createdDailyConsumptions } = await _recordBulkConsumptionLogic([
    { item_id: 7, quantity_consumed: 2, unit: 1, consumption_date: '2026-01-01', meal_type: 'lunch' },
  ], null, 99, transaction, 10);

  assert.equal(claims.length, 1);
  assert.equal(stock.current_stock, 23);
  assert.equal(createdDailyConsumptions[0].inventory_id, 10);
  assert.equal(createdDailyConsumptions[0].hostel_id, null);
  assert.equal(createdDailyConsumptions[0].total_cost, 16);
});
