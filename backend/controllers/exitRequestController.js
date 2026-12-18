import { activeCampus, campusSummary, nextPresence } from '../services/campusPresence.js';
import { queueCampusAlert } from '../services/exitNotices.js';
import {enabledFor} from '../services/exitRollout.js';
import {gateClock} from '../../shared/exitGateSchedule.js';
import multer from 'multer';
import { Op } from 'sequelize';
import { Enrollment, Outpass, User, sequelize } from '../models/index.js';
import { queueApproverAlerts, queueTripAlert } from '../services/exitNotices.js';
import { lastHostelEvent, movementStatus, studentMovementCodes } from '../services/exitMovement.js';
import { prepare, state, advance, indexRequest } from '../services/exitApprovals.js';
import { ExitRequest, ExitDocument, ExitArchive } from '../models/exitRequest.js';
import { getHostelWorkflowSettings } from '../services/workflowSettingsService.js';
import { collegeGuide, approvalGuide } from '../../shared/exitGuidance.js';
import { evaluateExit, purposes, requestItems as items } from '../../shared/exitEvaluation.js';

const upload=multer({storage:multer.memoryStorage(), limits:{files:3,fileSize:5*1024*1024,fields:3,fieldSize:16384}})
  .fields(items.map(name=>({name,maxCount:1})));
export function uploadExitFiles(req,res,next) {
  upload(req,res,error=>error?res.status(400).json({message:'Upload one file per item, up to 5 MB each.'}):next());
}
const validFile=file=>file && ['255044462d','89504e470d0a1a0a','ffd8ff'].some(prefix=>file.buffer.subarray(0,8).toString('hex').startsWith(prefix));
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function cleanTrip(raw,draft=false,guide=false){
  const trip={};
  for(const key of guide?['depart','returnAt','purpose']:['depart','returnAt','destination','reason','contact','purpose']){
    const value=raw?.[key];
    if(typeof value!=='string'||value.length>(key==='reason'?1000:200)||(!draft&&!(guide&&key==='purpose')&&!value.trim())) fail('Check the '+key+' field.');
    trip[key]=value.trim();
  }
  if(draft)return trip;
  for(const value of [trip.depart,trip.returnAt]){
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)|| !Number.isFinite(Date.parse(value+'Z')) ||
      new Date(value+'Z').toISOString().slice(0,16)!==value)fail('Enter valid travel dates and times.');
  }
  if(guide)return trip;
  if(!/^\+?[0-9 ()-]{7,20}$/.test(trip.contact)||trip.contact.replace(/\D/g,'').length<7)fail('Enter a valid contact number.');
  return trip;
}
async function context(user,transaction){
  const lock=transaction?transaction.LOCK.UPDATE:undefined;
  const student=await User.findByPk(user.userId,{attributes:['userId','userName','hostel_id','department_name','resident_type'],transaction,lock});
  if(!student?.hostel_id||student.resident_type!=='student')fail('An assigned student hostel is required.',403);
  const owner={student_id:user.userId,hostel_id:student.hostel_id};
  const enrollment=await Enrollment.findOne({where:{...owner,status:['active','suspended']},order:[['id','DESC']],transaction,lock});
  const settings=await getHostelWorkflowSettings(owner.hostel_id,{transaction,lock});
  const policies=settings.configuration.hostel_exit;
  const college=enrollment?.college;
  const policy=policies?.hostel?.policy;
  const pilot=process.env.HOSTEL_EXIT_PILOT_HOSTELS;
  const enabled=(pilot===undefined||pilot.split(',').some(id=>id.trim()===String(owner.hostel_id)))&&
    (policy?.schemaVersion!==2||enabledFor('INTAKE',owner.hostel_id));
  const activeEnrollment=enrollment?.status==='active';
  return {gatePolicy:policies?.hostel?.lastGatePolicy||policy,owner, college, policy, version:settings.revision,studentName:student.userName,
    ready:Boolean(activeEnrollment&&policy&&enabled),
    message:!activeEnrollment?'An active enrolment is required.':
      !enabled?'New unified exit requests are paused for this hostel. Existing requests can still be reviewed.':undefined,
    scope:[settings.hostel_name,college?.toUpperCase()].filter(Boolean).join(' · '),
    purposes:[...new Set([...purposes,...(policy?.categories||[])])],
    student:{id:String(user.userId),dept:enrollment?.department||student.department_name||'',batch:String(enrollment?.erp_batch_year||'')},
  };
}
async function evaluate(ctx,trip,transaction){
  if(!ctx.ready) fail(ctx.message||'A published workflow is required.',409);
  if(!ctx.purposes.includes(trip.purpose))fail('Choose a listed purpose.');
  const start=new Date(trip.depart+'+05:30'), end=new Date(trip.returnAt+'+05:30');
  const student_id=ctx.owner.student_id;
  const active=await ExitRequest.findAll({where:{student_id,status:{[Op.notIn]:['Draft','Cancelled','Rejected']}},attributes:['trip','status','snapshot'],transaction});
  const month=trip.depart.slice(0,7);
  const used=active.filter(row=>row.trip.depart.startsWith(month)).length;
  const range={student_id,from_date:{[Op.lt]:end},to_date:{[Op.gt]:start}};
  const overlap=active.some(row=>!['Completed','Checkout expired'].includes(movementStatus(row))&&row.trip.depart<trip.returnAt&&row.trip.returnAt>trip.depart) ||
    Boolean(await Outpass.count({where:{...range,status:['pending','approved','outside']},transaction}));
  const result=evaluateExit(ctx.policy,{...trip,used,overlap},ctx.student);
  if(result.error)fail(result.error);
  return {...result,version:ctx.version};
}
const handle=action=>async(req,res)=>{
  try {
    res.set?.('Cache-Control','no-store');
    const data=await action(req);
    res.json({success:true,data});
  }catch(error){
    if(!error.status)console.error('Exit request failed',error.name);
    res.status(error.status||500).json({message:error.status?error.message:'Could not process the exit request.'});
  }
};
export const listExits=handle(async req=>{
  const ctx=await context(req.user);
  const rows=await ExitRequest.findAll({where:ctx.owner,order:[['id','DESC']]});
  const latest = rows.map(lastHostelEvent).filter(Boolean).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
  const requests = rows.filter(row=>row.status!=='Draft').map(row=>{
    const { snapshot, campusPresence, ...data } = row.toJSON();
    const status = movementStatus(row);
    let gate;
    if(snapshot?.resolved&&['Ready for checkout','Currently outside','Overdue'].includes(status)){
      try {gate=gateClock(snapshot.liveGate?ctx.gatePolicy:snapshot.policy,Date.now());}
      catch {gate={exit:{mode:'Unavailable'},entry:{mode:'Unavailable'}};}
    }
    return {...data,gate,status,campus:campusSummary(row),interval:activeCampus(row)?.interval,...studentMovementCodes(row,status)};
  });
  return {collegeGuide:ctx.ready?collegeGuide(ctx.policy):undefined,serverTime:Date.now(),version:ctx.version,ready:ctx.ready,message:ctx.message,scope:ctx.scope,purposes:ctx.purposes,studentName:ctx.studentName,
    presence:latest ? (latest.checkpoint==='checkout'?'Outside hostel':'Inside hostel') : 'Unverified',
    draft:rows.find(row=>row.status==='Draft')?.trip, requests};
});
export const verifyCampus=handle(async req=>sequelize.transaction(async transaction=>{
  if(!/^[1-9]\d*$/.test(req.params.id))fail('Invalid request.',400);
  const row=await ExitRequest.findOne({where:{id:req.params.id,student_id:req.user.userId,hostel_id:req.user.hostel_id},
    transaction,lock:transaction.LOCK.UPDATE});
  if(!row)fail('Request unavailable.',404);
  const c=activeCampus(row);
  if(!c)fail('Monitoring ended.',409);
  const fix=req.body||{};
  const prior=row.campusPresence;
  if(fix.probe===true){
    if(!prior?.session||prior.session!==fix.session)fail('Monitoring ended.',409);
    return {campus:campusSummary(row)};
  }
  const presence=nextPresence(row,fix);
  const changed=prior?.state!==presence.state;
  const changes={campusPresence:presence};
  if(changed){
    const action={inside:'Inside campus verified by GPS',outside:'Campus exit detected by GPS',boundary:'Possible campus exit detected',off:'Location turned off'}[presence.state];
    changes.history=[...(row.history||[]),{action,at:new Date(presence.at).toISOString(),actorRole:'Student',
      actorId:row.student_id,item:'Checkout',campus:true}];
  }
  await row.update(changes,{transaction});
  if(changed){
    await indexRequest(row,transaction);
    if(presence.state==='outside'||presence.state==='off')await queueCampusAlert(row,presence,transaction);
  }
  return {campus:campusSummary(row),session:presence.session,
    region:{latitude:c.latitude,longitude:c.longitude,radius:c.radius},interval:c.interval};
}));

export const previewExit=handle(async req=>{
  const ctx=await context(req.user);
  if(!ctx.ready)fail(ctx.message||'A published workflow is required.',409);
  if(req.body?.guide===true){
    const trip=cleanTrip(req.body,false,true);
    if(trip.purpose&&!ctx.purposes.includes(trip.purpose))fail('Choose a listed purpose.');
    return approvalGuide(ctx.policy,trip,ctx.student);
  }
  const trip=cleanTrip(req.body);
  const result=await evaluate(ctx,trip);
  const {resolved,...preview}=result;
  return {...preview,guide:approvalGuide(ctx.policy,trip,ctx.student,result),serverTime:Date.now(),...(resolved&&{gateApproval:resolved.follow?'Follow checkout':'Separate'})};
});
export const saveExitDraft=handle(req=>sequelize.transaction(async transaction=>{
  const ctx=await context(req.user,transaction);
  const where={...ctx.owner,status:'Draft'};
  const trip=cleanTrip(req.body,true);
  const draft=await ExitRequest.findOne({where,transaction});
  if(draft)await draft.update({trip},{transaction});
  else await ExitRequest.create({...where,trip,college:ctx.college},{transaction});
  return {saved:true};
}));
export const submitExit=handle(req=>sequelize.transaction(async transaction=>{
  const ctx=await context(req.user,transaction);
  let payload;
  try {payload=JSON.parse(req.body.payload);}catch{fail('Invalid request details.');}
  const trip=cleanTrip(payload?.trip);
  if(payload.version!==ctx.version)fail('Workflow changed. Return to Trip details and review the requirements again.',409);
  const result=await evaluate(ctx,trip,transaction);
  if(result.blocked)fail(result.blocked,409);
  const selected=result.items.filter(item=>['Required','Automatic'].includes(item.status)||
    (item.status==='Optional'&&Array.isArray(payload.optional)&&payload.optional.includes(item.name)));
  const snapshot={tutorDate:result.tutorDate,tutorRequired:!!result.tutorDate,...(result.resolved&&{resolved:result.resolved,liveGate:enabledFor('LIVE_GATE',ctx.owner.hostel_id)}),policy:ctx.policy,ruleId:result.ruleId,student:ctx.student};
  const entries=prepare(snapshot,selected.map(item=>({...item,requirement:item.status,status:'Pending'})));
  const request=await ExitRequest.create({...ctx.owner,college:ctx.college,status:state(entries),trip,version:ctx.version,
    history:[],allowExtension:ctx.policy.extension,snapshot,items:entries},{transaction});
  await indexRequest(request,transaction);
  for(const item of selected){
    if(!item.document)continue;
    const file=req.files?.[item.name]?.[0];
    if(!validFile(file))
      fail('Upload a PDF, PNG or JPEG for '+item.name+'.');
    await ExitDocument.create({request_id:request.id,item:item.name,name:file.originalname.slice(0,255),content:file.buffer},{transaction});
  }
  await queueTripAlert(request,{category:'decision',setting:'Submitted',eventKey:'submitted',
    subject:'Request submitted · '+request.id,body:'Your hostel exit request is in the review queue.'},transaction);
  await queueApproverAlerts(request,[],transaction);
  await ExitRequest.destroy({where:{...ctx.owner,status:'Draft'},transaction});
  return {id:request.id};
}));
export const cancelExit=handle(req=>sequelize.transaction(async transaction=>{
  const row=await ExitRequest.findOne({where:{id:req.params.id,student_id:req.user.userId,hostel_id:req.user.hostel_id,status:'Pending'},
    transaction,lock:transaction.LOCK.UPDATE});
  if(!row)fail('This request is no longer available for cancellation.',409);
  await row.update({status:'Cancelled',cancelledAt:new Date(),items:prepare(row.snapshot,row.items)},{transaction});
  await indexRequest(row,transaction);
  return {cancelled:true};
}));

export const addExitAction=handle(req=>sequelize.transaction(async transaction=>{
  const row=await ExitRequest.findOne({
    where:{id:req.params.id,student_id:req.user.userId,hostel_id:req.user.hostel_id},
    transaction,lock:transaction.LOCK.UPDATE,
  });
  if(!row)fail('Request not found.',404);
  const {action,item,returnAt}=req.body;
  const note=String(req.body.note||'').trim();
  const history=row.history||[];
  const event={action,at:new Date(),actorRole:'Student',actorId:req.user.userId};
  const changes={};
  if(action==='Document resubmitted'){
    const target=row.items.find(entry=>entry.name===item && entry.status==='Correction required');
    const file=req.files?.[item]?.[0];
    const moved=['Currently outside','Overdue','Completed'].includes(row.status);
    const canCorrect=['Correction required','Ready for checkout','Pending'].includes(row.status)||
      moved&&item==='Mess reduction';
    if(!canCorrect||!target||!validFile(file))fail('A requested PDF, PNG or JPEG is required.');
    const previous=await ExitDocument.findOne({where:{request_id:row.id,item},transaction});
    if(previous)await ExitArchive.create({request_id:row.id,item,version:target.documentVersion||1,name:previous.name,content:previous.content},{transaction});
    event.documentVersion=(target.documentVersion||0)+1;
    await ExitDocument.upsert({request_id:row.id,item,name:file.originalname.slice(0,255),content:file.buffer},{transaction});
    changes.items=row.items.map(entry=>entry===target?advance({...entry,feedback:null,documentVersion:event.documentVersion}):entry);
    changes.status=moved?row.status:state(changes.items);
    event.item=item;
  }else{
    if(!note||note.length>1000)fail('Give a reason of up to 1000 characters.');
    event.note=note;
    if(action==='Extension requested'){
      if(!row.allowExtension||!['Currently outside','Overdue'].includes(row.status))fail('Extension unavailable.');
      cleanTrip({...row.trip,returnAt});
      if(returnAt<=row.trip.returnAt||Date.parse(returnAt+'+05:30')<=Date.now())fail('Choose a later return.');
      event.returnAt=returnAt;
    }else if(action!=='Missing verification reported'||!['Approved','Ready for checkout','Currently outside','Overdue','Completed'].includes(row.status)){
      fail('This action is unavailable.');
    }
    if(history.some(entry=>entry.action===action&&!entry.resolved))fail('Already submitted for review.',409);
  }
  const previous=row.items;
  await row.update({...changes,history:[...history,event]},{transaction});
  await indexRequest(row,transaction);
  if(action==='Document resubmitted')await queueApproverAlerts(row,previous,transaction);
  return {saved:true};
}));
