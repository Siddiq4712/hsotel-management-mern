import assert from 'node:assert/strict';
import test from 'node:test';
import { Op } from 'sequelize';
import router from '../routes/hostelInformation.js';
import { Holiday, Hostel, ParentStudent, initAssociations } from '../models/index.js';
import { PlannedDailyMeal, WeeklyMenuPlan } from '../models/menuPlanning.js';
import { InventoryHostel } from '../models/inventory.js';
import { PermissionPolicy } from '../models/permissions.js';
import { readPermissionPolicy } from '../services/permissions.js';
import { canCallApi } from '../../shared/permissionRoutes.js';
import { defaultPermissions, screenForView } from '../../shared/permissions.js';
import { today } from '../utils/weeklyMenu.js';

initAssociations();

async function read(path, user) {
  const route = router.stack.find(layer => layer.route?.path === path).route;
  const res = {
    statusCode: 200,
    set() {},
    json(body) { this.body = body; },
    status(code) { this.statusCode = code; return this; },
    sendStatus(code) { this.statusCode = code; },
  };
  await route.stack[0].handle({ user, query: { hostel_id: 999 } }, res);
  return res;
}

test('hostel information requires the view grant, independent of the parent portal', () => {
  const grants = defaultPermissions();
  assert.equal(screenForView('published-menu', 'parent'), 'published-menu');
  assert.equal(screenForView('holiday-calendar', 'security'), 'holiday-calendar');
  assert.equal(canCallApi(grants, 'lapc', '/hostel-information/published-menu', 'GET'), true);
  assert.equal(canCallApi(grants, 'security', '/hostel-information/published-menu', 'GET'), false);
  assert.equal(canCallApi(grants, 'staff', '/hostel-information/holiday-calendar', 'GET'), false);
  assert.equal(canCallApi(grants, 'parent', '/hostel-information/published-menu', 'POST'), false);
  grants.parent['published-menu'] = [];
  assert.equal(canCallApi(grants, 'parent', '/hostel-information/published-menu', 'GET'), false);
});

test('existing policies pick up the new views and retain explicit hides', async t => {
  const grants = defaultPermissions();
  delete grants.student['published-menu'];
  delete grants.warden['holiday-calendar'];
  grants.parent['holiday-calendar'] = [];
  t.mock.method(PermissionPolicy, 'findByPk', async () => ({ grants, revision: 12 }));

  const policy = await readPermissionPolicy();
  assert.deepEqual(policy.grants.student['published-menu'], ['view']);
  assert.deepEqual(policy.grants.warden['holiday-calendar'], []);
  assert.deepEqual(policy.grants.parent['holiday-calendar'], []);
});

test('parent holidays use linked resident hostels and expose only calendar fields', async t => {
  t.mock.method(ParentStudent, 'findAll', async ({ where, include }) => {
    assert.deepEqual(where, { parent_id: 42 });
    assert.deepEqual(include[0].where, { status: true });
    return [
      { Student: { hostel_id: 2, role: { roleName: 'LAPC' } } },
      { Student: { hostel_id: 3, role: { roleName: 'Student' } } },
      { Student: { hostel_id: 4, role: { roleName: 'Warden' } } },
    ];
  });
  t.mock.method(Hostel, 'findAll', async ({ where }) => {
    assert.deepEqual(where, { id: [2, 3], is_active: true });
    return [{ id: 2, name: 'Hostel A' }];
  });
  t.mock.method(Holiday, 'findAll', async ({ where }) => {
    assert.deepEqual(where, { hostel_id: [2], date: { [Op.gte]: today() } });
    return [{ hostel_id: 2, id: 6, name: 'Holiday', date: today(), type: 'other', description: 'Internal note' }];
  });
  const response = await read('/holiday-calendar', { userId: 42, role: 'parent' });
  assert.deepEqual(response.body.data, [{
    id: 2, name: 'Hostel A', holidays: [{ id: 6, name: 'Holiday', date: today(), type: 'other' }],
  }]);
});

test('published menu is scoped to the student and excludes kitchen records', async t => {
  const date = today();
  t.mock.method(Hostel, 'findAll', async ({ where }) => {
    assert.deepEqual(where.id, [2]);
    return [{ id: 2, name: 'Hostel A' }];
  });
  t.mock.method(InventoryHostel, 'findByPk', async id => {
    assert.equal(id, 2);
    return null;
  });
  t.mock.method(WeeklyMenuPlan, 'findAll', async ({ where }) => {
    assert.deepEqual(where.hostel_id, { [Op.in]: [2] });
    return [];
  });
  t.mock.method(PlannedDailyMeal, 'findAll', async ({ where }) => {
    assert.deepEqual(where.hostel_id, { [Op.in]: [2] });
    return [{
      date, slot_key: 'lunch', status: 'served', total_cost: 99, actual_consumption: [{ item_id: 5 }],
      snapshot: { slot: { key: 'lunch', label: 'Lunch', time: '12:30' }, dishes: 'Rice', expected_count: 30 },
    }];
  });
  const response = await read('/published-menu', { userId: 8, role: 'student', hostel_id: 2 });
  const { days } = response.body.data[0];
  assert.equal(days.length, 7);
  assert.deepEqual(days[0], { date, meals: [{ label: 'Lunch', time: '12:30', dishes: 'Rice', skipped: false }] });
  assert.deepEqual(days[1].meals, []);
});
