import test from 'node:test';
import assert from 'node:assert/strict';
import sequelize from '../config/database.js';
import { Inventory, InventoryHostel } from '../models/inventory.js';
import { Hostel, Item, ItemCategory, UOM, ItemStock, InventoryBatch } from '../models/index.js';
import { editItemStockDetails } from '../controllers/messController.js';

const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

function makeBatch(data) {
  return {
    ...data,
    async save() { return this; },
    async update(patch) { Object.assign(this, patch); return this; },
  };
}

test('editItemStockDetails validates inputs and updates item, stock, and batch unit rates consistently', async t => {
  t.mock.method(InventoryHostel, 'findAll', async () => [{ hostel_id: 1 }]);
  t.mock.method(Hostel, 'findAll', async () => [{ id: 1, name: 'Main Hostel' }]);
  const originals = {
    transaction: sequelize.transaction,
    query: sequelize.query,
    hostelAssignment: InventoryHostel.findByPk,
    inventoryFind: Inventory.findByPk,
    itemFind: Item.findByPk,
    categoryFind: ItemCategory.findByPk,
    uomFind: UOM.findByPk,
    stockFind: ItemStock.findOne,
    batchFindAll: InventoryBatch.findAll,
    batchCreate: InventoryBatch.create,
  };

  let committed = false;
  let rolledBack = false;
  const fakeTx = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { committed = true; this.finished = true; },
    async rollback() { rolledBack = true; this.finished = true; },
  };

  let itemRecord;
  let stockRecord;
  let batches;

  sequelize.transaction = async () => {
    committed = false;
    rolledBack = false;
    fakeTx.finished = false;
    return fakeTx;
  };
  sequelize.query = async () => [[]];
  InventoryHostel.findByPk = async () => ({ hostel_id: 1, inventory_id: 10 });
  Inventory.findByPk = async () => ({ id: 10, name: 'Main Pool' });
  ItemCategory.findByPk = async (id) => (Number(id) === 2 || Number(id) === 4 ? { id: Number(id) } : null);
  UOM.findByPk = async (id) => (Number(id) === 3 || Number(id) === 5 ? { id: Number(id) } : null);
  Item.findByPk = async () => itemRecord;
  ItemStock.findOne = async () => stockRecord;
  InventoryBatch.findAll = async () => batches.filter((b) => b.status === 'active' && Number(b.quantity_remaining) > 0);
  InventoryBatch.create = async (payload) => {
    const created = makeBatch({ id: batches.length + 1, ...payload });
    batches.push(created);
    return created;
  };

  try {
    // 1. Validation checks
    const badId = response();
    await editItemStockDetails({ params: { item_id: 'abc' }, user: { hostel_id: 1 }, body: { current_stock: 5 } }, badId);
    assert.equal(badId.statusCode, 400);

    const negativeStock = response();
    await editItemStockDetails({ params: { item_id: '7' }, user: { hostel_id: 1 }, body: { current_stock: -1 } }, negativeStock);
    assert.equal(negativeStock.statusCode, 400);

    const negativeRate = response();
    await editItemStockDetails({ params: { item_id: '7' }, user: { hostel_id: 1 }, body: { unit_rate: -5 } }, negativeRate);
    assert.equal(negativeRate.statusCode, 400);

    // 2. Reduce stock without changing rate -> preserves batch prices
    itemRecord = {
      id: 7, name: 'Rice', category_id: 2, unit_id: 3, unit_price: 0,
      async update(patch) { Object.assign(this, patch); return this; },
    };
    stockRecord = {
      id: 11, item_id: 7, inventory_id: 10, hostel_id: 1, current_stock: 20, minimum_stock: 5,
      async update(patch) { Object.assign(this, patch); return this; },
    };
    batches = [
      makeBatch({ id: 1, item_id: 7, inventory_id: 10, quantity_remaining: 10, unit_price: 40, status: 'active' }),
      makeBatch({ id: 2, item_id: 7, inventory_id: 10, quantity_remaining: 10, unit_price: 60, status: 'active' }),
    ];

    const reduceRes = response();
    await editItemStockDetails({
      params: { item_id: '7' },
      user: { hostel_id: 1 },
      body: { current_stock: 10, minimum_stock: 4, unit_rate: 50, rate_edited: false },
    }, reduceRes);
    assert.equal(reduceRes.statusCode, 200);
    assert.equal(committed, true);
    assert.equal(rolledBack, false);
    assert.equal(stockRecord.current_stock, 10);
    assert.equal(stockRecord.minimum_stock, 4);
    assert.equal(batches.reduce((sum, b) => sum + Number(b.quantity_remaining), 0), 10);
    assert.equal(batches[0].unit_price, 40);
    assert.equal(batches[1].unit_price, 60);

    // 3. Increase stock and update unit rate + item details
    const editRes = response();
    await editItemStockDetails({
      params: { item_id: '7' },
      user: { hostel_id: 1 },
      body: {
        name: 'Basmati Rice',
        category_id: 4,
        unit_id: 5,
        current_stock: 15,
        minimum_stock: 6,
        unit_rate: 72.5,
        rate_edited: true,
      },
    }, editRes);
    assert.equal(editRes.statusCode, 200);
    assert.equal(itemRecord.name, 'Basmati Rice');
    assert.equal(itemRecord.category_id, 4);
    assert.equal(itemRecord.unit_id, 5);
    assert.equal(stockRecord.current_stock, 15);
    assert.equal(stockRecord.minimum_stock, 6);
    assert.equal(batches.reduce((sum, b) => sum + Number(b.quantity_remaining), 0), 15);
    for (const batch of batches.filter((b) => Number(b.quantity_remaining) > 0)) {
      assert.equal(batch.unit_price, 72.5);
    }

    // 4. Zeroing stock depletes active batches
    const zeroRes = response();
    await editItemStockDetails({
      params: { item_id: '7' },
      user: { hostel_id: 1 },
      body: { current_stock: 0, minimum_stock: 2 },
    }, zeroRes);
    assert.equal(zeroRes.statusCode, 200);
    assert.equal(stockRecord.current_stock, 0);
    assert.equal(batches.every((b) => b.quantity_remaining === 0 && b.status === 'depleted'), true);
  } finally {
    sequelize.transaction = originals.transaction;
    sequelize.query = originals.query;
    InventoryHostel.findByPk = originals.hostelAssignment;
    Inventory.findByPk = originals.inventoryFind;
    Item.findByPk = originals.itemFind;
    ItemCategory.findByPk = originals.categoryFind;
    UOM.findByPk = originals.uomFind;
    ItemStock.findOne = originals.stockFind;
    InventoryBatch.findAll = originals.batchFindAll;
    InventoryBatch.create = originals.batchCreate;
  }
});
