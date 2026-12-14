import express from 'express';
import { createHash } from 'node:crypto';
import multer from 'multer';
import { Op } from 'sequelize';
import { auth } from '../middleware/auth.js';
import { InAppNotification, Enrollment, Hostel, ParentStudent, Role, User, sequelize } from '../models/index.js';
import { ExitNotice, ExitNoticeRecipient, ExitNoticeDelivery, ExitNoticePreference } from '../models/exitNotices.js';
import { emailEnabled, queueExitNotice } from '../services/exitNotices.js';
import { isFcmEnabled } from '../services/fcmService.js';
import { can } from '../../shared/permissions.js';
import { normalizeRole, OVERSIGHT_COLLEGES } from '../../shared/roles.js';
import { defaultNoticePreferences, validateNoticePreferences } from '../../shared/exitNoticePreferences.js';

const router=express.Router();
router.use(auth);
const targetRoles=['student','parent','warden','mess','security'];
const publicAttributes={exclude:['file_content','event_key']};
const audienceKey=ids=>createHash('sha256').update([...ids].sort((a,b)=>a-b).join(',')).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const handle=fn=>async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{await fn(req,res);}
  catch(error){
    if(!error.status)console.error('Exit notices:',error.name);
    res.status(error.status||500).json({message:error.status?error.message:'Unable to complete this notice action.'});
  }
};

async function authorizedHostels(req,write=false){
  const role=req.staffWorkspace?.role || req.user.role;
  if(!['admin','warden','associate_warden'].includes(role)||
    req.user.role!=='admin'&&!can(req.screenPermissions?.grants,role,'exit-approvals',write?'approve':'view')){
    fail('You cannot send notices from this workspace.',403);
  }
  const where={is_active:true};
  if(role==='warden')where.id=req.staffWorkspace?.hostel?.id ?? req.user.hostel_id ?? 0;
  if(role==='associate_warden')where.id=(req.user.oversight_scope?.hostelIds||[]).filter(Number.isSafeInteger);
  return Hostel.findAll({where,attributes:['id','name'],order:[['name','ASC']]});
}
function parseAudience(value={}){
  if(!Array.isArray(value.hostelIds)||!value.hostelIds.length||!value.hostelIds.every(Number.isSafeInteger)||
    !Array.isArray(value.roles)||!value.roles.length||!value.roles.every(role=>targetRoles.includes(role))) {
    fail('Select hostels and recipient roles.');
  }
  const {college,department,batch,roll}=value;
  if(college&&!OVERSIGHT_COLLEGES.includes(college))fail('Select a valid college.');
  if([department,batch,roll].some(value=>value&&(typeof value!=='string'||value.length>120)))fail('Check the recipient filters.');
  if ((college||department||batch||roll)&&value.roles.some(role=>!['student','parent'].includes(role)))
    fail('College, department, batch and roll filters apply to students and linked parents.');
  return {hostelIds:[...new Set(value.hostelIds)],roles:[...new Set(value.roles)],college,department,batch,roll};
}
async function recipients(req,value,transaction){
  const audience=parseAudience(value);
  const allowed=await authorizedHostels(req,true);
  if(audience.hostelIds.some(id=>!allowed.some(hostel=>hostel.id===id)))fail('The recipient scope includes an unauthorized hostel.',403);
  const {hostelIds,roles,college,department,batch,roll}=audience;
  const ids=[];
  if(roles.includes('student')||roles.includes('parent')){
    const where={hostel_id:hostelIds,status:'active'};
    if(college)where.college=college;
    if(department)where.department=department.trim();
    if(batch){if(!/^\d{4}$/.test(batch))fail('Enter a four-digit batch year.');where.erp_batch_year=Number(batch);}
    if(roll)where.roll_number=roll.trim();
    const residents=await Enrollment.findAll({where,attributes:['student_id'],transaction});
    const studentIds=residents.map(row=>row.student_id);
    if(roles.includes('student'))ids.push(...studentIds);
    if(roles.includes('parent')){
      const links=await ParentStudent.findAll({where:{student_id:studentIds},attributes:['parent_id'],transaction});
      ids.push(...links.map(link=>link.parent_id));
    }
  }
  const staff=roles.filter(role=>!['student','parent'].includes(role));
  if(staff.length){
    const roleRows=await Role.findAll({attributes:['roleId','roleName'],transaction});
    const users=await User.findAll({where:{hostel_id:hostelIds,status:true,
      roleId:roleRows.filter(row=>staff.includes(normalizeRole(row.roleName))).map(row=>row.roleId)},
      attributes:['userId'],transaction});
    ids.push(...users.map(user=>user.userId));
  }
  const active=await User.findAll({where:{userId:[...new Set(ids)],status:true},attributes:['userId'],transaction});
  return active.map(user=>user.userId);
}
function parseDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))fail('Use a valid date and time in IST.');
  const date=new Date(value+'+05:30');
  if(!Number.isFinite(+date)||new Date(+date+19800000).toISOString().slice(0,16)!==value)fail('Use a valid date and time in IST.');
  return date;
}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,fields:1}}).single('attachment');
router.get('/scope',handle(async(req,res)=>res.json({data:await authorizedHostels(req)})));
router.post('/preview',handle(async(req,res)=>{
  const ids=await recipients(req,req.body?.audience);
  res.json({data:{count:ids.length,key:audienceKey(ids)}});
}));
router.post('/',(req,res,next)=>upload(req,res,error=>error?
  res.status(400).json({message:'Upload one attachment, up to 5 MB.'}):next()),handle(async(req,res)=>{
  let payload;
  try{payload=JSON.parse(req.body?.payload);}catch{fail('Invalid notice.');}
  const subject=String(payload.subject||'').trim();
  const body=String(payload.body||'').trim();
  if(!subject||subject.length>140||!body||body.length>4000)fail('Enter a subject and message within the character limits.');
  if(!['normal','urgent'].includes(payload.priority))fail('Choose a priority.');
  if(!['general','academics','mess'].includes(payload.category))fail('Choose a notice category.');
  if(!Number.isInteger(payload.confirmedCount)||payload.confirmedCount<1)fail('Confirm the recipient count before sending.');
  const now=new Date();
  const scheduled_at=payload.schedule?parseDate(payload.schedule):now;
  const expires_at=payload.expiry?parseDate(payload.expiry):null;
  if(expires_at&&+expires_at<=Math.max(+now,+scheduled_at))fail('Expiry must be after delivery.');
  if(req.file&&!['255044462d','89504e470d0a1a0a','ffd8ff'].some(prefix=>
    req.file.buffer.subarray(0,8).toString('hex').startsWith(prefix)))fail('Attach a PDF, PNG or JPEG.');
  const result=await sequelize.transaction(async transaction=>{
    const ids=await recipients(req,payload.audience,transaction);
    if(ids.length!==payload.confirmedCount||audienceKey(ids)!==payload.confirmedKey)
      fail('The recipient list changed. Check the audience again.',409);
    const saved=await queueExitNotice({subject,body,priority:payload.priority,category:payload.category,scheduled_at,expires_at,
      sender_id:req.user.userId,sender_name:req.user.userName,
      file_name:req.file?.originalname?.slice(0,255),file_content:req.file?.buffer},ids,transaction);
    return {id:saved.id,count:ids.length};
  });
  res.status(201).json({data:result});
}));
router.get('/sent',handle(async(req,res)=>{
  await authorizedHostels(req);
  const rows=await ExitNotice.findAll({where:{sender_id:req.user.userId},attributes:publicAttributes,order:[['id','DESC']],limit:50});
  const ids=rows.map(row=>row.id);
  const [targets,deliveries]=await Promise.all([
    ExitNoticeRecipient.findAll({where:{notice_id:ids},attributes:['notice_id','read_at']}),
    ExitNoticeDelivery.findAll({where:{notice_id:ids},attributes:['notice_id','user_id','state']}),
  ]);
  res.json({data:rows.map(row=>({...row.toJSON(),
    recipients:targets.filter(target=>target.notice_id===row.id).length,
    read:targets.filter(target=>target.notice_id===row.id&&target.read_at).length,
    delivered:new Set(deliveries.filter(entry=>entry.notice_id===row.id&&entry.state==='delivered').map(entry=>entry.user_id)).size,
  }))});
}));
function available(){
  const now=new Date();
  return {scheduled_at:{[Op.lte]:now},[Op.or]:[{expires_at:null},{expires_at:{[Op.gt]:now}}]};
}
router.get('/',handle(async(req,res)=>{
  const data=await ExitNoticeRecipient.findAll({where:{user_id:req.user.userId},
    include:[{model:ExitNotice,as:'notice',where:available(),attributes:publicAttributes}],
    order:[[{model:ExitNotice,as:'notice'},'scheduled_at','DESC']],limit:100});
  res.json({data});
}));
async function ownedNotice(req,attachment=false){
  const row=await ExitNoticeRecipient.findOne({where:{notice_id:req.params.id,user_id:req.user.userId},
    include:[{model:ExitNotice,as:'notice',where:available(),...(attachment?{}:{attributes:publicAttributes})}]});
  if(!row)fail('This notice is unavailable.',404);
  return row;
}
router.get('/:id/detail',handle(async(req,res)=>{
  const row=await ownedNotice(req);
  res.json({data:row});
}));
router.patch('/:id/read',handle(async(req,res)=>{
  const row=await ownedNotice(req);
  await sequelize.transaction(async transaction=>{
    if(!row.read_at)await row.update({read_at:new Date()},{transaction});
    await InAppNotification.update({status:'read'},{where:{user_id:req.user.userId,exit_notice_id:row.notice_id,status:'unread'},transaction});
  });
  res.json({data:{readAt:row.read_at}});
}));
router.get('/:id/attachment',handle(async(req,res)=>{
  const {notice}=await ownedNotice(req,true);
  if(!notice.file_content)fail('No attachment is available.',404);
  res.set('X-Content-Type-Options','nosniff').attachment(notice.file_name).type('application/octet-stream').send(notice.file_content);
}));
router.get('/preferences',handle(async(req,res)=>{
  const row=await ExitNoticePreference.findByPk(req.user.userId);
  res.json({data:row?.preferences||defaultNoticePreferences,channels:{inApp:true,email:emailEnabled(),push:isFcmEnabled()}});
}));
router.put('/preferences',handle(async(req,res)=>{
  let preferences;
  try{preferences=validateNoticePreferences(req.body);}catch(error){fail(error.message);}
  await ExitNoticePreference.upsert({user_id:req.user.userId,preferences});
  res.json({data:preferences});
}));
export default router;
