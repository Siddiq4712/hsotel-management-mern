import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

// Deduplication is separate so existing notification rows and parent APIs stay valid.
export const NotificationDispatch = sequelize.define('NotificationDispatch', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  event_key: { type: DataTypes.STRING(64), allowNull: false },
  notification_id: { type: DataTypes.INTEGER, allowNull: false },
}, { tableName:'tbl_NotificationDispatch', updatedAt:false,
  indexes:[{unique:true,fields:['event_key','user_id']}] });

export const UserDeviceToken = sequelize.define('UserDeviceToken', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'tbl_users', key: 'id' } },
  token: { type: DataTypes.STRING(512), allowNull: false },
  token_hash: { type: DataTypes.STRING(64), allowNull: false },
  platform: { type: DataTypes.ENUM('android', 'ios', 'web'), allowNull: false, defaultValue: 'android' },
  device_id: { type: DataTypes.STRING(128), allowNull: true },
  last_seen_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, {
  tableName: 'tbl_UserDeviceToken',
  timestamps: true,
  indexes: [
    { unique: true, fields: ['token_hash'] },
    { fields: ['user_id'] },
  ],
});
