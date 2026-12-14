import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, state, decide, eligible } from '../services/exitApprovals.js';
import { canCallApi } from '../../shared/permissionRoutes.js';
import { defaultPermissions } from '../../shared/permissions.js';
import { ParentStudent, sequelize } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import router from '../routes/exitApprovals.js';

function request(mode='Sequential'){
  const matrix=Array.from({length:6},()=>Array(4).fill('Hidden'));
  matrix[2][0]=matrix[3][0]=matrix[3][3]='Approve';
  matrix[3][1]='View';
  const snapshot={policy:{mode,matrix}};
  const items=prepare(snapshot,['Checkout','Leave letter','Mess reduction'].map(name=>({name,status:'Pending'})));
  return {snapshot,items,status:state(items),history:[]};
}
const warden={role:'Warden',id:12,name:'Warden A'};
const associate={role:'Associate Warden',id:11,name:'Associate A'};
const approval={selected:['Checkout'],revision:0,action:'Approved'};

test('parent decisions are restricted to linked children and recheck a revoked link',async t=>{
  const grants=defaultPermissions();
  assert(canCallApi(grants,'parent','/api/exit-approvals/1/decision','POST'));
  assert(canCallApi(grants,'tutor','/api/exit-approvals/1/decision','POST'));
  grants.tutor['tutor-portal']=['view'];
  assert(!canCallApi(grants,'tutor','/api/exit-approvals/1/decision','POST'));
  t.mock.method(ParentStudent,'findAll',async()=>[{student_id:42}]);
  t.mock.method(ParentStudent,'findOne',async()=>null);
  t.mock.method(sequelize,'transaction',async fn=>fn({LOCK:{UPDATE:'UPDATE'}}));
  t.mock.method(ExitRequest,'findOne',async({where})=>{
    assert.deepEqual(where.student_id,[42]);
    assert.equal(where.id,7);
    const row=request();
    row.student_id=42;
    row.snapshot.policy.matrix[0][0]='View';
    return row;
  });
  const handler=router.stack.find(layer=>layer.route?.path==='/:id/decision').route.stack[0].handle;
  const req={user:{role:'parent',userId:5},params:{id:'7'},screenPermissions:{grants},body:approval};
  const res={code:200,status(code){this.code=code;return this;},json(){return this;},sendStatus(code){this.code=code;}};
  await handler(req,res);
  assert.equal(res.code,404);
  await handler({...req,body:{...approval,action:'Correction'}},res);
  assert.equal(res.code,403);
});

test('principal queue scopes to assigned colleges and denies decisions with view access', async t=>{
  const grants=defaultPermissions();
  assert(canCallApi(grants,'principal','/api/exit-approvals','GET'));
  assert(!canCallApi(grants,'principal','/api/exit-approvals/7/decision','POST'));
  t.mock.method(ExitRequest,'findOne',async ({where})=>{
    assert.deepEqual(where.college,['nec']);
    assert.equal(where.id,7);
    return null;
  });
  const handlerFor=path=>router.stack.find(layer=>layer.route?.path===path).route.stack[0].handle;
  const req={user:{role:'principal',userId:5,oversight_scope:{colleges:['nec','unassigned']}},
    params:{id:'7'},query:{item:'Checkout'},screenPermissions:{grants},body:approval};
  const res={code:200,status(code){this.code=code;return this;},json(){return this;},sendStatus(code){this.code=code;}};
  await handlerFor('/:id/document')(req,res);
  assert.equal(res.code,404);
  await handlerFor('/:id/decision')(req,res);
  assert.equal(res.code,403);
});

test('Admin can act only on matrix-assigned stages',()=>{
  const row=request();
  const admin={role:'Admin',id:1,name:'Admin'};
  assert.throws(()=>decide(row,admin,approval));
  row.snapshot.policy.matrix[4][3]='Approve';
  row.items=prepare(row.snapshot,row.items.map(({tasks,...item})=>({...item,status:'Pending'})));
  assert(!eligible(row,row.items[2],admin.role));
  Object.assign(row,decide(row,warden,{...approval,selected:['Mess reduction']}));
  assert(eligible(row,row.items[2],admin.role));
  const updated=decide(row,admin,{...approval,selected:['Mess reduction'],revision:1});
  assert.equal(updated.items[2].status,'Approved');
  assert.equal(updated.status,'Pending');
});
test('ordered stages, view only, stale and duplicate decisions',()=>{
  const row=request();
  assert.equal(row.items[1].status,'Approved');
  assert.throws(()=>decide(row,warden,approval));
  assert.throws(()=>decide(row,associate,{...approval,selected:['Checkout','Leave letter']}));
  Object.assign(row,decide(row,associate,approval));
  assert.throws(()=>decide(row,associate,approval));
  assert.throws(()=>decide(row,warden,approval));
  Object.assign(row,decide(row,warden,{...approval,revision:1}));
  assert.equal(row.status,'Ready for checkout');
  assert(eligible(row,row.items[2],'Warden'));
  assert.equal(row.history[1].actorId,12);
});
test('parallel decisions, required rejection and reason enforcement',()=>{
  const row=request('Parallel');
  Object.assign(row,decide(row,warden,approval));
  assert.equal(row.status,'Pending');
  assert.throws(()=>decide(row,associate,{...approval,action:'Rejected',revision:1}));
  const result=decide(row,associate,{...approval,action:'Rejected',note:'Invalid dates',revision:1});
  assert.equal(result.status,'Rejected');
});
test('correction pauses only selected task and access uses dedicated capability',()=>{
  const row=request();
  Object.assign(row,decide(row,associate,{...approval,action:'Correction',note:'Please attach a letter.'}));
  assert.equal(row.status,'Correction required');
  assert(!eligible(row,row.items[0],associate.role));
  assert(eligible(row,row.items[2],warden.role));
  const grants=defaultPermissions();
  assert(canCallApi(grants,'warden','/api/exit-approvals/1/decision','POST'));
  grants.warden['exit-approvals']=['view'];
  assert(!canCallApi(grants,'warden','/api/exit-approvals/1/decision','POST'));
});
