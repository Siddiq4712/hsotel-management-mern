import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

export const GoogleLoginGrant = sequelize.define('GoogleLoginGrant', {
  code_hash: { type: DataTypes.STRING(64), primaryKey: true },
  challenge: { type: DataTypes.STRING(64), allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  credential: { type: DataTypes.STRING(64), allowNull: false },
  expires_at: { type: DataTypes.DATE, allowNull: false },
}, { tableName: 'tbl_GoogleLoginGrant', timestamps: false, indexes: [{ fields: ['expires_at'] }] });
