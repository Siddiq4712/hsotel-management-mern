import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { findExistingTable } from './userTable.js';

export async function ensureBatchSchema(database = sequelize) {
  const query = database.getQueryInterface();
  const tables = await query.showAllTables();
  const userTable = findExistingTable(tables, 'tbl_users') ?? 'tbl_users';
  const enrollmentTable = findExistingTable(tables, 'tbl_enrollment') ?? 'tbl_enrollment';
  const columns = await query.describeTable('tbl_session');
  if (!columns.gender) await query.addColumn('tbl_session', 'gender', { type: DataTypes.STRING(16), allowNull: true });
  // Preserve the existing NEC rules. LAPC gets its own explicit batch mapping;
  // enrollment history and hostel assignments are never rewritten by migration.
  if (!columns.college) await query.addColumn('tbl_session', 'college', { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'nec' });
  const userColumns = await query.describeTable(userTable);
  if (!userColumns.gender) await query.addColumn(userTable, 'gender', { type: DataTypes.STRING(16), allowNull: true });
  if (!columns.erp_batch_year) await query.addColumn('tbl_session', 'erp_batch_year', { type: DataTypes.INTEGER, allowNull: true });
  if (!columns.hostel_id) await query.addColumn('tbl_session', 'hostel_id', {
    type: DataTypes.INTEGER, allowNull: true, references: { model: 'tbl_hostel', key: 'id' }
  });
  // Preserve configured batches while replacing their matching key with the full
  // admission year. Never infer individual students' ERP years from roll numbers.
  if (columns.roll_prefix) {
    await database.query('UPDATE tbl_session SET erp_batch_year = YEAR(start_date) WHERE erp_batch_year IS NULL AND roll_prefix IS NOT NULL AND hostel_id IS NOT NULL');
  }
  const indexes = await query.showIndex('tbl_session');
  if (!indexes.some(index => index.name === 'batch_college_erp_year_gender_unique')) await query.addIndex('tbl_session', ['college', 'erp_batch_year', 'gender'], { name: 'batch_college_erp_year_gender_unique', unique: true });
  if (indexes.some(index => index.name === 'batch_erp_year_gender_unique')) await query.removeIndex('tbl_session', 'batch_erp_year_gender_unique');
  if (indexes.some(index => index.name === 'batch_erp_year_unique')) await query.removeIndex('tbl_session', 'batch_erp_year_unique');
  const enrollmentColumns = await query.describeTable(enrollmentTable);
  if (!enrollmentColumns.erp_batch_year) await query.addColumn(enrollmentTable, 'erp_batch_year', { type: DataTypes.INTEGER, allowNull: true });
}
