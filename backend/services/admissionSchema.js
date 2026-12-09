import { DataTypes } from 'sequelize';
import { findExistingTable } from './userTable.js';

export async function ensureAdmissionSchema(database) {
  const query = database.getQueryInterface();
  const table = findExistingTable(await query.showAllTables(), 'tbl_users');
  if (!table) return;
  const columns = await query.describeTable(table);
  if (!columns.email.allowNull) {
    await query.changeColumn(table, 'email', { type: DataTypes.STRING(255), allowNull: true });
  }
  if (!columns.must_change_password) {
    await query.addColumn(table, 'must_change_password', {
      type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false
    });
  }
  if (!columns.verified_email) await query.addColumn(table, 'verified_email', {
    type: DataTypes.STRING(255), allowNull: true
  });
}
