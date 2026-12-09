import assert from 'node:assert/strict';
import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import {
  initAssociations, ConsumptionLog, DailyConsumption, Hostel, Inventory, InventoryHostel, InventoryBatch, Item, ItemCategory,
  ItemStock, MessBillingSnapshot, Role, SpecialConsumption, SpecialConsumptionItem, UOM, User,
} from '../models/index.js';
import { InventoryBillingPolicy, MonthlyConsumption } from '../models/inventoryBilling.js';
import { inventoryReport } from '../controllers/inventoryReportController.js';
import { monthlyConsumptionStatus, postMonthlyConsumption, previewMonthlyConsumption } from '../controllers/monthlyConsumptionController.js';
import { recordSinglePageDailyConsumption } from '../controllers/messController.js';
import { getMessCalculation } from '../services/messCalculation.js';
import { ensureDailyTotalEntryType, ensureInventorySchema } from '../services/inventorySchema.js';

const port = Number(process.env.MONTHLY_CONSUMPTION_TEST_PORT);
const pipe = process.env.MONTHLY_CONSUMPTION_TEST_PIPE;
assert.equal(process.env.DB_HOST, '127.0.0.1', 'Use a disposable local MySQL instance.');
assert.equal(process.env.DB_NAME, 'codex_monthly_consumption_verify', 'Use the dedicated test database.');
if (pipe) {
  assert(/^codex_monthly_\d+$/.test(pipe), 'Set the disposable named pipe.');
  sequelize.connectionManager.config.dialectOptions = { socketPath: '\\\\.\\pipe\\' + pipe };
} else {
  assert(Number.isInteger(port) && port > 1024 && port < 65536 && port !== 3306, 'Set the disposable MySQL port.');
  sequelize.config.port = sequelize.options.port = sequelize.connectionManager.config.port = port;
}
initAssociations();

const month = '2025-04';
const end = `${month}-30`;
const request = (hostel, user, data = {}) => ({
  user: { role: 'mess', userId: user.userId, hostel_id: hostel.id },
  body: { month, ...data }, query: { month, entry: 'monthly' },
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

try {
  await sequelize.sync();
  const schema = sequelize.getQueryInterface();
  for (const model of [DailyConsumption, ConsumptionLog]) {
    await schema.changeColumn(model.getTableName(), 'meal_type', {
      type: DataTypes.ENUM('breakfast', 'lunch', 'dinner', 'snacks'), allowNull: false,
    });
  }
  await ensureDailyTotalEntryType();
  await ensureDailyTotalEntryType();
  const first = await Hostel.create({ name: 'North', capacity: 100 });
  const second = await Hostel.create({ name: 'South', capacity: 100 });
  const inventory = await Inventory.create({ name: 'Shared kitchen' });
  const inventory_id = inventory.id;
  await InventoryHostel.bulkCreate([first, second].map(hostel => ({ hostel_id: hostel.id, inventory_id })));
  await InventoryBillingPolicy.create({ inventory_id, effective_from: '2025-01-01', mode: 'shared', hostel_ids: [first.id, second.id] });
  const role = await Role.create({ roleName: 'mess' });
  const user = await User.create({ userName: 'Mess test user', userMail: 'monthly@example.invalid', password: 'test-password', roleId: role.roleId, hostel_id: first.id });
  const unit = await UOM.create({ name: 'Kilogram', abbreviation: 'kg', type: 'weight' });
  const category = await ItemCategory.create({ name: 'Grocery' });
  const item = await Item.create({ name: 'Rice', category_id: category.id, unit_id: unit.id });
  const stockKey = { inventory_id, hostel_id: first.id, item_id: item.id };
  const stock = await ItemStock.create({ ...stockKey, current_stock: 110, minimum_stock: 5 });
  await InventoryBatch.bulkCreate([
    { ...stockKey, quantity_purchased: 40, quantity_remaining: 40, unit_price: 40, purchase_date: '2025-04-05' },
    { ...stockKey, quantity_purchased: 60, quantity_remaining: 60, unit_price: 50, purchase_date: '2025-04-12' },
    { ...stockKey, quantity_purchased: 10, quantity_remaining: 10, unit_price: 500, purchase_date: '2025-05-02' },
  ]);
  const payload = { items: [{ item_id: item.id, quantity: 25 }] };

  const quote = await call(previewMonthlyConsumption, request(first, user, payload));
  assert.equal(quote.statusCode, 200, quote.body.message);
  assert.equal(quote.body.data.total_cost, 1150);
  assert.equal(Number((await stock.reload()).current_stock), 110);
  assert.equal((await call(postMonthlyConsumption, request(first, user, { ...payload, expected_total_cost: 1149 }))).statusCode, 409);

  const posting = { ...payload, expected_total_cost: 1150 };
  const concurrent = await Promise.all([first, second].map(hostel => call(postMonthlyConsumption, request(hostel, user, posting))));
  assert.deepEqual(concurrent.map(result => result.statusCode).sort(), [201, 409]);
  assert.equal(await MonthlyConsumption.count(), 1);
  assert.equal(Number((await stock.reload()).current_stock), 85);
  assert.deepEqual((await InventoryBatch.findAll({ order: [['id', 'ASC']] })).map(row => Number(row.quantity_remaining)), [30, 45, 10]);
  assert.equal((await call(monthlyConsumptionStatus, request(second, user))).body.data.method, 'monthly');
  assert.equal((await call(recordSinglePageDailyConsumption, request(first, user, {
    consumption_date: end, items: [{ item_id: item.id, quantity_consumed: 1, unit: unit.id, meal_type: 'lunch' }],
  }))).statusCode, 409);
  assert.equal(await DailyConsumption.count(), 0);
  assert.equal((await getMessCalculation(first.id, 4, 2025)).expenses.find(row => row.name === 'Rice & Grocery').amount, 1150);
  assert.equal((await getMessCalculation(second.id, 4, 2025)).expenses.find(row => row.name === 'Rice & Grocery').amount, 1150);
  const report = await call(inventoryReport, {
    user: { role: 'mess', hostel_id: second.id }, params: { id: inventory_id },
    query: { kind: 'consumption', month: 4, year: 2025, format: 'preview' },
  });
  assert.equal(report.statusCode, 200, report.body.message);
  assert.deepEqual(report.body.data.rows, [{ Date: month, Hostel: 'Shared kitchen', Meal: 'Monthly Total', Item: 'Rice', Quantity: 25, Unit: 'kg', Cost: 1150 }]);

  await DailyConsumption.create({
    ...stockKey, hostel_id: null, consumption_date: '2025-05-04', quantity_consumed: 1, unit: unit.id,
    meal_type: 'lunch', recorded_by: user.userId, total_cost: 46,
  });
  const overlapping = await call(previewMonthlyConsumption, request(second, user, { ...payload, month: '2025-05' }));
  assert.equal(overlapping.statusCode, 409);
  assert.match(overlapping.body.message, /already has daily consumption/);
  await MessBillingSnapshot.create({ hostel_id: first.id, month: 6, year: 2025, payload: {} });
  const finalized = await call(previewMonthlyConsumption, request(second, user, { ...payload, month: '2025-06' }));
  assert.equal(finalized.statusCode, 409);
  assert.match(finalized.body.message, /finalized/);
  const daily = {
    entry_type: 'daily_total', consumption_date: '2025-07-01',
    items: [{ item_id: item.id, quantity_consumed: 2, unit: unit.id }],
  };
  const dailyTotal = await call(recordSinglePageDailyConsumption, request(second, user, daily));
  assert.equal(dailyTotal.statusCode, 201, dailyTotal.body.message);
  assert.equal(dailyTotal.body.data.consumptions[0].meal_type, 'daily_total');
  assert.equal((await call(recordSinglePageDailyConsumption, request(first, user, daily))).statusCode, 409);
  assert.equal((await call(recordSinglePageDailyConsumption, request(first, user, {
    ...daily, entry_type: undefined, items: daily.items.map(row => ({ ...row, meal_type: 'lunch' })),
  }))).statusCode, 409);

  await InventoryBillingPolicy.create({ inventory_id, effective_from: '2025-08-01', mode: 'hostel', hostel_ids: [first.id, second.id] });
  const hostelTotal = { ...payload, month: '2025-08' };
  for (const hostel of [first, second]) {
    const preview = await call(previewMonthlyConsumption, request(hostel, user, hostelTotal));
    assert.equal(preview.statusCode, 200, preview.body.message);
    const posted = await call(postMonthlyConsumption, request(hostel, user, { ...hostelTotal, expected_total_cost: preview.body.data.total_cost }));
    assert.equal(posted.statusCode, 201, posted.body.message);
    const calc = await getMessCalculation(hostel.id, 8, 2025);
    assert.equal(calc.expenses.find(row => row.name === 'Rice & Grocery').amount, preview.body.data.total_cost);
  }
  assert.equal(await MonthlyConsumption.count({ where: { inventory_id, period_start: '2025-08-01' } }), 2);
  const consumed = dailyTotal.body.data.consumptions[0];
  const event = await SpecialConsumption.create({ hostel_id: first.id, name: 'Legacy entry', consumption_date: daily.consumption_date, recorded_by: user.userId });
  await SpecialConsumptionItem.create({ special_consumption_id: event.id, daily_consumption_id: consumed.id, item_id: item.id,
    unit_id: unit.id, quantity_consumed: consumed.quantity_consumed, cost: consumed.total_cost });
  await ensureInventorySchema();
  await ensureInventorySchema();
  assert.equal((await event.reload()).inventory_id, inventory_id);
  console.log('Consumption passed schema upgrade, weighted cost, concurrent posting, stock, daily overlap, shared and hostel billing, reporting, and finalized-period checks.');
} finally {
  await sequelize.close();
}
