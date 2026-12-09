import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';
import { User } from './index.js';

export const ParentPhoneAccount = sequelize.define('ParentPhoneAccount', {
  student_id: {
    type: DataTypes.INTEGER, primaryKey: true,
    references: { model: 'tbl_users', key: 'id' }, onDelete: 'CASCADE',
  },
  guardian_key: { type: DataTypes.STRING(40), primaryKey: true },
  parent_id: {
    type: DataTypes.INTEGER, allowNull: true, unique: true,
    references: { model: 'tbl_users', key: 'id' }, onDelete: 'SET NULL',
  },
}, { tableName: 'tbl_ParentPhoneAccount', timestamps: false });

User.hasOne(ParentPhoneAccount, { as: 'PhoneLoginAccount', foreignKey: 'parent_id', constraints: false });

export const GuardianLoginOverride = sequelize.define('GuardianLoginOverride', {
  student_id: {
    type: DataTypes.INTEGER, primaryKey: true,
    references: { model: 'tbl_users', key: 'id' }, onDelete: 'CASCADE',
  },
  relation_id: { type: DataTypes.STRING(32), primaryKey: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  phone: { type: DataTypes.STRING(10), allowNull: false },
  enabled: { type: DataTypes.BOOLEAN, allowNull: false },
  updated_by: { type: DataTypes.INTEGER, allowNull: false },
}, { tableName: 'tbl_GuardianLoginOverride' });
