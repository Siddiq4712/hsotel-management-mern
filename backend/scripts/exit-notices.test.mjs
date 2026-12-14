import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryTime } from '../services/exitNotices.js';
import { defaultNoticePreferences, validateNoticePreferences } from '../../shared/exitNoticePreferences.js';
import { defaultPermissions } from '../../shared/permissions.js';
import { canCallApi } from '../../shared/permissionRoutes.js';

test('notice frequency uses the next scheduled IST delivery window',()=>{
  const monday=new Date('2026-12-14T09:01:00+05:30');
  assert.equal(deliveryTime(monday,'immediate').toISOString(),monday.toISOString());
  assert.equal(deliveryTime(monday,'daily').toISOString(),'2026-12-15T03:30:00.000Z');
  assert.equal(deliveryTime(monday,'weekly').toISOString(),'2026-12-21T03:30:00.000Z');
});
test('notice preferences reject invalid frequencies and composer requires approval permission',()=>{
  const preferences=structuredClone(defaultNoticePreferences);
  assert.deepEqual(validateNoticePreferences(preferences),preferences);
  preferences.general.email='hourly';
  assert.throws(()=>validateNoticePreferences(preferences));
  const grants=defaultPermissions();
  assert(canCallApi(grants,'student','/api/exit-notices/preferences','PUT'));
  assert(!canCallApi(grants,'student','/api/exit-notices','POST'));
  assert(!canCallApi(grants,'principal','/api/exit-notices/preview','POST'));
  assert(canCallApi(grants,'associate_warden','/api/exit-notices/preview','POST'));
  grants.warden['exit-approvals']=['view'];
  assert(!canCallApi(grants,'warden','/api/exit-notices','POST'));
});
