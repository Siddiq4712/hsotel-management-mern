import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

export const ExitNotice = sequelize.define('ExitNotice', {
  sender_id: DataTypes.INTEGER,
  sender_name: DataTypes.STRING,
  request_id: DataTypes.INTEGER,
  event_key: { type:DataTypes.STRING(160), unique:true },
  category: { type:DataTypes.STRING(30), allowNull:false },
  subject: { type:DataTypes.STRING(140), allowNull:false },
  body: { type:DataTypes.TEXT, allowNull:false },
  priority: { type:DataTypes.STRING(20), allowNull:false },
  scheduled_at: { type:DataTypes.DATE, allowNull:false },
  expires_at: DataTypes.DATE,
  file_name: DataTypes.STRING,
  file_content: DataTypes.BLOB('medium'),
}, { tableName:'tbl_exit_notices' });

export const ExitNoticeRecipient = sequelize.define('ExitNoticeRecipient', {
  notice_id: { type:DataTypes.INTEGER, allowNull:false, references:{model:ExitNotice,key:'id'} },
  user_id: { type:DataTypes.INTEGER, allowNull:false },
  read_at: DataTypes.DATE,
}, { tableName:'tbl_exit_notice_recipients', indexes:[{unique:true,fields:['notice_id','user_id']},{fields:['user_id']}] });
ExitNoticeRecipient.belongsTo(ExitNotice,{foreignKey:'notice_id',as:'notice'});
ExitNotice.hasMany(ExitNoticeRecipient,{foreignKey:'notice_id',as:'recipients'});

export const ExitNoticeDelivery = sequelize.define('ExitNoticeDelivery', {
  notice_id: { type:DataTypes.INTEGER, allowNull:false },
  user_id: { type:DataTypes.INTEGER, allowNull:false },
  channel: { type:DataTypes.STRING(10), allowNull:false },
  state: { type:DataTypes.STRING(20), allowNull:false, defaultValue:'pending' },
  due_at: { type:DataTypes.DATE, allowNull:false },
}, { tableName:'tbl_exit_notice_deliveries', indexes:[
  {unique:true,fields:['notice_id','user_id','channel']},{fields:['state','due_at']},
] });

export const ExitNoticePreference = sequelize.define('ExitNoticePreference', {
  user_id: { type:DataTypes.INTEGER,primaryKey:true },
  preferences: { type:DataTypes.JSON,allowNull:false },
}, { tableName:'tbl_exit_notice_preferences' });
