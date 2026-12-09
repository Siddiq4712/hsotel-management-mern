import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureResidentSchema } from '../services/residentSchema.js';

test('upgrades an existing hostel table once using the reported table name', async () => {
  const columns = {};
  const additions = [];
  const query = {
    showAllTables: async () => ['tbl_hostel'],
    describeTable: async table => {
      assert.equal(table, 'tbl_hostel');
      return columns;
    },
    addColumn: async (table, name, definition) => {
      assert.equal(table, 'tbl_hostel');
      additions.push(name);
      columns[name] = definition;
    }
  };
  const database = { getQueryInterface: () => query };

  await ensureResidentSchema(database);
  assert.equal(columns.parent_approval_required.type.key, 'BOOLEAN');
  assert.equal(columns.parent_approval_required.defaultValue, false);
  assert.equal(columns.parent_approval_required.allowNull, false);
  await ensureResidentSchema(database);
  assert.deepEqual(additions, ['parent_approval_required']);
});

test('leaves a fresh database for Sequelize to create', async () => {
  const query = { showAllTables: async () => [] };
  await ensureResidentSchema({ getQueryInterface: () => query });
});
