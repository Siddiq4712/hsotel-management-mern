import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { Hostel, HostelWorkflowSettings, InAppNotification, ParentStudent, Role, User } from '../models/index.js';
import { NotificationDispatch } from '../models/notifications.js';
import { getFirebaseMessaging, hashDeviceToken, registerDeviceToken, sendPushToUsers, setFcmMessagingForTest, unregisterDeviceToken } from '../services/fcmService.js';
import { deliverNotifications, publishModelNotifications, resolvePushPolicy } from '../services/notificationService.js';
import { runWithNotificationContext } from '../services/notificationContext.js';
import { notifyOverrideParties } from '../services/workflowEngine.js';

test('push status can reuse the default app from the installed Firebase Admin SDK', async (t) => {
  const app = initializeApp({ projectId: 'hostel-test' });
  t.after(() => deleteApp(app));
  assert.equal(getFirebaseMessaging(), getMessaging(app));
});

test('resolvePushPolicy separates FCM push events from In-App only events', () => {
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'User', row: { userId: 1 }, old: null, removed: false }),
    { ownPush: false, staffPush: false, ownSubset: 'none' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'MonthlyAttendanceImport', row: {}, old: null, removed: false }),
    { ownPush: false, staffPush: false, ownSubset: 'none' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'PurchaseOrder', row: { status: 'pending' }, old: null, removed: false }),
    { ownPush: false, staffPush: false, ownSubset: 'none' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Attendance', row: { status: 'P', is_monthly: false }, old: null, removed: false }),
    { ownPush: false, staffPush: false, ownSubset: 'all' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Attendance', row: { status: 'A', is_monthly: false }, old: null, removed: false }),
    { ownPush: true, staffPush: false, ownSubset: 'all' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Outpass', row: { status: 'outside' }, old: { status: 'approved' }, removed: false }),
    { ownPush: true, staffPush: false, ownSubset: 'parents' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Outpass', row: { status: 'approved' }, old: { status: 'pending' }, removed: false }),
    { ownPush: true, staffPush: true, ownSubset: 'all' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'FoodOrder', row: { status: 'pending' }, old: null, removed: false }),
    { ownPush: false, staffPush: true, ownSubset: 'student' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'FoodOrder', row: { status: 'confirmed' }, old: { status: 'pending' }, removed: false }),
    { ownPush: true, staffPush: false, ownSubset: 'student' }
  );
  assert.deepEqual(
    resolvePushPolicy({ modelName: 'Outpass', row: { status: 'approved' }, old: { status: 'pending' }, removed: false, isReversal: true }),
    { ownPush: false, staffPush: false, ownSubset: 'none' }
  );
});

test('sendPushToUsers builds multi-platform FCM payloads and removes invalid tokens', async () => {
  const destroyed = [];
  const sentBatches = [];
  const MockTokenModel = {
    findAll: async () => [
      { user_id: 10, token: 'valid-android-token', token_hash: hashDeviceToken('valid-android-token'), platform: 'android' },
      { user_id: 10, token: 'stale-web-token', token_hash: hashDeviceToken('stale-web-token'), platform: 'web' },
    ],
    destroy: async ({ where }) => {
      destroyed.push(where);
      return 1;
    },
  };
  const mockMessaging = {
    sendEach: async (messages) => {
      sentBatches.push(messages);
      return {
        responses: [
          { success: true, messageId: 'msg-1' },
          { success: false, error: { code: 'messaging/registration-token-not-registered' } },
        ],
      };
    },
  };

  const result = await sendPushToUsers(
    [{ userId: 10, notificationId: 99, title: 'Outpass approved', message: 'Ready for exit', type: 'outpass' }],
    { messaging: mockMessaging, TokenModel: MockTokenModel }
  );

  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.removed, 1);
  assert.equal(sentBatches[0].length, 2);
  assert.equal(sentBatches[0][0].notification.title, 'Outpass approved');
  assert.equal(sentBatches[0][0].android.notification.channelId, 'hostel_outpass');
  assert.equal(sentBatches[0][0].data.notificationId, '99');
  assert.ok(destroyed.length === 1);
});

test('registerDeviceToken reassigns an existing device token to the newly logged-in user', async (t) => {
  const { UserDeviceToken } = await import('../models/notifications.js');
  let stored = null;
  t.mock.method(UserDeviceToken, 'findOrCreate', async ({ where, defaults }) => {
    if (stored) return [stored, false];
    stored = {
      ...where,
      ...defaults,
      update: async (next) => {
        Object.assign(stored, next);
        return stored;
      },
    };
    return [stored, true];
  });
  t.mock.method(UserDeviceToken, 'destroy', async ({ where }) => {
    if (stored && where.token_hash === stored.token_hash && where.user_id === stored.user_id) {
      stored = null;
      return 1;
    }
    return 0;
  });

  await registerDeviceToken({ userId: 1, token: 'shared-device-token', platform: 'android', deviceId: 'Pixel' });
  assert.equal(stored.user_id, 1);

  await registerDeviceToken({ userId: 2, token: 'shared-device-token', platform: 'android', deviceId: 'Pixel' });
  assert.equal(stored.user_id, 2);

  const removedWrongUser = await unregisterDeviceToken({ userId: 1, token: 'shared-device-token' });
  assert.equal(removedWrongUser, 0);
  const removedOwner = await unregisterDeviceToken({ userId: 2, token: 'shared-device-token' });
  assert.equal(removedOwner, 1);
});

test('deliverNotifications skips actor push and dispatches FCM only after transaction commit', async (t) => {
  const { User } = sequelize.models;
  const { UserDeviceToken } = await import('../models/notifications.js');
  const sentTokens = [];

  setFcmMessagingForTest({
    sendEach: async (messages) => {
      sentTokens.push(...messages.map((m) => m.token));
      return { responses: messages.map(() => ({ success: true })) };
    },
  });
  t.after(() => setFcmMessagingForTest(null));

  t.mock.method(User, 'findAll', async () => [{ userId: 1 }, { userId: 2 }]);
  t.mock.method(NotificationDispatch, 'findAll', async () => []);
  t.mock.method(InAppNotification, 'bulkCreate', async (rows) => rows.map((r, i) => ({ id: 500 + i, ...r })));
  t.mock.method(NotificationDispatch, 'bulkCreate', async (rows) => rows);
  t.mock.method(UserDeviceToken, 'findAll', async ({ where }) => {
    const ids = where.user_id[Object.getOwnPropertySymbols(where.user_id)[0]];
    return ids.map((id) => ({ user_id: id, token: `tok-${id}`, token_hash: hashDeviceToken(`tok-${id}`), platform: 'web' }));
  });

  const hooks = [];
  const fakeTx = { afterCommit: (fn) => hooks.push(fn) };

  await deliverNotifications([
    { userId: 1, eventKey: 'ev1', title: 'Leave submitted', message: 'By student', type: 'leave', push: true, skipActorId: 1 },
    { userId: 2, eventKey: 'ev1', title: 'Leave submitted', message: 'For warden', type: 'leave', push: true, skipActorId: 1 },
  ], fakeTx);

  assert.equal(sentTokens.length, 0, 'Push must wait until transaction commits');
  assert.equal(hooks.length, 1);
  await hooks[0]();
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(sentTokens, ['tok-2'], 'Actor (user 1) must not receive an FCM push');
});

function captureWorkflowNotifications(t) {
  t.mock.method(ParentStudent, 'findAll', async () => [{ parent_id: 10 }]);
  t.mock.method(User, 'findByPk', async () => ({ get: () => ({ userId: 11, userName: 'Resident', hostel_id: 3 }) }));
  t.mock.method(User, 'findAll', async ({ where }) => (where.userId?.[Op.in] || []).map(userId => ({ userId })));
  t.mock.method(Role, 'findAll', async () => []);
  t.mock.method(NotificationDispatch, 'findAll', async () => []);
  t.mock.method(NotificationDispatch, 'bulkCreate', async rows => rows);
  const inbox = [];
  t.mock.method(InAppNotification, 'bulkCreate', async rows => {
    inbox.push(...rows);
    return rows.map((row, index) => ({ ...row, id: index + 1 }));
  });
  return inbox;
}

test('hostel preferences control Parent delivery for scans, decisions and submissions', async t => {
  const inbox = captureWorkflowNotifications(t);
  const hooks = [];
  const transaction = { afterCommit: fn => hooks.push(fn) };
  t.mock.method(Hostel, 'findByPk', async () => ({ name: 'Test hostel' }));
  let enabled = false;
  let unavailable = false;
  t.mock.method(HostelWorkflowSettings, 'findByPk', async () => {
    if (unavailable) throw new Error('Settings are offline');
    return { configuration: {
      outpass: { notify_parent_on_gate_scan: enabled, notify_parent_on_submit: enabled },
      leave: { notify_parent_on_decision: enabled },
      reduction: { notify_parent_on_decision: enabled },
    } };
  });
  const publish = (modelName, before, status) => runWithNotificationContext({ id: 'workflow-test', actorId: 4 }, () =>
    publishModelNotifications({ name: modelName }, [{
      record_key: '7', action: before ? 'update' : 'create', before_values: before ? { status: before } : null,
      after_values: { id: 7, student_id: 11, hostel_id: 3, status },
    }], transaction));
  const events = [
    ['Outpass', 'approved', 'outside'], ['Outpass', 'outside', 'completed'], ['Outpass', 'outside', 'late_return'],
    ['Leave', 'pending_warden', 'approved'], ['DayReductionRequest', 'pending_admin', 'rejected_by_tutor'],
    ['Outpass', null, 'pending'],
  ];
  for (const args of events) await publish(...args);
  assert.equal(inbox.filter(entry => entry.user_id === 10).length, 0);
  assert.equal(inbox.filter(entry => entry.user_id === 11).length, events.length);

  inbox.length = 0;
  enabled = true;
  for (const args of events) await publish(...args);
  assert.equal(inbox.filter(entry => entry.user_id === 10).length, events.length);
  assert.ok(hooks.length > 0);

  inbox.length = 0;
  unavailable = true;
  await publish('Outpass', 'outside', 'late_return');
  assert.deepEqual(inbox.map(entry => entry.user_id), [11]);
});

test('overridden Parent consent queues an inbox alert and a post-commit push', async t => {
  const inbox = captureWorkflowNotifications(t);
  const hooks = [];
  t.mock.method(sequelize, 'transaction', async callback => callback({ afterCommit: fn => hooks.push(fn) }));
  await notifyOverrideParties({
    student: { userId: 11, userName: 'Resident' }, entityType: 'leave', entityId: 7,
    overriddenStages: ['parent'], reason: 'Required emergency transport',
  });
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].user_id, 10);
  assert.match(inbox[0].title, /Parent consent overridden/);
  assert.match(inbox[0].message, /Required emergency transport/);
  assert.equal(hooks.length, 1);
});
