import db from '../config/database.js';
import { Role } from '../models/index.js';
import { findExistingTable } from '../services/userTable.js';

const roleNames = new Map([
  ['student', 'Student'], ['warden', 'Warden'], ['admin', 'Admin'],
  ['mess', 'Mess'], ['lapc', 'LAPC'], ['parent', 'Parent'], ['security', 'Security'],
]);
const stagedRole = 'role_id_migration';
const legacyRole = 'role_legacy_enum';
const integerType = /^(?:tinyint|smallint|mediumint|int|bigint)(?:\(\d+\))?(?: unsigned)?$/i;
const generator = db.getQueryInterface().queryGenerator;
const quote = name => generator.quoteIdentifier(name);
const migrationLock = "CONCAT('hostel-role-migration-', LEFT(SHA2(DATABASE(), 256), 40))";

async function runMigration(connection, apply) {
  const select = async (sql, params) => (await connection.query(sql, params))[0];
  const columns = async table => {
    const rows = await select(`SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, COLUMN_KEY AS columnKey,
      EXTRA AS extra FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND BINARY TABLE_NAME = BINARY ?`, [table]);
    return new Map(rows.map(column => [column.name.toLowerCase(), column]));
  };
  const tables = await select(`SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN ('tbl_users', 'roles')`);
  const names = tables.map(table => table.name);
  const userTable = findExistingTable(names, 'tbl_users');
  if (!userTable) throw new Error('The configured database has no tbl_users table.');
  const existingRoles = findExistingTable(names, Role.tableName);
  if (existingRoles && existingRoles !== Role.tableName) {
    throw new Error(`Found ${existingRoles}. The backend uses the table name ${Role.tableName}.`);
  }
  if (tables.some(table => table.engine !== 'InnoDB')) {
    throw new Error('The user table and any existing roles table must use InnoDB for the role foreign key.');
  }

  const usersSql = quote(userTable);
  const rolesSql = quote(Role.tableName);
  const roleSql = quote('role');
  const stagedSql = quote(stagedRole);
  const legacySql = quote(legacyRole);
  const userColumns = await columns(userTable);
  const roleType = userColumns.get('role')?.type ?? 'missing';
  let roleIdType = 'int';
  if (existingRoles) {
    const roleColumns = await columns(existingRoles);
    const roleId = roleColumns.get('roleid');
    if (!roleId || !integerType.test(roleId.type) || roleId.columnKey !== 'PRI' ||
        !roleId.extra.includes('auto_increment') ||
        !['rolename', 'status', 'createdat', 'updatedat'].every(name => roleColumns.has(name))) {
      throw new Error('The existing roles table does not match the backend role model.');
    }
    roleIdType = roleId.type;
  }

  const verifyRoleIds = async () => {
    const [row] = await select(`SELECT COUNT(*) AS unmapped FROM ${usersSql} AS u
      LEFT JOIN ${rolesSql} AS r ON r.roleId = u.${roleSql} WHERE r.roleId IS NULL`);
    if (Number(row.unmapped)) throw new Error(`${row.unmapped} users have no matching numeric role ID.`);
  };

  if (integerType.test(roleType)) {
    if (!existingRoles) throw new Error(`${userTable}.role is numeric but the roles table is missing.`);
    await verifyRoleIds();
    console.log(`${userTable}.role is already numeric. Every user has a matching role.`);
    return;
  }

  // Only interpolate a validated enum definition obtained from the configured database.
  if (!/^enum\('[a-z]+'(?:,'[a-z]+')*\)$/i.test(roleType)) {
    throw new Error(`Unsupported legacy column type on ${userTable}.role: ${roleType}`);
  }
  const labels = [...roleType.matchAll(/'([a-z]+)'/gi)].map(([, label]) => label.toLowerCase());
  if (new Set(labels).size !== labels.length || labels.some(label => !roleNames.has(label))) {
    throw new Error(`Unrecognized or ambiguous role names in ${userTable}.role.`);
  }
  if (userColumns.has(legacyRole)) throw new Error(`The column ${legacyRole} already exists. Review the previous migration state.`);
  const stagedColumn = userColumns.get(stagedRole);
  if (stagedColumn && stagedColumn.type !== roleIdType) {
    throw new Error(`The existing ${stagedRole} column has an incompatible type.`);
  }

  const counts = await select(`SELECT LOWER(CAST(${roleSql} AS CHAR)) AS legacyRole, COUNT(*) AS users
    FROM ${usersSql} GROUP BY LOWER(CAST(${roleSql} AS CHAR))`);
  if (counts.some(row => !labels.includes(row.legacyRole))) {
    throw new Error('At least one user has an empty or unsupported legacy role. Resolve those rows before migrating.');
  }

  const readRoleIds = async () => {
    const rows = await select(`SELECT roleId, roleName FROM ${rolesSql}`);
    const ids = new Map();
    for (const { roleId, roleName } of rows) {
      const label = roleName.trim().toLowerCase();
      if (!labels.includes(label)) continue;
      if (ids.has(label)) throw new Error(`Multiple numeric roles are named ${label}.`);
      ids.set(label, roleId);
    }
    return ids;
  };
  const existingIds = existingRoles ? await readRoleIds() : new Map();
  const userCounts = new Map(counts.map(row => [row.legacyRole, Number(row.users)]));
  console.log(`${apply ? 'Applying' : 'Previewing'} the role migration for ${userTable}.`);
  console.table(labels.map(label => ({
    legacyRole: label, roleName: roleNames.get(label), users: userCounts.get(label) ?? 0,
    roleId: existingIds.get(label) ?? 'Assigned during apply',
  })));
  if (!apply) return;

  if (!existingRoles) {
    const attributes = generator.attributesToSQL(Role.getAttributes());
    await connection.query(generator.createTableQuery(Role.tableName, attributes, { engine: 'InnoDB' }));
  }
  for (const label of labels) {
    if (!existingIds.has(label)) {
      await connection.query(`INSERT INTO ${rolesSql} (roleName, status, createdAt, updatedAt)
        VALUES (?, 'Active', NOW(), NOW())`, [roleNames.get(label)]);
    }
  }
  const ids = await readRoleIds();
  if (!stagedColumn) await connection.query(`ALTER TABLE ${usersSql} ADD COLUMN ${stagedSql} ${roleIdType} NULL`);

  const branches = labels.map(() => 'WHEN ? THEN ?').join(' ');
  await connection.query(`UPDATE ${usersSql} SET ${stagedSql} = CASE LOWER(CAST(${roleSql} AS CHAR))
    ${branches} ELSE NULL END`, labels.flatMap(label => [label, ids.get(label)]));
  const [unmapped] = await select(`SELECT COUNT(*) AS users FROM ${usersSql} WHERE ${stagedSql} IS NULL`);
  if (Number(unmapped.users)) throw new Error(`${unmapped.users} users have no staged role ID.`);

  await connection.query(`ALTER TABLE ${usersSql}
    CHANGE COLUMN ${roleSql} ${legacySql} ${roleType} NULL DEFAULT NULL,
    CHANGE COLUMN ${stagedSql} ${roleSql} ${roleIdType} NOT NULL,
    ADD FOREIGN KEY (${roleSql}) REFERENCES ${rolesSql} (roleId)`);
  await verifyRoleIds();

  const actual = await select(`SELECT LOWER(CAST(${legacySql} AS CHAR)) AS legacyRole,
    ${roleSql} AS roleId, COUNT(*) AS users FROM ${usersSql} GROUP BY LOWER(CAST(${legacySql} AS CHAR)), ${roleSql}`);
  if (actual.length !== counts.length || actual.some(row =>
    Number(row.roleId) !== Number(ids.get(row.legacyRole)) || Number(row.users) !== userCounts.get(row.legacyRole))) {
    throw new Error('Post-migration user counts differ from the preview. Review the retained legacy values before starting the app.');
  }
  console.log(`Migrated ${counts.reduce((total, row) => total + Number(row.users), 0)} users. Original role values are in ${legacyRole}.`);
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) {
  console.error('Usage: node scripts/migrate-legacy-user-roles.mjs [--apply]');
  process.exitCode = 2;
} else {
  const apply = args[0] === '--apply';
  let raw, connection, locked;
  try {
    raw = await db.connectionManager.getConnection({ type: 'write' });
    connection = raw.promise();
    if (apply) {
      const [[row]] = await connection.query(`SELECT GET_LOCK(${migrationLock}, 0) AS acquired`);
      locked = Number(row.acquired) === 1;
      if (!locked) throw new Error('Another role migration holds the database lock.');
    }
    await runMigration(connection, apply);
  } catch (error) {
    console.error('Role migration failed:', error.message);
    process.exitCode = 1;
  } finally {
    if (locked) {
      try {
        await connection.query(`DO RELEASE_LOCK(${migrationLock})`);
      } catch (error) {
        console.error('Could not release the role migration lock:', error.message);
        process.exitCode = 1;
      }
    }
    if (raw) await db.connectionManager.releaseConnection(raw);
    await db.close();
  }
}
