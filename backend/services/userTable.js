const defaultUserTableName = 'tbl_users';

export function findExistingTable(tables, tableName) {
  const normalizedName = tableName.toLowerCase();
  const matches = tables
    .map(table => typeof table === 'string' ? table : table.tableName)
    .filter(name => name?.toLowerCase() === normalizedName);

  if (matches.length > 1) {
    throw new Error(`Multiple tables match ${tableName}: ${matches.join(', ')}`);
  }

  return matches[0];
}

export async function configureUserTable(database) {
  const query = database.getQueryInterface();
  const tableName = findExistingTable(await query.showAllTables(), defaultUserTableName);
  if (!tableName) return;

  const columns = await query.describeTable(tableName);
  const roleType = columns.role?.type ?? 'missing';
  if (!/^(?:tinyint|smallint|mediumint|int(?:eger)?|bigint)\b/i.test(roleType)) {
    throw new Error(`${tableName}.role has type ${roleType}. This backend requires numeric role IDs. Migrate existing roles before starting this version.`);
  }

  const { User } = database.models;
  const previousName = User.tableName;
  if (previousName === tableName) return;

  User.tableName = tableName;
  User.options.tableName = tableName;

  for (const model of Object.values(database.models)) {
    for (const attribute of Object.values(model.getAttributes())) {
      if (attribute.references?.model === previousName) {
        attribute.references.model = tableName;
      }
    }
  }
}
