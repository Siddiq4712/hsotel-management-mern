import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { InAppNotification, ParentStudent, Role, User } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import { ExitNotice, ExitNoticeRecipient, ExitNoticeDelivery, ExitNoticePreference } from '../models/exitNotices.js';
import { defaultNoticePreferences, noticeChannels } from '../../shared/exitNoticePreferences.js';
import { ROLE_LABELS } from '../../shared/permissions.js';
import { normalizeRole } from '../../shared/roles.js';
import { isFcmEnabled, sendPushToUsers } from './fcmService.js';
import { sendWorkflowAlertEmail } from './workflowEmailService.js';
import { resolveStudentTutor } from './workflowEngine.js';
import { movementStatus } from './exitMovement.js';

const day = 86400000;
const offset = 19800000;
export const emailEnabled = () => Boolean(process.env.SMTP_USER && process.env.SMTP_PASSWORD);

export function deliveryTime(scheduledAt, frequency) {
  const start = +scheduledAt;
  if (frequency === 'immediate') return new Date(start);
  const local = new Date(start+offset);
  const morning = Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate(),9)-offset;
  if (frequency === 'daily') return new Date(start<=morning ? morning : morning+day);
  const nextMonday = morning + ((8-local.getUTCDay())%7)*day;
  return new Date(start<=nextMonday ? nextMonday : nextMonday+7*day);
}

export async function queueExitNotice(data, userIds, transaction) {
  const ids=[...new Set(userIds)].filter(Number.isSafeInteger);
  if (!ids.length) return null;
  const notice=await ExitNotice.create(data,{transaction});
  const preferences=await ExitNoticePreference.findAll({where:{user_id:ids},transaction});
  const byId=new Map(preferences.map(row=>[row.user_id,row.preferences]));
  const deliveries=[];
  for(const userId of ids){
    const group=(byId.get(userId)||defaultNoticePreferences)[data.category];
    for(const channel of noticeChannels){
      if(group[channel]==='off')continue;
      deliveries.push({notice_id:notice.id,user_id:userId,channel,due_at:deliveryTime(data.scheduled_at,group[channel])});
    }
  }
  await ExitNoticeRecipient.bulkCreate(ids.map(user_id=>({notice_id:notice.id,user_id})),{transaction});
  if(deliveries.length)await ExitNoticeDelivery.bulkCreate(deliveries,{transaction});
  return notice;
}

export async function queueTripAlert(row, { category, setting, subject, body, userIds, eventKey }, transaction) {
  if (!row.snapshot?.policy?.events?.includes(setting)) return;
  const key='exit:'+row.id+':'+eventKey;
  if(await ExitNotice.findOne({where:{event_key:key},attributes:['id'],transaction}))return;
  return queueExitNotice({
    request_id:row.id,event_key:key,category,subject,body,priority:'normal',scheduled_at:new Date(),
  },userIds || [row.student_id],transaction);
}

export async function queueApproverAlerts(row, previous, transaction) {
  if (!row.snapshot?.policy?.events?.includes('Approval required') ||
      !['Pending','Correction required','Ready for checkout','Currently outside','Overdue','Completed'].includes(row.status)) return;
  const reopened = row.items.filter(item => item.status==='Pending');
  const newRoles = new Set(reopened.flatMap(item => {
    const former=previous.find(entry=>entry.name===item.name && entry.status==='Pending');
    return (item.current||[]).filter(role=>!former?.current?.includes(role));
  }));
  if(!newRoles.size)return;
  const roleRows=await Role.findAll({attributes:['roleId','roleName'],transaction});
  const scope=await User.findAll({
    where:{status:true,roleId:roleRows.filter(role=>newRoles.has(ROLE_LABELS[normalizeRole(role.roleName)]))
      .map(role=>role.roleId)}, attributes:['userId','hostel_id','oversight_scope','userMail','verified_email','roleId'],transaction,
  });
  const roleById=new Map(roleRows.map(role=>[role.roleId,normalizeRole(role.roleName)]));
  const parents=newRoles.has('Parent')?await ParentStudent.findAll({
    where:{student_id:row.student_id},attributes:['parent_id'],transaction,
  }):[];
  let tutorEmail;
  if(newRoles.has('Tutor')){
    try{
      const student=await User.findByPk(row.student_id,{attributes:['roll_number','resident_type'],transaction});
      tutorEmail=(await resolveStudentTutor(student))?.email?.trim().toLowerCase();
    }catch{console.warn('Exit notice: IMS tutor assignment lookup unavailable.');}
  }
  const recipients=scope.filter(user=>{
    switch(roleById.get(user.roleId)){
      case 'admin': return true;
      case 'warden': return user.hostel_id===row.hostel_id;
      case 'associate_warden': return user.oversight_scope?.hostelIds?.includes(row.hostel_id);
      case 'principal': return user.oversight_scope?.colleges?.includes(row.college);
      case 'parent': return parents.some(link=>link.parent_id===user.userId);
      case 'tutor': return tutorEmail && String(user.userMail||user.verified_email).trim().toLowerCase()===tutorEmail;
      default: return false;
    }
  }).map(user=>user.userId);
  await queueTripAlert(row,{category:'approval',setting:'Approval required',
    subject:'Approval needed · EX-'+row.id,body:'Review the assigned applications in Exit Approvals.',
    userIds:recipients,eventKey:'approval:'+row.history?.length},transaction);
}

async function queueOverdueNotices() {
  const outside=await ExitRequest.findAll({where:{status:['Currently outside','Overdue']}});
  for(const trip of outside){
    if(movementStatus(trip)!=='Overdue'||!trip.snapshot?.policy?.events?.includes('Overdue'))continue;
    await sequelize.transaction(async transaction=>{
      const row=await ExitRequest.findByPk(trip.id,{transaction,lock:transaction.LOCK.UPDATE});
      if(row&&movementStatus(row)==='Overdue')await queueTripAlert(row,{
        category:'overdue',setting:'Overdue',subject:'Return overdue · EX-'+row.id,
        body:'Your verified hostel return is overdue. Contact the hostel if your plans have changed.',
        eventKey:'overdue',
      },transaction);
    });
  }
}

let working=false;
export async function processExitNoticeDeliveries() {
  if(working)return;
  working=true;
  try{
    await queueOverdueNotices().catch(error=>console.error('Exit overdue notice:',error.name));
    const now=new Date();
    await ExitNoticeDelivery.update({state:'unconfirmed'},{
      where:{state:'sending',updatedAt:{[Op.lt]:new Date(+now-30*60000)}},
    });
    const entries=await ExitNoticeDelivery.findAll({where:{state:'pending',due_at:{[Op.lte]:now}},
      order:[['due_at','ASC'],['id','ASC']],limit:100});
    for(const entry of entries)await deliver(entry).catch(error=>console.error('Exit notice delivery:',error.name));
  }finally{working=false;}
}

async function deliver(entry) {
  const notification=await sequelize.transaction(async transaction=>{
    const row=await ExitNoticeDelivery.findByPk(entry.id,{transaction,lock:transaction.LOCK.UPDATE});
    if(row.state!=='pending')return null;
    const [notice,user,preference]=await Promise.all([
      ExitNotice.findByPk(row.notice_id,{transaction,attributes:{exclude:['file_content']}}),
      User.findByPk(row.user_id,{attributes:['status','userMail','verified_email'],transaction}),
      ExitNoticePreference.findByPk(row.user_id,{transaction}),
    ]);
    const off=!notice||!user?.status||(notice.expires_at&&+notice.expires_at<=Date.now())||
      (preference?.preferences||defaultNoticePreferences)[notice.category]?.[row.channel]==='off';
    if(off){await row.update({state:'skipped'},{transaction});return null;}
    const title=notice.subject;
    const link=notice.request_id && !notice.file_name
      ? {link_type:'exit_request',link_id:String(notice.request_id)}
      : {link_type:'exit_notice',link_id:String(notice.id)};
    const message='Open this update in the hostel app.';
    if(row.channel==='inApp'){
      await InAppNotification.create({...link,exit_notice_id:notice.id,user_id:row.user_id,title,message,type:'notice',status:'unread'},{transaction});
      await row.update({state:'delivered'},{transaction});
      return null;
    }
    await row.update({state:'sending'},{transaction});
    return {...link,title,message,to:user.verified_email||user.userMail};
  });
  if(!notification)return;
  let state='skipped';
  try{
    if(entry.channel==='push'&&isFcmEnabled()){
      const result=await sendPushToUsers([{userId:entry.user_id,title:notification.title,message:notification.message,type:'notice',link_type:notification.link_type,link_id:notification.link_id}]);
      state=result.sent?'delivered':result.failed?'failed':'skipped';
    }
    if(entry.channel==='email'&&emailEnabled()&&notification.to){
      const result=await sendWorkflowAlertEmail({to:notification.to,subject:notification.title,
        heading:notification.title,bodyLines:[notification.message]});
      state=result?.success?'delivered':'failed';
    }
  }catch{state='failed';}
  await ExitNoticeDelivery.update({state},{where:{id:entry.id,state:'sending'}});
}
