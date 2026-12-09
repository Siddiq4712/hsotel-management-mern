import { Op } from 'sequelize';
import { InAppNotification } from '../models/index.js';
import { isFcmEnabled, registerDeviceToken, unregisterDeviceToken } from '../services/fcmService.js';

export async function listNotifications(req,res) {
  try {
    const page=Math.max(1,Number.parseInt(req.query.page,10)||1);
    const pageSize=Math.min(50,Math.max(1,Number.parseInt(req.query.pageSize,10)||20));
    if(req.query.status && !['all','unread','read'].includes(req.query.status))return res.status(400).json({message:'Choose all, unread, or read notifications.'});
    const owner={user_id:req.user.userId};
    const where={...owner,...(req.query.status && req.query.status!=='all'?{status:req.query.status}:{})};
    const [result,unreadCount,latestId]=await Promise.all([
      InAppNotification.findAndCountAll({where,order:[['id','DESC']],limit:pageSize,offset:(page-1)*pageSize}),
      InAppNotification.count({where:{...owner,status:'unread'}}),
      InAppNotification.max('id',{where:owner}),
    ]);
    res.json({success:true,data:result.rows,total:result.count,unreadCount,latestId:latestId||0,page,pageSize});
  }catch(error){console.error('Notification list failed:',error.message);res.status(500).json({message:'Unable to load notifications. Please try again.'});}
}
export async function readNotification(req,res) {
  try {
    const id=Number(req.params.id);
    if(!Number.isInteger(id)||id<=0)return res.status(400).json({message:'Invalid notification.'});
    const row=await InAppNotification.findOne({where:{id,user_id:req.user.userId}});
    if(!row)return res.status(404).json({message:'Notification not found.'});
    if(row.status!=='read')await row.update({status:'read'});
    res.json({success:true,data:row});
  }catch(error){console.error('Notification read failed:',error.message);res.status(500).json({message:'Unable to mark this notification as read.'});}
}
export async function readAllNotifications(req,res) {
  try {
    const throughId=req.body.throughId===undefined?await InAppNotification.max('id',{where:{user_id:req.user.userId}}):Number(req.body.throughId);
    if(throughId!==null && (!Number.isInteger(throughId)||throughId<0))return res.status(400).json({message:'Invalid notification cutoff.'});
    const [updated]=await InAppNotification.update({status:'read'}, {where:{user_id:req.user.userId,status:'unread',id:{[Op.lte]:throughId||0}}});
    res.json({success:true,updated});
  }catch(error){console.error('Notification read-all failed:',error.message);res.status(500).json({message:'Unable to mark notifications as read.'});}
}

export async function getPushStatus(req, res) {
  res.json({ success: true, enabled: isFcmEnabled() });
}

export async function saveDeviceToken(req, res) {
  try {
    const { token, platform, deviceId } = req.body || {};
    const record = await registerDeviceToken({
      userId: req.user.userId,
      token,
      platform,
      deviceId,
    });
    res.json({
      success: true,
      enabled: isFcmEnabled(),
      data: { id: record.id, platform: record.platform, last_seen_at: record.last_seen_at },
    });
  } catch (error) {
    const status = error.status || 500;
    console.error('Device token registration failed:', error.message);
    res.status(status).json({ message: status === 400 ? error.message : 'Unable to register device token.' });
  }
}

export async function removeDeviceToken(req, res) {
  try {
    const token = req.body?.token || req.query?.token;
    const removed = await unregisterDeviceToken({ userId: req.user.userId, token });
    res.json({ success: true, removed });
  } catch (error) {
    console.error('Device token removal failed:', error.message);
    res.status(500).json({ message: 'Unable to remove device token.' });
  }
}
