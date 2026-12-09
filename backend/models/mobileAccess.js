import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

export const StaffAttendanceGrant = sequelize.define('StaffAttendanceGrant', {
  user_id: { type: DataTypes.INTEGER, primaryKey: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  granted_by: { type: DataTypes.INTEGER, allowNull: false },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  revoked_at: { type: DataTypes.DATE, allowNull: true },
}, { tableName: 'tbl_Staff_Attendance_Grant', timestamps: true });

export const GuestMobileAccount = sequelize.define('GuestMobileAccount', {
  guest_id: { type: DataTypes.INTEGER, primaryKey: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
}, { tableName: 'tbl_Guest_Mobile_Account', timestamps: true });
