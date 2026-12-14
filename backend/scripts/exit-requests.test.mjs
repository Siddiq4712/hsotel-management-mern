import test from 'node:test';
import assert from 'node:assert/strict';
import {User,Hostel,Enrollment,HostelWorkflowSettings,Leave,Outpass,sequelize} from '../models/index.js';
import {ExitRequest,ExitItem,ExitTask,ExitEvent} from '../models/exitRequest.js';
import {previewExit, submitExit, listExits} from '../controllers/exitRequestController.js';
import {weeklyRows} from '../../shared/exitEvaluation.js';
import {validateHostelExitPolicy} from '../../shared/hostelExitPolicy.js';
import {defaults} from '../../frontend/src/components/workflow/simulation.js';

test('assigned hostel across colleges, unpublished hostel, stale revision and linked submission',async t=>{
  const stub=(obj,key,fn)=>t.mock.method(obj,key,fn);
  const trip={depart:'2099-01-10T09:00',returnAt:'2099-01-14T10:00',contact:'9876543210',purpose:'Medical',reason:'Appointment',destination:'Salem'};
  const user={userId:7,hostel_id:3};
  const config={...defaults(),events:[]};
  const published=validateHostelExitPolicy({...config,weekly:weeklyRows(config),officers:{},rules:[
    {id:'test',name:'Block checkout',block:true,enabled:true,dept:'All',student:'8',batch:'All',
      from:'2099-01-10',until:'2099-01-10',target:'Checkout'}
  ]});
  const policies={nec:{policy:{...published,limit:1}},hostel:{policy:published}};
  let college='nec', saved;
  stub(User,'findByPk',async()=>({...user,resident_type:'student'}));
  stub(Enrollment,'findOne',async()=>({college,status:'active'}));
  stub(Hostel,'findByPk',async id=>({id,name:'Hostel '+id}));
  stub(HostelWorkflowSettings,'findByPk',async id=>{
    assert.equal(id,3);
    return {revision:4,configuration:{hostel_exit:policies}};
  });
  stub(ExitItem,'upsert',async()=>{});
  stub(ExitTask,'upsert',async()=>{});
  stub(ExitEvent,'count',async()=>0);
  stub(ExitEvent,'bulkCreate',async()=>{});
  stub(ExitRequest,'findAll',async()=>[]);
  stub(ExitRequest,'create',async row=>{saved=row;return {...row,id:42};});
  stub(ExitRequest,'destroy',async()=>1);
  stub(Outpass,'count',async()=>0);
  stub(Leave,'count',async()=>0);
  stub(sequelize,'transaction',async cb=>cb({LOCK:{UPDATE:'UPDATE'}}));
  async function call(fn,body){
    const res={code:200,status(n){this.code=n;return this;},json(data){this.body=data;}};
    await fn({user,body},res);
    return res;
  }
  assert.equal((await call(previewExit,{...trip,college:'lapc',hostel_id:8})).body.data.blocked,'');
  college='lapc';
  assert.equal((await call(previewExit,trip)).body.data.blocked,'');
  published.rules[0].student='7';
  assert.match((await call(previewExit,trip)).body.data.blocked,/Checkout is required but blocked/);
  published.rules[0].student='8';
  const submit=version=>call(submitExit,{payload:JSON.stringify({trip,version,optional:['Mess reduction']})});
  assert.equal((await submit(3)).code,409);
  assert.equal(saved,undefined);
  const pilot=process.env.HOSTEL_EXIT_PILOT_HOSTELS;
  process.env.HOSTEL_EXIT_PILOT_HOSTELS='1,2';
  try{
    assert.equal((await call(listExits)).body.data.ready,false);
    assert.equal((await submit(4)).code,409);
    assert.equal(saved,undefined);
    process.env.HOSTEL_EXIT_PILOT_HOSTELS='2, 3';
    assert.equal((await submit(4)).body.data.id,42);
  }finally{
    if(pilot===undefined)delete process.env.HOSTEL_EXIT_PILOT_HOSTELS;
    else process.env.HOSTEL_EXIT_PILOT_HOSTELS=pilot;
  }
  assert.equal(saved.college,'lapc');
  assert.ok(saved.items.some(i=>i.name==='Checkout'));
  assert.ok(saved.items.some(i=>i.name==='Mess reduction'));
  college='nec';
  delete policies.hostel;
  assert.equal((await call(listExits)).body.data.ready,false);
  assert.equal((await submit(4)).code,409);
});
