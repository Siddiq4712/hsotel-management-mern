import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

export const InventoryBillingPolicy = sequelize.define('InventoryBillingPolicy', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_Inventory', key: 'id' } },
  effective_from: { type: DataTypes.DATEONLY, allowNull: false },
  mode: { type: DataTypes.ENUM('hostel', 'shared'), allowNull: false, defaultValue: 'shared' },
  hostel_ids: { type: DataTypes.JSON, allowNull: false },
  created_by: { type: DataTypes.INTEGER, allowNull: true },
}, { tableName: 'tbl_InventoryBillingPolicy', indexes: [{ unique: true, fields: ['inventory_id', 'effective_from'] }] });

export const InventoryMealEntry = sequelize.define('InventoryMealEntry', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_Inventory', key: 'id' } },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  meal_type: { type: DataTypes.STRING(20), allowNull: false },
  recorded_by: { type: DataTypes.INTEGER, allowNull: false },
}, { tableName: 'tbl_InventoryMealEntry', indexes: [{ unique: true, fields: ['inventory_id', 'date', 'meal_type'] }] });

export const MonthlyConsumption = sequelize.define('MonthlyConsumption', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  inventory_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_Inventory', key: 'id' } },
  hostel_id: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_Hostel', key: 'id' } },
  scope_key: { type: DataTypes.STRING(32), allowNull: false },
  period_start: { type: DataTypes.DATEONLY, allowNull: false },
  items: { type: DataTypes.JSON, allowNull: false },
  total_cost: { type: DataTypes.DECIMAL(16, 2), allowNull: false },
  recorded_by: { type: DataTypes.INTEGER, allowNull: false },
}, {
  tableName: 'tbl_MonthlyConsumption',
  indexes: [{ name: 'monthly_consumption_scope_period', unique: true, fields: ['inventory_id', 'period_start', 'scope_key'] }],
});
