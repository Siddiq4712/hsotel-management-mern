import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  MAX_CACHED_NOTIFICATIONS,
  formatNotificationTime,
  getNotificationMeta,
  groupNotificationsByDay,
  isNetworkFailure,
  notificationCacheKey,
  readNotificationCache,
  writeNotificationCache,
} from '../src/utils/notifications.js';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');

test('getNotificationMeta maps hostel notification types to clean categories and icons', () => {
  assert.deepEqual(getNotificationMeta('fee'), { category: 'Billing', icon: 'receipt' });
  assert.deepEqual(getNotificationMeta('food_order'), { category: 'Dining', icon: 'utensils' });
  assert.deepEqual(getNotificationMeta('notice'), { category: 'Campus', icon: 'bell' });
  assert.deepEqual(getNotificationMeta('attendance'), { category: 'Attendance', icon: 'calendar' });
  assert.deepEqual(getNotificationMeta('complaint'), { category: 'Services', icon: 'wrench' });
  assert.deepEqual(getNotificationMeta('room'), { category: 'Housing', icon: 'bed' });
  assert.deepEqual(getNotificationMeta('outpass'), { category: 'Outpass', icon: 'door' });
  assert.deepEqual(getNotificationMeta('custom_alert'), { category: 'Custom Alert', icon: 'bell' });
  assert.deepEqual(getNotificationMeta(''), { category: 'General', icon: 'bell' });
});

test('formatNotificationTime formats today, yesterday, relative days and detailed timestamps', () => {
  const now = new Date('2026-12-06T12:00:00');
  assert.equal(formatNotificationTime('2026-12-06T08:15:00', now), '8:15 AM');
  assert.equal(formatNotificationTime('2026-12-05T14:20:00', now), 'Yesterday');
  assert.equal(formatNotificationTime('2026-12-05T14:20:00', now, { detailed: true }), 'Yesterday · 2:20 PM');
  assert.equal(formatNotificationTime('2026-12-04T09:00:00', now), '2 days ago');
  assert.equal(formatNotificationTime('2026-11-15T09:00:00', now), '15 Nov');
  assert.equal(formatNotificationTime('2026-11-15T09:00:00', now, { detailed: true }), '15 Nov 2026 · 9:00 AM');
  assert.equal(formatNotificationTime('', now), '');
});

test('groupNotificationsByDay separates Today and Earlier with accurate unread counts', () => {
  const now = new Date('2026-12-06T12:00:00');
  const sections = groupNotificationsByDay([
    { id: 1, title: 'Mess bill', status: 'unread', createdAt: '2026-12-06T08:15:00' },
    { id: 2, title: 'Menu updated', status: 'unread', createdAt: '2026-12-06T07:30:00' },
    { id: 3, title: 'Dining hours', status: 'read', createdAt: '2026-12-05T18:00:00' },
    { id: 4, title: 'Service update', status: 'read', createdAt: '2026-12-04T10:00:00' },
  ], now);

  assert.equal(sections.length, 2);
  assert.equal(sections[0].title, 'Today');
  assert.equal(sections[0].unreadCount, 2);
  assert.deepEqual(sections[0].items.map(i => i.id), [1, 2]);
  assert.equal(sections[1].title, 'Earlier');
  assert.equal(sections[1].unreadCount, 0);
  assert.deepEqual(sections[1].items.map(i => i.id), [3, 4]);
  assert.deepEqual(groupNotificationsByDay([], now), []);
});

test('isNetworkFailure detects offline/timeout errors without misclassifying API validation errors', () => {
  assert.equal(isNetworkFailure(new Error('API Error: Cannot reach the server. Check your internet connection and try again.')), true);
  assert.equal(isNetworkFailure({ message: 'Network Error', code: 'ERR_NETWORK' }), true);
  assert.equal(isNetworkFailure(new Error('API Error: Notification not found.')), false);
});

test('notification cache isolates users, caps stored rows and survives corrupt storage', async () => {
  const map = new Map();
  const storage = {
    getItem: async key => map.get(key) ?? null,
    setItem: async (key, value) => { map.set(key, value); },
  };

  const rows = Array.from({ length: MAX_CACHED_NOTIFICATIONS + 10 }, (_, i) => ({
    id: i + 1,
    title: `Alert ${i + 1}`,
    message: 'Details',
    type: 'notice',
    status: i === 0 ? 'unread' : 'read',
  }));

  await writeNotificationCache(storage, 42, { items: rows, unreadCount: 1, total: 60, latestId: 60 });
  const cached = await readNotificationCache(storage, 42);
  assert.equal(cached.items.length, MAX_CACHED_NOTIFICATIONS);
  assert.equal(cached.unreadCount, 1);
  assert.equal(cached.total, 60);
  assert.equal(cached.latestId, 60);
  assert.equal(await readNotificationCache(storage, 99), null);

  map.set(notificationCacheKey(42), JSON.stringify({
    items: [{ type: 'leave', status: 'unread' }, rows[1]], total: 2, unreadCount: 1,
  }));
  const filtered = await readNotificationCache(storage, 42);
  assert.deepEqual(filtered.items, [rows[1]]);
  assert.equal(filtered.total, 1);
  assert.equal(filtered.unreadCount, 0);
  assert.doesNotMatch(map.get(notificationCacheKey(42)), /"leave"/);
  map.set(notificationCacheKey(42), '{not valid json');
  assert.equal(await readNotificationCache(storage, 42), null);
});

test('NotificationBell compiles cleanly as valid JSX/ESM', () => {
  const source = readFileSync(new URL('../src/components/common/NotificationBell.js', import.meta.url), 'utf8');
  const compiled = transformSync(source, {
    configFile: false,
    babelrc: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'],
  });
  assert.ok(compiled.code.includes('Notifications'));
  assert.ok(compiled.code.includes('Saved notification'));
});
