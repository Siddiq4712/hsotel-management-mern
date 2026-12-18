import { items, roles, checkoutMatrix } from '../../shared/exitEvaluation.js';
import { ExitItem, ExitTask, ExitEvent, ExitRequest } from '../models/exitRequest.js';
import sequelize from '../config/database.js';

const fail=(message,status=409)=>{throw Object.assign(new Error(message),{status});};
export function policyFor(snapshot,name){
  const policy=snapshot?.policy;
  if(!policy)fail('Missing workflow snapshot.');
  if(snapshot.resolved)return snapshot.resolved.plans[name]||fail("Missing saved approval plan.");
  if(!snapshot.ruleId||name==='Mess reduction')return policy;
  return policy.rules.find(r=>r.id===snapshot.ruleId)||fail('Missing saved rule.');
}
export function access(snapshot,name,role){
  if(snapshot?.resolved)return snapshot.resolved.plans[name]?.access[role]||"Hidden";
  let {matrix}=policyFor(snapshot,name);
  if(name==='Checkout' && role==='Tutor' && typeof snapshot.tutorRequired==='boolean')
    matrix=checkoutMatrix(matrix,snapshot.tutorRequired);
  return matrix[roles.indexOf(role)]?.[items.indexOf(name)] || 'Hidden';
}
export function advance(item){
  const remaining=item.tasks.filter(t=>!t.done);
  const stage=Math.min(...remaining.map(t=>t.stage));
  const current=remaining.filter(t=>t.stage===stage).map(t=>t.role);
  return {...item,current,approvers:current.join(' + ')||'No further approval',status:remaining.length?'Pending':'Approved'};
}
export function prepare(snapshot,entries){
  if(!entries?.some(i=>i.name==='Checkout'))fail('Missing checkout.');
  return entries.map(item=>{
    if(item.tasks)return item;
    if(!items.includes(item.name)||!['Pending','Correction required'].includes(item.status))
      fail('Manual review required for this request.');
    const {mode,stages}=policyFor(snapshot,item.name);
    const tasks=stages?stages.flatMap((group,stage)=>group.map(role=>({role,stage,done:false}))):roles.flatMap((role,index)=>access(snapshot,item.name,role)==='Approve'?
      [{role,stage:mode==='Parallel'?0:mode==='Mixed'&&index<2?0:index,done:false}]:[]);
    const prepared=advance({...item,tasks,documentVersion:item.document?1:0});
    return item.status==='Correction required'?{...prepared,status:item.status}:prepared;
  });
}
export function state(entries){
  const mandatory=entries.filter(i=>i.name!=='Mess reduction'&&i.requirement!=='Optional');
  if(mandatory.some(i=>i.status==='Rejected'))return 'Rejected';
  if(entries.some(i=>i.name!=='Mess reduction'&&i.status==='Correction required'))return 'Correction required';
  if(entries.some(i=>i.name!=='Mess reduction'&&i.status==='Pending'))return 'Pending';
  return 'Ready for checkout';
}
export function eligible(row,item,role){
  const active=['Pending','Correction required','Ready for checkout'].includes(row.status) ||
    item.name==='Mess reduction'&&['Currently outside','Overdue','Completed'].includes(row.status);
  return active&&
    item.status==='Pending'&&item.current?.includes(role)&&access(row.snapshot,item.name,role)==='Approve';
}
export function decide(row,actor,{action,selected,note='',due='',revision}){
  if(!['Approved','Rejected','Correction'].includes(action)||!Array.isArray(selected)||!selected.length||
    new Set(selected).size!==selected.length||typeof note!=='string'||note.length>1000||
    (action!=='Approved'&&!note.trim())|| (due&&!/^\d{4}-\d{2}-\d{2}$/.test(due)))fail('Check your selection and remarks.',400);
  const history=[...(row.history||[])];
  if(revision!==history.length||selected.some(name=>!row.items.some(i=>i.name===name&&eligible(row,i,actor.role))))
    fail('The request changed. Check the latest decision and time in the timeline.');
  const at=new Date().toISOString();
  const entries=row.items.map(item=>{
    if(!selected.includes(item.name))return item;
    history.push({at,actorId:actor.id,actorName:actor.name,actorRole:actor.role,item:item.name,
      action:action==='Correction'?'Correction required':action,note:note.trim(),due:action==='Correction'?due:'',
      documentVersion:item.documentVersion});
    if(action!=='Approved')return {...item,status:action==='Rejected'?'Rejected':'Correction required',feedback:note.trim()};
    return advance({...item,tasks:item.tasks.map(t=>t.role===actor.role?{...t,done:true}:t)});
  });
  const status=['Currently outside','Overdue','Completed'].includes(row.status)?row.status:state(entries);
  return {history,items:entries,status};
}

export function checkoutDecision(row, actor, action, note, revision) {
  const checkout = row.items.find(item => item.name === 'Checkout');
  if (row.status !== 'Ready for checkout') {
    return decide(row, actor, { action, selected:['Checkout'], note, revision });
  }
  if (action === 'Approved') return {};
  if (revision !== (row.history?.length || 0)) fail('The request changed. Review it again.');
  if (typeof note !== 'string' || !note.trim() || note.length > 1000) fail('Enter a rejection reason.',400);
  const event = { item:'Checkout', action:'Rejected', at:new Date().toISOString(), note:note.trim(),
    actorRole:actor.role, actorId:actor.id, actorName:actor.name, documentVersion:checkout.documentVersion };
  return { status:'Rejected', items:row.items.map(item=>item===checkout?
    {...item,status:'Rejected',feedback:note.trim()}:item), history:[...(row.history||[]),event] };
}

// The locked request is the aggregate. Update queue indexes and append audit records in the same transaction.
export async function indexRequest(row,transaction){
  const options={transaction};
  const closed=['Cancelled','Rejected'].includes(row.status);
  for(const item of row.items){
    const key={request_id:row.id,item:item.name};
    await ExitItem.upsert({...key,status:closed&&item.status==='Pending'?'Closed':item.status},options);
    for(const task of item.tasks){
      const status=task.done?'Approved':item.status==='Rejected'?'Rejected':closed?'Closed':
        item.status==='Correction required'?'Paused':item.current.includes(task.role)?'Pending':'Waiting';
      await ExitTask.upsert({...key,role:task.role,stage:task.stage,status},options);
    }
  }
  const events=[{action:'Submitted',at:row.createdAt,actorId:row.student_id,actorRole:'Student'},...(row.history||[])];
  if(row.cancelledAt)events.push({action:'Cancelled',at:row.cancelledAt,actorId:row.student_id,actorRole:'Student'});
  const offset=await ExitEvent.count({where:{request_id:row.id},transaction});
  if(offset<events.length)await ExitEvent.bulkCreate(events.slice(offset).map((event,i)=>({request_id:row.id,position:offset+i,event})),options);
}
const migratable=['Pending','Correction required'];
export async function migratePending({id,transaction:outerTransaction}={}){
  const rows=await ExitRequest.findAll({
    where:{status:migratable,...(id===undefined?{}:{id})},
    attributes:['id','items'],transaction:outerTransaction,
  });
  let migrated=0;
  for(const candidate of rows){
    if(candidate.items?.length&&candidate.items.every(i=>Array.isArray(i.tasks)))continue;
    const migrate=async transaction=>{
      const row=await ExitRequest.findByPk(candidate.id,{transaction,lock:transaction.LOCK.UPDATE});
      if(!migratable.includes(row?.status)||row.items?.length&&row.items.every(i=>Array.isArray(i.tasks)))return;
      const entries=prepare(row.snapshot,row.items);
      await row.update({items:entries,status:state(entries)},{transaction});
      await indexRequest(row,transaction);
      migrated++;
    };
    if(outerTransaction)await migrate(outerTransaction);
    else await sequelize.transaction(migrate);
  }
  return migrated;
}
