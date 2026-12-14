import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const source = readFileSync(new URL('../src/utils/appAlert.js', import.meta.url), 'utf8');
const { code } = transformSync(source, {
  babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
});

function loadAlerts(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const alert = t.mock.fn();
  const context = { exports: {}, require: id => id === 'react-native' ? { Alert: { alert } } : { NOTIFICATION_DURATION_MS: 5000 }, setTimeout, clearTimeout };
  vm.runInNewContext(code, context);
  return { ...context.exports, alert };
}

test('feedback disappears at five seconds and a replacement gets its own five seconds', t => {
  const { AppAlert, getNotice, subscribeToNotice, alert } = loadAlerts(t);
  const titles = [];
  const unsubscribe = subscribeToNotice(() => titles.push(getNotice()?.title ?? null));

  AppAlert.alert('Saved');
  t.mock.timers.tick(4000);
  AppAlert.alert('Could not load', 'Try again.');
  t.mock.timers.tick(4999);
  assert.equal(getNotice().message, 'Try again.');
  t.mock.timers.tick(1);

  assert.equal(getNotice(), null);
  assert.deepEqual(titles, ['Saved', 'Could not load', null]);
  assert.equal(alert.mock.callCount(), 0);
  unsubscribe();
});

test('manual dismissal and native confirmations clear informational feedback', t => {
  const { AppAlert, getNotice, dismissNotice, alert } = loadAlerts(t);
  AppAlert.alert('Saved');
  dismissNotice();
  assert.equal(getNotice(), null);

  AppAlert.alert('Updated');
  const confirm = t.mock.fn();
  const buttons = [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', onPress: confirm }];
  AppAlert.alert('Sign out?', 'Sign out of your account?', buttons);
  t.mock.timers.tick(6000);

  assert.equal(getNotice(), null);
  assert.equal(alert.mock.callCount(), 1);
  assert.equal(alert.mock.calls[0].arguments[2], buttons);
  assert.equal(confirm.mock.callCount(), 0);
});

test('feedback with an optional shortcut dismisses without taking the action', t => {
  const { showNotice, getNotice } = loadAlerts(t);
  const viewOrders = t.mock.fn();
  const action = { text: 'View orders', onPress: viewOrders };
  showNotice('Request confirmed', 'Your request was saved.', action);
  assert.equal(getNotice().action, action);
  t.mock.timers.tick(5000);
  assert.equal(getNotice(), null);
  assert.equal(viewOrders.mock.callCount(), 0);
});
