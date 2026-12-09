import { DataTypes } from 'sequelize';

export async function ensureComplaintSchema(sequelize) {
  const query = sequelize.getQueryInterface();
  const tables = (await query.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
  if (!tables.some(table => table.toLowerCase() === 'tbl_complaint')) return;
  const columns = await query.describeTable('tbl_Complaint');
  if (!columns.photos) {
    await query.addColumn('tbl_Complaint', 'photos', { type: DataTypes.JSON, allowNull: true });
  }
}
