import test from 'node:test';
import assert from 'node:assert/strict';
import { sequelize, Complaint, ComplaintEvent } from '../models/index.js';
import { reopenComplaint } from '../controllers/studentController.js';
import { updateComplaint } from '../controllers/wardenController.js';
import { ensureMobileWorkflowSchema } from '../services/mobileWorkflowSchema.js';

function response(){
  return {code:200,status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
}
test('mobile schema adds only absent nullable notification fields and can run twice',async()=>{
  const columns={link_id:{}};
  const db={getQueryInterface:()=>({
    describeTable:async()=>columns,addColumn:async (table,name,def)=>{
      assert.equal(table,'tbl_inappnotification');
      assert.ok(!(name in columns));
      assert.equal(def.allowNull,true);
      columns[name]=def;
    }
  })};
  await ensureMobileWorkflowSchema(db);
  await ensureMobileWorkflowSchema(db);
  assert.deepEqual(Object.keys(columns).sort(),['exit_notice_id','link_id','link_type']);
});
test('only the owner can reopen a resolved complaint, with an explanation and an atomic history event',async t=>{
  const tx={LOCK:{UPDATE:'UPDATE'}};
  const row={id:47,status:'resolved',resolution:'Replaced',resolved_date:new Date(0),
    async update(data,{transaction}){assert.equal(transaction,tx);Object.assign(this,data);}};
  const events=[];
  t.mock.method(sequelize,'transaction',async cb=>cb(tx));
  t.mock.method(Complaint,'findOne',async({where,transaction,lock})=>{
    assert.equal(transaction,tx);assert.equal(lock,tx.LOCK.UPDATE);
    assert.equal(where.id,47);
    return where.student_id===12?row:null;
  });
  t.mock.method(ComplaintEvent,'count',async()=>0);
  t.mock.method(ComplaintEvent,'create',async(data,{transaction})=>{assert.equal(transaction,tx);events.push(data);});
  const run=async(userId,note)=>{
    const res=response();
    await reopenComplaint({user:{userId,role:'student'},params:{id:47},body:{note}},res,e=>{throw e;});
    return res.code;
  };
  assert.equal(await run(13,'Not fixed'),404);
  assert.equal(await run(12,'  '),400);
  assert.equal(await run(12,'Still leaking'),200);
  assert.equal(await run(12,'Still leaking'),409);
  assert.deepEqual(events.map(e=>[e.status,e.note,e.actor_id]),[['resolved','Replaced',null],['submitted','Still leaking',12]]);
  assert.equal(row.resolution,null);
});
test('warden cannot resolve or close with a whitespace note',async t=>{
  const find=t.mock.method(Complaint,'findOne',async()=>({}));
  for(const status of ['resolved','closed']){
    const res=response();
    await updateComplaint({user:{userId:9,hostel_id:1,role:'warden'},params:{id:47},body:{status,resolution:'   '}},res);
    assert.equal(res.code,400);assert.match(res.body.message,/note/i);
  }
  assert.equal(find.mock.callCount(),2);
});
