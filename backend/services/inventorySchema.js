import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { Hostel, ItemStock, InventoryBatch, InventoryTransaction, RestockPlan, DailyConsumption, MessDailyExpense, ConsumptionLog, Menu, MenuSchedule, Recipe, CreditToken, AdditionalIncome, SpecialConsumption } from '../models/index.js';
import { Inventory, InventoryHostel } from '../models/inventory.js';
import { InventoryBillingPolicy, InventoryMealEntry, MonthlyConsumption } from '../models/inventoryBilling.js';

export async function ensureOpeningBalanceType() {
  const query = sequelize.getQueryInterface();
  const table = InventoryTransaction.getTableName();
  const { transaction_type: definition } = await query.describeTable(table);
  const type = definition.type.toLowerCase();
  if (type.includes("'opening_balance'")) return;
  if (type !== "enum('purchase','consumption')") {
    throw new Error('Unexpected inventory transaction types. Review the schema before adding opening balances.');
  }
  await query.changeColumn(table, 'transaction_type', {
    type: DataTypes.ENUM('purchase', 'consumption', 'opening_balance'), allowNull: false
  });
}

export async function ensureWeightedIssuePrecision() {
  const query = sequelize.getQueryInterface();
  for (const [model, fields] of [[InventoryBatch, ['quantity_remaining', 'unit_price']], [ConsumptionLog, ['quantity_consumed']]]) {
    const columns = await query.describeTable(model.getTableName());
    for (const field of fields) {
      const definition = columns[field];
      const size = /^decimal\((\d+),(\d+)\)$/i.exec(definition.type);
      if (!size) throw new Error(`Unexpected decimal column ${model.name}.${field}`);
      const scale = Math.max(8, Number(size[2]));
      const precision = scale + Math.max(10, Number(size[1]) - Number(size[2]));
      if (Number(size[1]) === precision && Number(size[2]) === scale) continue;
      await query.changeColumn(model.getTableName(), field, {
        type: DataTypes.DECIMAL(precision, scale), allowNull: false,
        ...(field === 'quantity_remaining' ? { defaultValue: 0 } : {})
      });
    }
  }
}

export async function ensureDailyTotalEntryType() {
  const query = sequelize.getQueryInterface();
  for (const model of [DailyConsumption, ConsumptionLog]) {
    const table = model.getTableName();
    const { meal_type: definition } = await query.describeTable(table);
    if (!definition.type.toLowerCase().includes("'daily_total'")) {
      await query.changeColumn(table, 'meal_type', {
        type: model.rawAttributes.meal_type.type,
        allowNull: false,
      });
    }
  }
}

export async function ensureInventorySchema() {
  await Inventory.sync();
  await InventoryHostel.sync();
  await InventoryBillingPolicy.sync();
  await InventoryMealEntry.sync();
  await MonthlyConsumption.sync();
  const query = sequelize.getQueryInterface();
  for (const model of [DailyConsumption, MessDailyExpense, Menu, MenuSchedule, Recipe, CreditToken, AdditionalIncome, SpecialConsumption]) {
    await model.sync();
    const columns = await query.describeTable(model.getTableName());
    if (!columns.hostel_id.allowNull) await query.changeColumn(model.getTableName(), 'hostel_id', { type: DataTypes.INTEGER, allowNull: true });
    if (!columns.inventory_id) await query.addColumn(model.getTableName(), 'inventory_id', { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_Inventory', key: 'id' } });
  }
  for (const model of [ItemStock, InventoryBatch, InventoryTransaction, RestockPlan, DailyConsumption]) {
    await model.sync();
    const columns = await query.describeTable(model.getTableName());
    if (!columns.inventory_id) await query.addColumn(model.getTableName(), 'inventory_id', {
      type: DataTypes.INTEGER, allowNull: true,
      references: { model: 'tbl_Inventory', key: 'id' },
    });
    const indexes = await query.showIndex(model.getTableName());
    if (!indexes.some(index => index.name === 'inventory_item_lookup')) {
      await query.addIndex(model.getTableName(), ['inventory_id', 'item_id'], { name: 'inventory_item_lookup' });
    }
  }
  await ensureOpeningBalanceType();
  await ensureWeightedIssuePrecision();
  await ensureDailyTotalEntryType();
  // Idempotent upgrade: preserve each hostel's existing stock as a separate
  // inventory. Administrators explicitly choose which pools to combine later.
  await sequelize.transaction(async transaction => {
    const hostels = await Hostel.findAll({ order: [['id', 'ASC']], transaction });
    for (const hostel of hostels) {
      let assignment = await InventoryHostel.findByPk(hostel.id, { transaction });
      if (!assignment) {
        const inventory = await Inventory.create({ name: `${hostel.name} Inventory` }, { transaction });
        assignment = await InventoryHostel.create({ hostel_id: hostel.id, inventory_id: inventory.id }, { transaction });
      }
      for (const model of [ItemStock, InventoryBatch, InventoryTransaction, RestockPlan, DailyConsumption, MessDailyExpense, Menu, MenuSchedule, Recipe, CreditToken, AdditionalIncome]) {
        await model.update({ inventory_id: assignment.inventory_id }, {
          where: { hostel_id: hostel.id, inventory_id: null }, transaction,
        });
      }
    }
    const inventories = await Inventory.findAll({ transaction });
    for (const inventory of inventories) {
      if (!await InventoryBillingPolicy.count({ where: { inventory_id: inventory.id }, transaction })) {
        const members = await InventoryHostel.findAll({ where: { inventory_id: inventory.id }, transaction });
        await InventoryBillingPolicy.create({ inventory_id: inventory.id, effective_from: '1900-01-01', mode: 'hostel', hostel_ids: members.map(row => row.hostel_id) }, { transaction });
      }
    }
    await sequelize.query(`UPDATE tbl_SpecialConsumption AS special
      JOIN (
        SELECT item.special_consumption_id, MIN(daily.inventory_id) AS inventory_id
        FROM tbl_SpecialConsumptionItem AS item
        JOIN tbl_DailyConsumption AS daily ON daily.id = item.daily_consumption_id
        GROUP BY item.special_consumption_id
        HAVING COUNT(*) = COUNT(daily.inventory_id) AND COUNT(DISTINCT daily.inventory_id) = 1
      ) AS linked ON linked.special_consumption_id = special.id
      SET special.inventory_id = linked.inventory_id
      WHERE special.inventory_id IS NULL`, { transaction });
  });
}
