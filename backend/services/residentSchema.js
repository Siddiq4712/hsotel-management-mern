import { DataTypes, Op, QueryTypes } from 'sequelize';
import { normalizeRole } from '../../shared/roles.js';
import { findExistingTable } from './userTable.js';

export const WORKSPACE_RESIDENT_TYPES = ['warden', 'mess', 'admin'];
export const RESIDENT_TYPES = ['student', 'staff', ...WORKSPACE_RESIDENT_TYPES];

export async function ensureUserResidentTypes(database, tables) {
  const query = database.getQueryInterface();
  const existingTables = tables ?? await query.showAllTables();
  const userTable = findExistingTable(existingTables, 'tbl_users');
  if (!userTable) return;

  const columns = await query.describeTable(userTable);
  const definition = { type: DataTypes.ENUM(...RESIDENT_TYPES), allowNull: false, defaultValue: 'student' };
  if (!columns.resident_type) {
    await query.addColumn(userTable, 'resident_type', definition);
  } else if (RESIDENT_TYPES.some(type => !columns.resident_type.type.includes(`'${type}'`))) {
    await query.changeColumn(userTable, 'resident_type', definition);
  }

  const roleTable = findExistingTable(existingTables, 'roles');
  if (!roleTable) return;
  const roles = await database.query(`SELECT roleId, roleName FROM ${query.queryGenerator.quoteTable(roleTable)}`, {
    type: QueryTypes.SELECT
  });
  await database.transaction(async transaction => {
    for (const residentType of WORKSPACE_RESIDENT_TYPES) {
      const roleIds = roles.filter(role => normalizeRole(role.roleName) === residentType).map(role => role.roleId);
      if (roleIds.length) {
        await query.bulkUpdate(userTable, { resident_type: residentType }, {
          role: { [Op.in]: roleIds }, resident_type: { [Op.ne]: residentType }
        }, { transaction });
      }
    }
  });
}

export async function ensureResidentSchema(database) {
  const query = database.getQueryInterface();
  const tables = await query.showAllTables();
  const hostelTable = findExistingTable(tables, 'tbl_Hostel');
  if (hostelTable) {
    const columns = await query.describeTable(hostelTable);
    if (!columns.parent_approval_required) await query.addColumn(hostelTable, 'parent_approval_required', {
      type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false
    });
  }
  await ensureUserResidentTypes(database, tables);
  const enrollmentTable = findExistingTable(tables, 'tbl_Enrollment');
  if (enrollmentTable) {
    const columns = await query.describeTable(enrollmentTable);
    if (!columns.session_id.allowNull) await query.changeColumn(enrollmentTable, 'session_id', {
      type: DataTypes.INTEGER, allowNull: true
    });
  }
}
