import { randomUUID } from 'node:crypto';
import { expectedReturn, lastHostelEvent, movementHistory } from './exitMovement.js';

const minute=60000;
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
export function activeCampus(row) {
  const c=row.snapshot?.policy?.campus;
  return c?.enabled && ['Currently outside','Overdue'].includes(row.status) &&
    lastHostelEvent(row)?.checkpoint==='checkout' ? c : null;
}

export function campusSummary(row,now=Date.now()) {
  if(!activeCampus(row))return;
  const {state,at,expiresAt}=row.campusPresence||{};
  const gate=movementHistory(row).findLast(e=>['campusExit','campusReturn'].includes(e.checkpoint));
  if(gate&&(!at||Date.parse(gate.at)>=at))
    return {state:gate.checkpoint==='campusExit'?'departed':'gate',at:Date.parse(gate.at)};
  return {state:state==='inside'&&expiresAt<=now?'expired':state||'unknown',at,expiresAt};
}

export function classifyFix(c,fix,now) {
  const {latitude,longitude,accuracy,timestamp,mocked}=fix;
  if(![latitude,longitude,accuracy,timestamp].every(Number.isFinite) ||
    Math.abs(latitude)>90 || Math.abs(longitude)>180 || accuracy<=0 || accuracy>c.accuracy ||
    now-timestamp>15000 || timestamp>now+5000 || mocked)
    fail('A fresh, precise GPS reading is required. Enable precise location and retry.');
  const rad=Math.PI/180;
  const a=Math.sin((latitude-c.latitude)*rad/2)**2+
    Math.cos(latitude*rad)*Math.cos(c.latitude*rad)*Math.sin((longitude-c.longitude)*rad/2)**2;
  const distance=12742000*Math.asin(Math.sqrt(Math.min(1,a)));
  if(distance+accuracy<=c.radius)return 'inside';
  if(distance-accuracy>c.radius)return 'outside';
  fail('Too close to the boundary to confirm. Try again with a clearer GPS signal.');
}

export function nextPresence(row,fix,now=Date.now()) {
  const c=activeCampus(row);
  if(!c)fail('Campus verification is no longer active.',409);
  const previous=row.campusPresence;
  const auto=fix.session!==undefined;
  if(auto&&(!previous?.session||fix.session!==previous.session))fail('Monitoring ended.',409);
  if(fix.off===true&&auto)return previous.state==='off'?previous:{...previous,state:'off',at:now,expiresAt:null};
  if(fix.boundary===true&&auto)return {...previous,state:'boundary',at:now,expiresAt:null};
  const state=classifyFix(c,fix,now);
  const latest=Math.max(Date.parse(movementHistory(row).at(-1)?.at)||0,previous?.sample||0);
  if(fix.timestamp<=latest)fail('Please get a newer location reading.');
  if(state==='outside'&&!previous?.session)fail('You are outside the configured campus boundary.');
  return {state,at:now,sample:fix.timestamp,expiresAt:state==='inside'?now+c.interval*minute:null,
    session:state==='inside'?(auto?previous.session:randomUUID()):null};
}

export function returnReminder(row,now=Date.now()) {
  const c=activeCampus(row);
  if(!c||!row.snapshot.policy.events?.includes('Return reminder'))return;
  const info=campusSummary(row,now);
  if(['gate','inside','expired','off'].includes(info.state))return;
  const due=expectedReturn(row);
  const left=(due-now)/minute;
  const grace=row.snapshot.policy.grace||0;
  // With no grace, the overdue alert takes precedence at the deadline.
  const window=grace||(!row.snapshot.policy.events.includes('Overdue')?1:0);
  if(left>c.first || left<=-window)return;
  const stage=left>c.second?'first':left>0?'second':c.deadline?'deadline':null;
  if(!stage)return;
  const until=stage==='first'?due-c.second*minute:stage==='second'?due:due+window*minute;
  return {eventKey:'return:'+due+':'+stage,expires:new Date(until),category:'checkin',setting:'Return reminder',
    subject:'Hostel return due at '+row.trip.returnAt.slice(11)+' IST · Verify campus presence',
    body:'Please check in at the hostel. If already on campus, open your exit request to verify by GPS.'};
}
