import { DataTypes } from 'sequelize';
import { findExistingTable } from './userTable.js';

export async function ensureWorkflowSchema(database) {
  const query = database.getQueryInterface();
  const tables = await query.showAllTables();
  const leaveTable = findExistingTable(tables, 'tbl_Leaves');
  if (leaveTable) {
    const columns = await query.describeTable(leaveTable);
    if (!columns.hostel_id) {
      await query.addColumn(leaveTable, 'hostel_id', { type: DataTypes.INTEGER, allowNull: true });
    }
    if (!columns.document) {
      await query.addColumn(leaveTable, 'document', { type: DataTypes.JSON, allowNull: true });
    }
    if (!columns.linked_outpass_id) {
      await query.addColumn(leaveTable, 'linked_outpass_id', { type: DataTypes.INTEGER, allowNull: true });
    }
    const statusType = String(columns.status?.type || '');
    if (!statusType.includes('pending_parent') || !statusType.includes('pending_tutor') || !statusType.includes('pending_warden') || !statusType.includes('cancelled')) {
      await query.changeColumn(leaveTable, 'status', {
        type: DataTypes.ENUM('pending', 'pending_parent', 'pending_tutor', 'pending_warden', 'approved', 'rejected', 'cancelled'),
        allowNull: false,
        defaultValue: 'pending',
      });
    }
  }
  const reductionTable = findExistingTable(tables, 'tbl_DayReductionRequests');
  if (reductionTable) {
    const columns = await query.describeTable(reductionTable);
    const statusType = String(columns.status?.type || '');
    if (!statusType.includes('rejected_by_tutor') || !statusType.includes('rejected_by_parent')) {
      await query.changeColumn(reductionTable, 'status', {
        type: DataTypes.ENUM('pending_admin', 'approved_by_admin', 'rejected_by_admin', 'approved_by_warden', 'rejected_by_warden', 'rejected_by_parent', 'rejected_by_tutor', 'needs_correction', 'cancelled'),
        allowNull: false,
        defaultValue: 'pending_admin',
      });
    }
  }
  const outpassTable = findExistingTable(tables, 'tbl_Outpass');
  if (outpassTable) {
    const columns = await query.describeTable(outpassTable);
    const clearanceColumns = {
      late_return_cleared_at: DataTypes.DATE,
      late_return_cleared_by: DataTypes.INTEGER,
      late_return_clearance_reason: DataTypes.TEXT,
    };
    for (const [name, type] of Object.entries(clearanceColumns)) {
      if (!columns[name]) await query.addColumn(outpassTable, name, { type, allowNull: true });
    }
  }
}
