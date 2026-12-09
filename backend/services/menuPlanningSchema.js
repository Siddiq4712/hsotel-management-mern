import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { InventoryMenuPlanningSettings, MenuPlanningSettings, WeeklyMenuPlan, PlannedDailyMeal, MenuPlanningChange } from '../models/menuPlanning.js';
import { InventoryHostel } from '../models/inventory.js';

export async function ensureMenuPlanningSchema() {
  const query = sequelize.getQueryInterface();
  for (const model of [MenuPlanningSettings, WeeklyMenuPlan, PlannedDailyMeal, MenuPlanningChange]) {
    await model.sync();
    const columns = await query.describeTable(model.getTableName());
    if (!columns.inventory_id) {
      await query.addColumn(model.getTableName(), 'inventory_id', {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: { model: 'tbl_Inventory', key: 'id' },
      });
    }
  }
  const indexes = await query.showIndex(WeeklyMenuPlan.getTableName());
  const old = indexes.find(index => index.name === 'weekly_menu_plans_hostel_id_kind_effective_from' && index.unique);
  if (old) {
    await query.removeIndex(WeeklyMenuPlan.getTableName(), old.name);
  }
  await InventoryMenuPlanningSettings.sync();
  const dailyTable = PlannedDailyMeal.getTableName();
  const dailyIndexes = await query.showIndex(dailyTable);
  const legacyDaily = dailyIndexes.find(index => index.unique
    && index.fields.map(field => field.attribute).join(',') === 'hostel_id,date,slot_key');
  if (legacyDaily) await query.removeIndex(dailyTable, legacyDaily.name);
  if (!dailyIndexes.some(index => index.name === 'planned_meals_inventory_dates')) {
    await query.addIndex(dailyTable, ['inventory_id', 'date', 'slot_key'], { name: 'planned_meals_inventory_dates' });
  }
  const assignments = await InventoryHostel.findAll({ raw: true });
  for (const row of assignments) {
    for (const model of [MenuPlanningSettings, WeeklyMenuPlan, PlannedDailyMeal, MenuPlanningChange]) {
      await model.update({ inventory_id: row.inventory_id }, { where: { hostel_id: row.hostel_id, inventory_id: null } });
    }
  }
}
