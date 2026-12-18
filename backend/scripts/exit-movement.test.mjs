import test from 'node:test';
import assert from 'node:assert/strict';
import { checkpointKind, currentHostelCount, gateStatus, movementStatus, recordMovement, studentMovementCodes,
  tripCode, verifyTripCode, mayVerify } from '../services/exitMovement.js';
import { prepare } from '../services/exitApprovals.js';
import { reductionEstimate } from '../controllers/exitMessController.js';
import { canCallApi } from '../../shared/permissionRoutes.js';
import { defaultPermissions } from '../../shared/permissions.js';
import { User, sequelize } from '../models/index.js';
import { ExitRequest, ExitItem, ExitEvent, ExitTask } from '../models/exitRequest.js';
import router from '../routes/exitMovement.js';

const start=Date.parse('2026-12-20T09:00+05:30');
const hour=3600000;
const warden={role:'warden',name:'Test Warden',id:1};
const officer={role:'security',assignment:'Both',name:'Test Security',id:2};
function sample(){
  return {id:3,student_id:12,hostel_id:2,createdAt:new Date(start-hour),
    trip:{depart:'2026-12-20T09:00',returnAt:'2026-12-23T09:00',purpose:'Home visit'},status:'Ready for checkout',
    snapshot:{policy:{checkout:'Either',checkin:'Either',exit:'Mandatory',entry:'Mandatory',method:'Both',
      early:30,expiry:2,grace:10,minimum:1,cap:2,categories:['Home visit']}},history:[],
    items:['Checkout','Gate pass','Mess reduction'].map(name=>({name,status:'Approved'}))};
}
function apply(row,actor,checkpoint,now,method='QR',kind=checkpointKind(checkpoint)){
  const result=recordMovement(row,actor,{checkpoint,method,kind},now);
  if(!result.duplicate)Object.assign(row,{status:result.status,history:result.history});
  return result;
}
test('checkout windows, duplicate receipts and missing campus verification',()=>{
  const row=sample();
  const enrolled=[{student_id:row.student_id,hostel_id:row.hostel_id}];
  assert.equal(currentHostelCount(enrolled,[row]),1);
  assert.throws(()=>apply(row,warden,'checkout',start-hour),/too early/);
  assert.throws(()=>apply(row,warden,'checkout',start+2*hour),/expired/);
  assert.throws(()=>apply(row,warden,'checkin',start),/checkout is required/);
  const first=apply(row,warden,'checkout',start);
  assert.equal(row.status,'Currently outside');
  assert.equal(currentHostelCount(enrolled,[row,row]),0);
  assert.deepEqual(apply(row,warden,'checkout',start+1000),{duplicate:true,event:first.event});
  assert.equal(movementStatus(row,start+73*hour),'Overdue');
  const returned=apply(row,warden,'checkin',start+66*hour);
  assert.deepEqual(returned.event.missing,['Campus exit','Campus return']);
  assert.equal(row.status,'Completed');
  assert.deepEqual(apply(row,warden,'checkin',start+67*hour),{duplicate:true,event:returned.event});
  assert.equal(currentHostelCount(enrolled,[row,row]),1);
  assert.equal(reductionEstimate(row).actualDays,2);
  assert.equal(reductionEstimate(row).candidateDays,2);
});
test('assigned checkpoints, independent campus events and method restriction',()=>{
  const row=sample();
  assert.equal(mayVerify(row,{...officer,assignment:'College Gate Security'},'checkout'),false);
  assert.equal(mayVerify(row,{...warden,role:'associate_warden'},'checkout'),false);
  assert.throws(()=>apply(row,warden,'campusExit',start),error=>error.status===403);
  row.snapshot.policy.method='QR';
  assert.throws(()=>apply(row,officer,'checkout',start,'Manual lookup'),/requires QR/);
  row.snapshot.policy.method='Both';
  assert.throws(()=>apply(row,officer,'campusReturn',start,'QR','hostel'),/QR for this checkpoint/);
  assert.throws(()=>apply(row,officer,'checkout',start,'QR','gate'),/QR for this checkpoint/);
  apply(row,officer,'campusReturn',start);
  assert.equal(gateStatus(row,start),'Campus return recorded');
  assert.equal(row.status,'Ready for checkout');
  assert.equal(currentHostelCount([row],[row]),1);
  apply(row,officer,'checkout',start);
  assert.equal(gateStatus(row,start),'Campus return recorded');
  assert.throws(()=>apply(row,officer,'campusExit',start+hour),/Campus return is already recorded/);
  assert.deepEqual(apply(row,officer,'checkin',start+hour).event.missing,['Campus exit']);
  assert.equal(reductionEstimate(row).candidateDays,0);
});
test('trip QR is bound to its request and movement is inaccessible to students',()=>{
  const saved=process.env.JWT_SECRET;
  process.env.JWT_SECRET='local-test-only';
  try {
    const row=sample(),code=tripCode(row);
    const {tripCode:hostelCode,gatePassCode}=studentMovementCodes(row,'Pending');
    assert.equal(hostelCode,code);
    assert(verifyTripCode(row,gatePassCode,'gate'));
    assert(!verifyTripCode(row,gatePassCode));
    assert(!verifyTripCode(row,code,'gate'));
    row.items=row.items.filter(item=>item.name!=='Gate pass');
    assert.equal(studentMovementCodes(row,'Pending').gatePassCode,undefined);
    assert(!mayVerify(row,officer,'campusExit'));
    assert(verifyTripCode(row,code));
    assert(!verifyTripCode({...row,id:4},code));
    assert(!verifyTripCode(row,code.slice(0,-1)+'😀'));
  }finally{if(saved===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=saved;}
  const grants=defaultPermissions();
  assert(!canCallApi(grants,'student','/api/exit-movement/verify','POST'));
  assert(!canCallApi(grants,'associate_warden','/api/exit-movement/verify','POST'));
  assert(canCallApi(grants,'warden','/api/exit-movement/verify','POST'));
});

test('Warden can reject without movement or approve and check out atomically via the hostel QR',async t=>{
  const row=sample();
  const date=new Date(Date.now()+19800000);
  row.trip.depart=date.toISOString().slice(0,16);
  row.trip.returnAt=new Date(+date+hour).toISOString().slice(0,16);
  row.snapshot.policy.mode='Sequential';
  row.snapshot.policy.matrix=Array.from({length:6},(_,index)=>[index===3?'Approve':'Hidden','Hidden','Hidden','Hidden']);
  row.status='Pending';
  row.items=prepare(row.snapshot,[{name:'Checkout',status:'Pending',requirement:'Required'}]);
  const initialItems=row.items;
  let writes=0;
  row.get=()=>({...row});
  row.update=async changes=>{writes++;Object.assign(row,changes);};
  t.mock.method(sequelize,'transaction',async fn=>fn({LOCK:{UPDATE:'UPDATE'}}));
  t.mock.method(User,'findByPk',async()=>({userId:row.student_id}));
  t.mock.method(ExitRequest,'findOne',async({where})=>where.student_id?null:row);
  t.mock.method(ExitItem,'upsert',async()=>{});
  t.mock.method(ExitTask,'upsert',async()=>{});
  t.mock.method(ExitEvent,'count',async()=>0);
  t.mock.method(ExitEvent,'bulkCreate',async()=>{});
  const verify=router.stack.find(layer=>layer.route?.path==='/verify').route.stack[0].handle;
  const previousSecret=process.env.JWT_SECRET;
  process.env.JWT_SECRET='local-route-test-only';
  t.after(()=>{
    if(previousSecret===undefined)delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET=previousSecret;
  });
  const code=tripCode(row);
  async function submit(body){
    const req={user:{role:'warden',userId:warden.id,userName:warden.name,hostel_id:row.hostel_id},
      screenPermissions:{grants:defaultPermissions()},body:{code,checkpoint:'checkout',revision:0,...body}};
    const res={code:200,set(){},status(value){this.code=value;return this;},json(value){this.data=value.data;}};
    await verify(req,res);
    return res;
  }
  assert.equal((await submit({decision:'Rejected',note:'Travel cancelled'})).data.rejected,true);
  assert.equal(row.status,'Rejected');
  assert.equal(currentHostelCount([row],[row]),1);
  assert.equal((await submit({decision:'Rejected',note:'Travel cancelled'})).data.duplicate,true);
  assert.equal(writes,1);
  Object.assign(row,{status:'Pending',history:[],items:initialItems});
  assert.equal((await submit({code:tripCode(row,'gate')})).code,403);
  assert.equal((await submit({revision:10})).code,409);
  assert.equal(writes,1);
  assert.equal((await submit()).data.event.checkpoint,'checkout');
  assert.deepEqual(row.history.map(event=>event.action),['Approved','Hostel checkout']);
  assert.equal(currentHostelCount([row],[row]),0);
  assert.equal((await submit()).data.duplicate,true);
  assert.equal((await submit({checkpoint:'checkin'})).data.event.checkpoint,'checkin');
  assert.equal((await submit({checkpoint:'checkin'})).data.duplicate,true);
  assert.equal(currentHostelCount([row],[row]),1);
  assert.equal(writes,3);
});

test('holiday eve separates hostel checkout from approved campus departure in IST',()=>{
  const row=sample();
  row.trip.depart='2026-12-20T17:15';
  const lunch=Date.parse('2026-12-20T12:50+05:30');
  const departure=Date.parse(row.trip.depart+'+05:30');
  for(const type of ['Working day','Vacation']){
    row.snapshot.policy.holidays=[{date:'2026-12-21',type}];
    assert.throws(()=>apply(row,warden,'checkout',lunch),/too early/);
  }
  row.snapshot.policy.holidays=[{date:'2026-12-21',type:'Holiday'}];
  assert.throws(()=>apply(row,warden,'checkout',lunch-1),/too early/);
  apply(row,warden,'checkout',lunch);
  assert.equal(gateStatus(row,departure-1),'Awaiting approved campus departure');
  for(const step of ['campusExit','campusReturn'])
    assert.throws(()=>apply(row,officer,step,departure-1),/not active/);
  assert.equal(gateStatus(row,departure),'Ready at college gate');
  apply(row,officer,'campusExit',departure);
  assert.equal(gateStatus(row,departure),'Outside campus');
});
