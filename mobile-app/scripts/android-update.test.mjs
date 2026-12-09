import assert from 'node:assert/strict';
import test from 'node:test';
import { getAvailableAndroidUpdate } from '../src/utils/androidUpdate.mjs';

const latest = {
  versionCode: 4,
  versionName: '1.0.3',
  apkUrl: 'hostel-android-1.0.3.apk',
};

test('an older installed Android build receives the latest release', () => {
  assert.deepEqual(getAvailableAndroidUpdate(latest, '3'), latest);
});

test('current and newer installed builds do not receive a prompt', () => {
  assert.equal(getAvailableAndroidUpdate(latest, '4'), null);
  assert.equal(getAvailableAndroidUpdate(latest, '5'), null);
});

test('missing versions and invalid manifests do not receive a prompt', () => {
  assert.equal(getAvailableAndroidUpdate(latest, null), null);
  assert.equal(getAvailableAndroidUpdate(null, '3'), null);
  assert.equal(getAvailableAndroidUpdate({ ...latest, versionCode: '4' }, '3'), null);
});

test('the download must match the release filename on the update server', () => {
  for (const apkUrl of ['https://example.org/hostel-android-1.0.3.apk', '../hostel-android-1.0.3.apk', 'hostel-android-1.0.2.apk']) {
    assert.equal(getAvailableAndroidUpdate({ ...latest, apkUrl }, '3'), null);
  }
});
