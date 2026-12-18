import { campusSummary } from '../services/campusPresence.js';
import {gateClock} from '../../shared/exitGateSchedule.js';
import express from 'express';
import { auth } from '../middleware/auth.js';
import { Enrollment, Hostel, HostelRoom, HostelWorkflowSettings, RoomAllotment, User, sequelize } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import { queueTripAlert } from '../services/exitNotices.js';
import { access, advance, checkoutDecision, eligible, indexRequest, state } from '../services/exitApprovals.js';
import { can } from '../../shared/permissions.js';
import { checkpointPolicy, checkpointKind, checkpoints, mayVerify, movementHistory, lastHostelEvent, checkoutReviewStates,
  checkoutWindowError, gateStatus, movementStatus, recordMovement, verifyTripCode, currentHostelCount } from '../services/exitMovement.js';

const router = express.Router();
router.use(auth);
const fail = (message,status=404) => { throw Object.assign(new Error(message),{status}); };

async function scope(req) {
  const role = req.staffWorkspace?.role || req.user.role;
  if (!['warden','security'].includes(role)) fail('Movement verification requires an assigned Warden or Security workspace.',403);
  const hostels = new Map();
  if (role === 'warden') {
    const id = req.staffWorkspace?.hostel?.id ?? req.user.hostel_id;
    if (Number.isInteger(id) && id > 0) hostels.set(id,null);
  } else {
    const settings = await HostelWorkflowSettings.findAll({attributes:['hostel_id','configuration']});
    for (const row of settings) {
      const assignment = row.configuration?.hostel_exit?.hostel?.policy?.officers?.[req.user.userId];
      if (['Hostel Security','College Gate Security','Both'].includes(assignment)) hostels.set(row.hostel_id,assignment);
    }
  }
  return { hostels, role, id:req.user.userId, name:req.user.userName,
    canApprove:role==='warden'&&(req.user.role==='admin'||can(req.screenPermissions?.grants,role,'exit-approvals','approve')) };
}

function handle(fn) {
  return async (req,res)=>{
    res.set('Cache-Control','no-store');
    try { await fn(req,res,await scope(req)); }
    catch(error) {
      if (!error.status) console.error('Exit movement:',error.name);
      res.status(error.status || 500).json({message:error.status ? error.message : 'Could not load or verify this trip.'});
    }
  };
}
const actorFor = (scope,row) => ({...scope,assignment:scope.hostels.get(row.hostel_id)});
const allowed = (row,actor) => Object.keys(checkpoints).filter(key=>mayVerify(row,actor,key));
function requestId(value) {
  const code=String(value || '').trim();
  const qr=/^(HX1|GX1)\.([1-9]\d*)\.[A-Za-z0-9_-]{43}$/.exec(code);
  const manual=/^(?:EX-)?([1-9]\d*)$/i.exec(code);
  const id=Number(qr?.[2] || manual?.[1]);
  if (!Number.isSafeInteger(id)) fail('Enter a valid QR or request ID.',400);
  return {id,method:qr?'QR':'Manual lookup',kind:qr?.[1]==='GX1'?'gate':qr?'hostel':null,code};
}
const summary = (row,kind)=>({
  id:row.id, hostelId:row.hostel_id, depart:row.trip.depart, returnAt:row.trip.returnAt,
  status:kind==='gate'?gateStatus(row):movementStatus(row),
  lastEvent:(kind==='gate'?movementHistory(row).findLast(event=>checkpointKind(event.checkpoint)==='gate'):
    lastHostelEvent(row))?.at,
  needsReview:movementHistory(row).some(event=>event.missing?.length),
});

function checkLookup(row,lookup,scope) {
  if (!row || !scope.hostels.has(row.hostel_id) || !checkoutReviewStates.includes(row.status))
    fail('No matching trip is available in your assigned hostel.');
  if (lookup.method==='QR' && !verifyTripCode(row,lookup.code,lookup.kind)) fail('The QR is invalid.');
  const actor=actorFor(scope,row);
  if(!allowed(row,actor).some(key=>!lookup.kind||checkpointKind(key)===lookup.kind))
    fail('This QR is unavailable at your checkpoint.',403);
  return actor;
}

const decisionActor = actor => ({...actor,role:'Warden'});
function canReviewCheckout(row,actor) {
  return actor.role==='warden' && (row.status==='Ready for checkout' ||
    (actor.canApprove&&row.items.some(item=>item.name==='Checkout'&&eligible(row,item,'Warden'))));
}

function checkoutBlocker(row, reviewCheckout) {
  if (movementHistory(row).some(event=>event.checkpoint==='checkout')||row.status==='Rejected') return;
  if (row.status!=='Ready for checkout') {
    if (!reviewCheckout||state(row.items.map(item=>item.name==='Checkout'?
      advance({...item,tasks:item.tasks.map(task=>task.role==='Warden'?{...task,done:true}:task)}):item))!=='Ready for checkout')
      return 'Complete the remaining approvals before checkout.';
  }
  return checkoutWindowError(row);
}

async function generalGates(scope){
  const ids=[...scope.hostels].filter(([,value])=>['Both','College Gate Security'].includes(value)).map(([id])=>id);
  if(!ids.length)return [];
  const settings=await HostelWorkflowSettings.findAll({where:{hostel_id:ids}});
  return settings.flatMap(s=>{
    const entry=s.configuration.hostel_exit?.hostel;
    const p=entry?.lastGatePolicy||entry?.policy;
    return p?.schemaVersion===2?[{hostelId:s.hostel_id,revision:s.revision,lookupRequired:true,...gateClock(p,Date.now())}]:[];
  });
}
router.get('/gate-status',handle(async(req,res,scope)=>{
  const gates=await generalGates(scope);
  const hostels=gates.length?await Hostel.findAll({where:{id:gates.map(g=>g.hostelId)},attributes:['id','name']}):[];
  res.json({data:gates.map(g=>({...g,name:hostels.find(h=>h.id===g.hostelId)?.name})),serverTime:Date.now()});
}));
async function attachClock(row,scope,lookup,transaction){
  if(!row)return;
  if((scope.role==='security'&&transaction)||(row.snapshot?.liveGate&&lookup.kind!=='hostel')){
    const settings=await HostelWorkflowSettings.findByPk(row.hostel_id,{transaction,lock:transaction?.LOCK.UPDATE});
    const entry=settings?.configuration?.hostel_exit?.hostel;
    if(scope.role==='security'){
      const assignment=entry?.policy?.officers?.[scope.id];
      if(!assignment||assignment==='Unassigned')fail('Assignment changed.',403);
      scope.hostels.set(row.hostel_id,assignment);
    }
    if(row.snapshot?.liveGate&&lookup.kind!=='hostel'){
      const p=entry?.lastGatePolicy||entry?.policy;
      if(p?.schemaVersion!==2)fail('Gate verification unavailable.',503);
      row.clock=gateClock(p,Date.now());
      row.gateRevision=settings.revision;
    }
  }
  if(row.snapshot?.resolved&&lookup.kind!=='hostel'){
    row.clock??=gateClock(row.snapshot.policy,Date.now());
    row.gateRevision??=row.version;
    const {exit,entry}=row.clock;
    row.gateDecision=JSON.stringify([row.gateRevision,exit,entry]);
  }
}
router.get('/',handle(async (req,res,scope)=>{
  const ids=[...scope.hostels.keys()];
  const [hostels,rows]=await Promise.all([
    Hostel.findAll({where:{id:ids},attributes:['id','name']}),
    ExitRequest.findAll({where:{hostel_id:ids,status:checkoutReviewStates},order:[['id','DESC']]}),
  ]);
  const people=await User.findAll({where:{userId:[...new Set(rows.filter(row=>scope.role==='warden'||!row.snapshot?.resolved).map(row=>row.student_id))]},attributes:['userId','userName','roll_number']});
  const identities=new Map(people.map(user=>[user.userId,{student:user.userName,roll:user.roll_number}]));
  const gates=await generalGates(scope);
  const data=rows.flatMap(row=>{
    if(row.snapshot?.liveGate)row.clock=gates.find(g=>g.hostelId===row.hostel_id);
    const keys=allowed(row,actorFor(scope,row));
    return keys.length?[{...(scope.role==='warden'?{campus:campusSummary(row)}:{}),...summary(row,keys.some(key=>checkpointKind(key)==='gate')?'gate':'hostel'),...(scope.role==='warden'||!row.snapshot?.resolved?identities.get(row.student_id):{})}]:[];
  });
  const residents=scope.role==='warden' ? await Enrollment.findAll({
    where:{hostel_id:ids,status:'active'},attributes:['hostel_id','student_id'],raw:true,
  }) : [];
  res.json({gates,data,hostels,role:scope.role,hostelSecurity:[...scope.hostels.values()].some(value=>['Both','Hostel Security'].includes(value)),
    currentCount:scope.role==='warden'?currentHostelCount(residents,rows):undefined});
}));

router.post('/lookup',handle(async (req,res,scope)=>{
  const lookup=requestId(req.body?.code);
  const row=await ExitRequest.findOne({where:{id:lookup.id,hostel_id:[...scope.hostels.keys()]}});
  await attachClock(row,scope,lookup);
  const actor=checkLookup(row,lookup,scope);
  const policy=checkpointPolicy(row);
  const history=movementHistory(row);
  const keys=allowed(row,actor).filter(key=>!lookup.kind||checkpointKind(key)===lookup.kind);
  const requiresQr = lookup.method==='Manual lookup' &&
    (actor.role==='warden'||policy.method==='QR'||keys.every(key=>checkpointKind(key)==='gate'));
  const reviewCheckout=lookup.kind==='hostel'&&keys.includes('checkout')&&canReviewCheckout(row,actor);
  const blocker=keys.includes('checkout')?checkoutBlocker(row,reviewCheckout):undefined;
  const kind=lookup.kind||(keys.every(key=>checkpointKind(key)==='gate')?'gate':'hostel');
  const next=requiresQr ? [] : keys.filter(key=>{
    if (history.some(event=>event.checkpoint===key)) return false;
    if (key==='checkout') return !blocker&&(row.status==='Ready for checkout'||reviewCheckout);
    if (key==='checkin') return lookup.method==='Manual lookup'&&['Currently outside','Overdue'].includes(row.status);
    if (gateStatus(row)==='Awaiting approved campus departure') return false;
    return lookup.kind==='gate'&&row.status!=='Rejected'&&
      (key!=='campusExit'||gateStatus(row)==='Ready at college gate');
  });
  const [student,room]=await Promise.all([
    User.findByPk(row.student_id,{attributes:['userName','roll_number','profile_picture']}),
    RoomAllotment.findOne({where:{student_id:row.student_id,is_active:true},
      include:[{model:HostelRoom,where:{hostel_id:row.hostel_id},attributes:['room_number']}]})
  ]);
  res.json({data:{...summary(row,kind),student:student?.userName,photo:student?.profile_picture,roll:student?.roll_number,trip:row.trip,
    room:room?.HostelRoom?.room_number,dept:row.snapshot?.student?.dept,
    campus:scope.role==='warden'?campusSummary(row):undefined,clock:row.clock,gateDecision:row.gateDecision,method:lookup.method,requiresQr,history,next,reviewCheckout,blocker,revision:row.history?.length||0,
    items:actor.role==='warden'?row.items.filter(item=>item.name==='Checkout'||
      ['View','Notify','Approve'].includes(access(row.snapshot,item.name,'Warden')))
      .map(({name,status,current})=>({name,status,current})):[],
    disabled:[['exit','campusExit'],['entry','campusReturn']]
      .filter(([key])=>policy[key]==='Disabled').map(([,key])=>key)}});
}));

router.post('/verify',handle(async (req,res,scope)=>{
  const lookup=requestId(req.body?.code);
  const where={id:lookup.id,hostel_id:[...scope.hostels.keys()]};
  let identity;
  const result=await sequelize.transaction(async transaction=>{
    const candidate=await ExitRequest.findOne({where,attributes:['student_id'],transaction});
    if(!candidate)fail('No matching trip is available in your assigned hostel.');
    const student=await User.findByPk(candidate.student_id,{transaction,lock:transaction.LOCK.UPDATE,attributes:['userId','userName','roll_number','profile_picture']});
    identity={student:student?.userName,roll:student?.roll_number,photo:student?.profile_picture};
    const row=await ExitRequest.findOne({where,transaction,lock:transaction.LOCK.UPDATE});
    await attachClock(row,scope,lookup,transaction);
    if(row?.gateDecision&&lookup.kind==='gate'&&verifyTripCode(row,lookup.code,'gate')&&checkpointKind(req.body.checkpoint)==='gate'&&
      req.body.gateDecision!==row.gateDecision&&!movementHistory(row).some(event=>event.checkpoint===req.body.checkpoint))
      fail('Gate requirements changed. Review the updated requirement and confirm again.',409);
    const actor=checkLookup(row,lookup,scope);
    const {checkpoint,decision,note,revision}=req.body;
    if(!Object.hasOwn(checkpoints,checkpoint))fail('Unknown checkpoint.',400);
    if(lookup.kind && checkpointKind(checkpoint)!==lookup.kind)fail('Scan the QR for this checkpoint.',400);
    if(checkpointKind(checkpoint)==='gate'&&row.status==='Rejected')fail('This college gate pass is closed.',409);
    const movement=movementHistory(row);
    let changes={};
    if (decision!==undefined && decision!=='Rejected') fail('Unknown checkout decision.',400);
    if (decision==='Rejected') {
      if(checkpoint!=='checkout'||lookup.kind!=='hostel'||!mayVerify(row,actor,'checkout'))
        fail('Scan the hostel QR to reject checkout.',403);
      if(row.status==='Rejected'&&row.history?.some(event=>event.action==='Rejected'&&event.item==='Checkout'))
        return {rejected:true,duplicate:true};
      if(!canReviewCheckout(row,actor))fail('Checkout is unavailable for rejection.',409);
      changes=checkoutDecision(row,decisionActor(actor),'Rejected',note,revision);
      await row.update(changes,{transaction});
      await indexRequest(row,transaction);
      await queueTripAlert(row,{setting:'Declined',category:'decision',eventKey:'decision:'+row.history.length,
        subject:'Checkout declined · '+row.id,body:'Open Exit Requests to review the reason.'},transaction);
      return {rejected:true,duplicate:false};
    }
    if(checkpoint==='checkout'&&row.status!=='Ready for checkout'&&!movement.some(event=>event.checkpoint==='checkout')){
      if(lookup.kind!=='hostel'||!canReviewCheckout(row,actor))fail('This request is awaiting approval.',409);
      changes=checkoutDecision(row,decisionActor(actor),'Approved','',revision);
      if(changes.status!=='Ready for checkout')fail('Complete the remaining approvals before checkout.',409);
    }
    const result=recordMovement({...row.get({plain:true}),clock:row.clock,gateRevision:row.gateRevision,...changes},actor,{checkpoint,method:lookup.method,kind:lookup.kind},row.clock?.serverTime??Date.now());
    if (result.duplicate) return result;
    if (result.event.checkpoint==='checkout') {
      const outside=await ExitRequest.findOne({
        where:{student_id:row.student_id,status:['Currently outside','Overdue']},transaction,lock:transaction.LOCK.UPDATE,
      });
      if(outside)fail('This student already has a verified checkout.',409);
    }
    if(['campusExit','checkin'].includes(checkpoint))changes.campusPresence=null;
    await row.update({...changes,status:result.status,history:result.history},{transaction});
    await indexRequest(row,transaction);
    await queueTripAlert(row,{setting:result.event.action,category:result.event.checkpoint==='checkout'||result.event.checkpoint==='campusExit'?'checkout':'checkin',
      eventKey:'movement:'+result.event.checkpoint,subject:result.event.action+' verified · '+row.id,
      body:'Open Exit Requests to see the recorded time and verifier.'},transaction);
    return {event:result.event,duplicate:false};
  });
  res.json({data:{...result,...identity}});
}));
export default router;
