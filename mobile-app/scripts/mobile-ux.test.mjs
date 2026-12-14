import test from 'node:test';
import assert from 'node:assert/strict';
import moment from 'moment';
import { readFileSync } from 'node:fs';
import { markRemaining,roomSections } from '../src/utils/roster.js';
import { notificationTarget } from '../src/utils/notificationLinks.js';
import { dateError,wallTime,istTime } from '../src/utils/exitDates.js';
import { statusTone } from '../src/theme/status.js';
import { nextCalendarMonth } from '../src/utils/calendarMonth.js';

const source=path=>readFileSync(new URL('../src/'+path+'.js',import.meta.url),'utf8');

test('calendar crosses year boundaries without mutating chart or allowing future months',()=>{
  const dec=moment('2025-12-01'),now=moment('2026-01-20');
  const jan=nextCalendarMonth(dec,1,now);
  assert.equal(jan.format('YYYY-MM'),'2026-01');
  assert.equal(nextCalendarMonth(jan,-1,now).format('YYYY-MM'),'2025-12');
  assert.equal(nextCalendarMonth(jan,1,now),jan);
  assert.equal(dec.format('YYYY-MM'),'2025-12');
});
test('bulk attendance skips every saved, locked or pending mark',()=>{
  const rows=[{id:1},{id:2},{id:3},{userId:4}];
  const changes={1:'OD'};
  assert.deepEqual(markRemaining(rows,{2:{status:'A'},3:{reduction_request_id:3}},changes,'P'),{1:'OD',4:'P'});
  assert.deepEqual(changes,{1:'OD'});
});
test('room sections preserve order and retain unassigned students',()=>{
  const rows=[{room_number:' 104'},{room_number:104},{}];
  assert.deepEqual(roomSections(rows).map(s=>[s.key,s.data.length]),[['104',2],['Unassigned',1]]);
});
test('IST conversion and same-day time limits',()=>{
  const now=Date.parse('2026-12-14T18:30:00Z');
  const value=wallTime(new Date(now));
  assert.equal(value,'2026-12-15T00:00');
  assert.equal(istTime(value),now);
  assert.ok(dateError(value,null,now+1));
  assert.ok(dateError(value,value,now));
  assert.equal(dateError('2026-12-15T00:01',value,now),'');
});
test('notification links retain the specific item and reject missing or unauthorized destinations',()=>{
  const item={link_id:'51',link_type:'exit_request'};
  for(const role of ['warden','tutor','principal','parent','associate_warden','admin'])
    assert.equal(notificationTarget(role,item).screen,'ExitApprovalDetail');
  assert.equal(notificationTarget('student',item).screen,'ExitStudentDetail');
  assert.equal(notificationTarget('security',item),null);
  assert.equal(notificationTarget('student',{}),null);
  for(const [type,screen] of [['exit_notice','ExitNoticeDetail'],['bill','BillDetail'],['food_order','OrderDetail']]){
    const target=notificationTarget('student',{...item,link_type:type});
    assert.equal(target.screen,screen);
    assert.equal(target.params.id,51);
  }
  assert.equal(notificationTarget('warden',{...item,link_type:'complaint'}).params.params.requestId,51);
  assert.equal(notificationTarget('student',{...item,link_id:'bad'}),null);
});
test('domain status tokens distinguish attendance, gate and complaint states',()=>{
  for(const [domain,value,tone] of [['gate','late_return','danger'],['attendance','OD','accent'],['attendance','H','primary'],
    ['complaint','in_progress','primary'],['bill','overdue','danger'],['exit','Ready for checkout','primary'],
    ['exitItem','Rejected','danger'],['transaction','completed','success'],['foodOrder','cancelled','danger'],['exit','unrecognized','neutral']])
    assert.equal(statusTone(domain,value),tone);
});
test('destructive actions and unsaved work remain guarded',()=>{
  for(const screen of ['security/SecurityDashboardScreen','parent/ParentDashboardScreen','tutor/TutorDashboardScreen'])
    assert.doesNotMatch(source('screens/'+screen),/onPress=\{logout\}/);
  assert.match(source('screens/SettingsScreen'),/onPress=\{confirmSignOut\}/);
  assert.match(source('auth/PermissionContext'),/onPress=\{confirmSignOut\}/);
  assert.match(source('hooks/useUnsavedChangesGuard'),/usePreventRemove/);
  assert.match(source('hooks/useUnsavedChangesGuard'),/tabPress/);
  assert.match(source('components/common/DecisionBar'),/disabled=\{!note.trim\(\)\}/);
  assert.match(source('screens/student/MyComplaintsScreen'),/hitSlop=\{11\}/);
  assert.match(source('components/warden/WardenUI'),/sortButton: \{ minWidth: 44, minHeight: 44/);
});
