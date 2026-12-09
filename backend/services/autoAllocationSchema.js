import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { findExistingTable } from './userTable.js';

export async function ensureAutoAllocationSchema(database = sequelize) {
  const query = database.getQueryInterface();
  const tables = await query.showAllTables();

  const userTable = findExistingTable(tables, 'tbl_users');
  if (userTable) {
    const columns = await query.describeTable(userTable);
    if (!columns.department_name) {
      await query.addColumn(userTable, 'department_name', {
        type: DataTypes.STRING(100),
        allowNull: true
      });
    }
  }

  const hostelTable = findExistingTable(tables, 'tbl_Hostel');
  if (hostelTable) {
    const columns = await query.describeTable(hostelTable);
    if (!columns.auto_allocate_on_enroll) {
      await query.addColumn(hostelTable, 'auto_allocate_on_enroll', {
        type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false
      });
    }
    if (!columns.auto_allocate_on_transfer) {
      await query.addColumn(hostelTable, 'auto_allocate_on_transfer', {
        type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false
      });
    }
    if (!columns.room_allocation_strategy) {
      await query.addColumn(hostelTable, 'room_allocation_strategy', {
        type: DataTypes.ENUM('fill_first', 'spread_even', 'sequential'),
        allowNull: false,
        defaultValue: 'fill_first'
      });
    }
    if (!columns.room_department_rule) {
      await query.addColumn(hostelTable, 'room_department_rule', {
        type: DataTypes.ENUM('any', 'same_department', 'different_departments'),
        allowNull: false,
        defaultValue: 'any'
      });
    }
    if (!columns.room_batch_rule) {
      await query.addColumn(hostelTable, 'room_batch_rule', {
        type: DataTypes.ENUM('any', 'same_batch', 'different_batches'),
        allowNull: false,
        defaultValue: 'same_batch'
      });
    }
    if (!columns.room_rule_enforcement) {
      await query.addColumn(hostelTable, 'room_rule_enforcement', {
        type: DataTypes.ENUM('prefer', 'strict'),
        allowNull: false,
        defaultValue: 'prefer'
      });
    }
  }

  const sessionTable = findExistingTable(tables, 'tbl_Session');
  if (sessionTable) {
    const columns = await query.describeTable(sessionTable);
    if (!columns.default_room_type_id) {
      await query.addColumn(sessionTable, 'default_room_type_id', {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: { model: 'tbl_RoomType', key: 'id' }
      });
    }
  }

  const enrollmentTable = findExistingTable(tables, 'tbl_Enrollment');
  if (enrollmentTable) {
    const columns = await query.describeTable(enrollmentTable);
    if (!columns.department) {
      await query.addColumn(enrollmentTable, 'department', {
        type: DataTypes.STRING(100),
        allowNull: true
      });
    }
  }

  const roomTable = findExistingTable(tables, 'tbl_HostelRoom');
  if (roomTable) {
    const columns = await query.describeTable(roomTable);
    const roomColumns = {
      room_category: { type: DataTypes.ENUM('student', 'staff'), allowNull: false, defaultValue: 'student' },
      availability: { type: DataTypes.ENUM('available', 'unavailable'), allowNull: false, defaultValue: 'available' },
      unavailable_reason: { type: DataTypes.STRING(255), allowNull: true },
      unavailable_since: { type: DataTypes.DATE, allowNull: true },
      unavailable_by: { type: DataTypes.INTEGER, allowNull: true },
      expected_available_on: { type: DataTypes.DATEONLY, allowNull: true },
    };
    for (const [name, definition] of Object.entries(roomColumns)) {
      if (!columns[name]) await query.addColumn(roomTable, name, definition);
    }
  }

  const allotmentTable = findExistingTable(tables, 'tbl_RoomAllotment');
  if (allotmentTable) {
    const columns = await query.describeTable(allotmentTable);
    if (!columns.allocation_source) {
      await query.addColumn(allotmentTable, 'allocation_source', {
        type: DataTypes.STRING(32),
        allowNull: false,
        defaultValue: 'manual'
      });
    }
    if (!columns.allotted_by) {
      await query.addColumn(allotmentTable, 'allotted_by', {
        type: DataTypes.INTEGER,
        allowNull: true
      });
    }
  }
}
