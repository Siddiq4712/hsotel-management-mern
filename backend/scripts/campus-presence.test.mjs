import test from 'node:test';
import assert from 'node:assert/strict';
import { campusDefaults, campusLabel, validCampus } from '../../shared/campusPresence.js';
import { campusSummary, nextPresence, returnReminder } from '../services/campusPresence.js';
import { movementStatus } from '../services/exitMovement.js';

const due=Date.parse('2026-12-19T20:00+05:30');
const m=60000;
const campus={...campusDefaults,enabled:true};
const trip=()=>({status:'Currently outside',trip:{returnAt:'2026-12-19T20:00'},
  history:[{checkpoint:'checkout',at:new Date(due-165*m).toISOString()}],
  snapshot:{policy:{campus,events:['Return reminder'],grace:15}}});
const fix={latitude:campus.latitude,longitude:campus.longitude,accuracy:10,timestamp:due};
test('published boundary and reminder order are bounded',()=>{
  assert.ok(validCampus(campus));
  for(const patch of [{second:30},{interval:14},{latitude:91},{radius:0},{accuracy:101}])
    assert.equal(validCampus({...campus,...patch}),false);
});
test('reminder stages respect eligibility, expiry and grace',()=>{
  const row=trip();
  assert.equal(returnReminder(row,due-31*m),undefined);
  for(const [minutes,stage] of [[30,'first'],[15,'second'],[0,'deadline']])
    assert.ok(returnReminder(row,due-minutes*m).eventKey.endsWith(stage));
  row.campusPresence=nextPresence(row,fix,due);
  assert.equal(returnReminder(row,due),undefined);
  assert.equal(movementStatus(row,due+16*m),'Overdue');
  assert.equal(campusSummary(row,due+30*m).state,'expired');
  assert.match(campusLabel(campusSummary(row,due+30*m),due+30*m),/expired/);
  assert.equal(returnReminder(row,due+31*m),undefined);
});
test('automatic checks renew silently, revoke on exit and reject a stale session',()=>{
  const row=trip();
  row.campusPresence=nextPresence(row,fix,due);
  const {session}=row.campusPresence;
  const update=(mins,patch)=>nextPresence(row,{...fix,session,timestamp:due+mins*m,...patch},due+mins*m);
  row.campusPresence=update(30,{});
  assert.equal(row.campusPresence.expiresAt,due+60*m);
  assert.ok(!('latitude' in row.campusPresence));
  row.campusPresence=update(60,{off:true});
  assert.equal(campusSummary(row).state,'off');
  row.campusPresence=update(90,{});
  row.campusPresence=update(91,{latitude:10});
  assert.equal(campusSummary(row).state,'outside');
  assert.throws(()=>update(92,{}),/ended/);
  row.status='Completed';
  assert.equal(campusSummary(row),undefined);
  assert.throws(()=>nextPresence(row,fix,due),/no longer active/);
});
test('reject stale, inaccurate, uncertain, mocked and invalid fixes',()=>{
  for(const patch of [{timestamp:due-16000},{accuracy:31},{latitude:campus.latitude+0.0018},{mocked:true},{latitude:null}])
    assert.throws(()=>nextPresence(trip(),{...fix,...patch},due));
});
