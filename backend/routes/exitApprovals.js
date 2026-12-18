import { campusSummary } from '../services/campusPresence.js';
import { movementStatus } from '../services/exitMovement.js';
import express from 'express';
import { Op } from 'sequelize';
import { auth } from '../middleware/auth.js';
import { Hostel, User, HostelRoom, RoomAllotment, ParentStudent, sequelize } from '../models/index.js';
import { ExitRequest, ExitDocument } from '../models/exitRequest.js';
import { queueExitNotice } from '../services/exitNotices.js';
import { tutorMailEnabled } from '../services/exitMailConfig.js';
import { activeCheckout, mailStatus, resendTutorMail, recordDecision } from '../services/exitTutorMail.js';
import { access, eligible, indexRequest } from '../services/exitApprovals.js';
import { resolveAssignedStudents, verifyTutorOwnsStudent } from '../controllers/tutorController.js';
import { ROLE_LABELS, can } from '../../shared/permissions.js';
import { OVERSIGHT_COLLEGES } from '../../shared/roles.js';

const router=express.Router();
router.use(auth);
async function getScope(req, role) {
  if (role === 'admin') return {};
  if (role === 'principal') {
    const assigned = req.user.oversight_scope?.colleges;
    const colleges = Array.isArray(assigned)
      ? OVERSIGHT_COLLEGES.filter(college => assigned.includes(college))
      : [];
    return { college: colleges };
  }
  if (role === 'parent') {
    const links = await ParentStudent.findAll({
      where: { parent_id: req.user.userId }, attributes: ['student_id'],
    });
    return { student_id: links.map(link => link.student_id) };
  }
  if (role === 'tutor') {
    const students = await resolveAssignedStudents(req.user);
    return { student_id: students.map(student => student.userId) };
  }
  const ids = role === 'associate_warden' ? req.user.oversight_scope?.hostelIds :
    role === 'warden' ? [req.staffWorkspace?.hostel?.id ?? req.user.hostel_id] : [];
  const hostelIds = Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : [];
  return hostelIds.length ? { hostel_id: hostelIds } : null;
}

async function hasCurrentAssignment(req, row, actor, transaction) {
  if (actor.role === 'Parent') {
    const link = await ParentStudent.findOne({
      where: { parent_id: req.user.userId, student_id: row.student_id },
      transaction, lock: transaction?.LOCK.UPDATE,
    });
    return Boolean(link);
  }
  if (actor.role !== 'Tutor') return true;
  const student = await User.findByPk(row.student_id, {
    attributes: ['userId', 'roll_number', 'status'], transaction,
  });
  return Boolean(student?.status && await verifyTutorOwnsStudent(req.user, student));
}

function handle(fn){
  return async(req,res)=>{
    try{
      const role=req.staffWorkspace?.role||req.user.role;
      const scope = await getScope(req, role);
      if (!scope) return res.status(403).json({message:'Exit Approvals is unavailable in this workspace.'});
      const grants = req.screenPermissions?.grants;
      const capability = role === 'parent' ? ['parent-portal', 'edit'] :
        role === 'tutor' ? ['tutor-portal', 'approve'] : ['exit-approvals', 'approve'];
      const actor = { id:req.user.userId, name:req.user.userName, role:ROLE_LABELS[role],
        approve:req.user.role==='admin'||can(grants,role,...capability) };
      const where = {...scope, status:{[Op.ne]:'Draft'}};
      if(req.params.id){
        if(!/^[1-9]\d*$/.test(req.params.id))return res.sendStatus(404);
        where.id=Number(req.params.id);
      }
      await fn(req,res,actor,where);
    }catch(error){
      if(!error.status)console.error('Exit approval failed',error.name);
      res.status(error.status||500).json({message:error.status?error.message:'Could not process this approval.'});
    }
  };
}
function visible(row,role){
  return row.items.filter(i=>['View','Notify','Approve'].includes(access(row.snapshot,i.name,role)));
}
router.get('/',handle(async(req,res,actor,where)=>{
  const rows=(await ExitRequest.findAll({where,order:[['id','DESC']]})).filter(r=>visible(r,actor.role).length);
  const ids=where.student_id ?? [...new Set(rows.map(r=>r.student_id))];
  const [users,hostels,rooms,files]=await Promise.all([
    User.findAll({where:{userId:ids},attributes:['userId','userName','roll_number']}),
    Hostel.findAll({where:{id:where.hostel_id ?? [...new Set(rows.map(row=>row.hostel_id))]},attributes:['id','name']}),
    RoomAllotment.findAll({where:{student_id:ids,is_active:true},include:[{model:HostelRoom,attributes:['room_number','hostel_id']}]}),
    ExitDocument.findAll({where:{request_id:rows.map(r=>r.id)},attributes:['request_id','item','name']}),
  ]);
  const data=rows.map(row=>{
    const student=users.find(u=>u.userId===row.student_id);
    const name=student?.userName||'Unavailable';
    const list=visible(row,actor.role);
    const items=list.map(item=>{
      const emailOnly=actor.role==='Tutor' && item.name==='Checkout' && tutorMailEnabled();
      const mine=!emailOnly&&actor.approve&&eligible(row,item,actor.role);
      const status=mine?'Pending':item.status==='Pending'?
        (['Rejected','Cancelled'].includes(row.status)?'Closed':'Awaiting '+item.current?.join(' + ')):item.status;
      const stages=row.snapshot.resolved?.plans[item.name]?.stages;
      const stage=stages?.findIndex(group=>group.some(role=>item.current?.includes(role)));
      const nextStage=stage>=0&&item.status==='Pending'?stages[stage+1]:undefined;
      return {title:item.name,status,canDecide:mine,nextStage,file:files.find(f=>f.request_id===row.id&&f.item===item.name)?.name};
    });
    const showCampus=['Warden','Principal','Associate Warden','Admin'].includes(actor.role)&&list.some(i=>i.name==='Checkout');
    const submitted=+row.createdAt;
    const events=[{title:'Submitted',actor:name,at:submitted},...(row.history||[])
      .filter(e=>(!e.campus||showCampus)&&(!e.noticeId||['Admin','Warden','Associate Warden'].includes(actor.role))&&
        (!e.item||list.some(i=>i.name===e.item)))
      .map(e=>({title:e.action,actor:[e.actorName,e.actorRole,e.channel==='email'?'Email':''].filter(Boolean).join(' · ')||'Student',
        at:Date.parse(e.at),items:e.item?[e.item]:[],note:e.note,due:e.due,
        documents:e.documentVersion?['Document v'+e.documentVersion]:[]}))];
    if(row.cancelledAt)events.push({title:'Cancelled',actor:name,at:+row.cancelledAt});
    const tutorMail=actor.approve && ['Admin','Warden','Associate Warden'].includes(actor.role)
      && list.some(i=>i.name==='Checkout') && activeCheckout(row) ? mailStatus(row) : undefined;
    return {tutorMail,id:row.id,studentId:row.student_id,college:row.college?.toUpperCase(),name,roll:student?.roll_number||'—',dept:row.snapshot.student.dept||'—',
      batch:row.snapshot.student.batch||'—',hostel:hostels.find(h=>h.id===row.hostel_id)?.name,
      room:rooms.find(a=>a.student_id===row.student_id&&a.HostelRoom?.hostel_id===row.hostel_id)?.HostelRoom.room_number||'—',
      submitted,start:Date.parse(row.trip.depart+'+05:30'),trip:row.trip,items,events,revision:row.history?.length||0,
      campus:showCampus?campusSummary(row):undefined,status:row.status==='Correction required'?'Correction':movementStatus(row)};
  });
  const students = actor.role === 'Parent' ? users.map(user => ({
    id: user.userId, name: user.userName, roll: user.roll_number,
  })) : [];
  const colleges = Array.isArray(where.college) ? where.college.map(college=>college.toUpperCase()) : [];
  res.json({data,tutorEmail:tutorMailEnabled(),canSendNotice:actor.approve&&['Admin','Warden','Associate Warden'].includes(actor.role),role:actor.role,hostels:hostels.map(h=>h.name),students,colleges});
}));
router.get('/:id/document',handle(async(req,res,actor,where)=>{
  const row=await ExitRequest.findOne({where});
  const item=visibleItem(row,actor.role,req.query.item);
  if(!item || !await hasCurrentAssignment(req,row,actor))return res.sendStatus(404);
  const file=await ExitDocument.findOne({where:{request_id:row.id,item:item.name}});
  if(!file)return res.sendStatus(404);
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).attachment(file.name).type('application/octet-stream').send(file.content);
}));
function visibleItem(row,role,name){
  return row&&visible(row,role).find(item=>item.name===name);
}
router.post('/:id/decision',handle(async(req,res,actor,where)=>{
  if(actor.role==='Tutor'&&tutorMailEnabled()&&req.body?.selected?.includes?.('Checkout'))
    return res.status(403).json({message:'Use the latest checkout email to confirm your decision.'});
  if(!actor.approve || (actor.role==='Parent' && req.body?.action==='Correction'))return res.sendStatus(403);
  await sequelize.transaction(async transaction=>{
    const row=await ExitRequest.findOne({where,transaction,lock:transaction.LOCK.UPDATE});
    if(!row||!visible(row,actor.role).length||!await hasCurrentAssignment(req,row,actor,transaction))throw Object.assign(Error('Request unavailable.'),{status:404});
    await recordDecision(row,actor,req.body,transaction);
  });
  res.json({success:true});
}));
router.post('/:id/resend-tutor',handle(async(req,res,actor,where)=>{
  if(!actor.approve||!['Admin','Warden','Associate Warden'].includes(actor.role))return res.sendStatus(403);
  await sequelize.transaction(async transaction=>{
    const row=await ExitRequest.findOne({where,transaction,lock:transaction.LOCK.UPDATE});
    if(!visibleItem(row,actor.role,'Checkout'))throw Object.assign(Error('Request unavailable.'),{status:404});
    await resendTutorMail(row,actor,transaction);
  });
  res.status(202).json({success:true});
}));
router.post('/:id/notice',handle(async(req,res,actor,where)=>{
  if (!actor.approve || !['Admin','Warden','Associate Warden'].includes(actor.role))return res.sendStatus(403);
  const {subject,note}=req.body||{};
  if(typeof subject!=='string'||!subject.trim()||subject.length>140||
    typeof note!=='string'||!note.trim()||note.length>1000)return res.status(400).json({message:'Enter a subject and message.'});
  await sequelize.transaction(async transaction=>{
    const row=await ExitRequest.findOne({where,transaction,lock:transaction.LOCK.UPDATE});
    if(!row||!visible(row,actor.role).length)throw Object.assign(Error('Request unavailable.'),{status:404});
    const scheduled_at=new Date();
    const notice=await queueExitNotice({sender_id:actor.id,sender_name:actor.name,request_id:row.id,
      subject:subject.trim(),body:note.trim(),scheduled_at,priority:'normal',category:'general'},[row.student_id],transaction);
    await row.update({history:[...(row.history||[]),{
      action:'Notice sent',at:scheduled_at,actorId:actor.id,actorRole:actor.role,actorName:actor.name,
      noticeId:notice.id,note:subject.trim(),
    }]},{transaction});
    if(row.items.every(item=>Array.isArray(item.tasks)))await indexRequest(row,transaction);
  });
  res.status(201).json({success:true});
}));
export default router;
