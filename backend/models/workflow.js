import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

export const HostelWorkflowSettings = sequelize.define('HostelWorkflowSettings', {
  hostel_id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    allowNull: false,
    references: { model: 'tbl_Hostel', key: 'id' },
  },
  configuration: { type: DataTypes.JSON, allowNull: false },
  revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  updated_by: { type: DataTypes.INTEGER, allowNull: true },
}, { tableName: 'tbl_HostelWorkflowSettings', timestamps: true });

export const WorkflowApprovalStep = sequelize.define('WorkflowApprovalStep', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  entity_type: { type: DataTypes.ENUM('outpass', 'leave', 'reduction'), allowNull: false },
  entity_id: { type: DataTypes.INTEGER, allowNull: false },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  student_id: { type: DataTypes.INTEGER, allowNull: false },
  stage: { type: DataTypes.ENUM('parent', 'tutor', 'warden', 'admin'), allowNull: false },
  stage_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  status: {
    type: DataTypes.ENUM('pending', 'approved', 'rejected', 'skipped_override'),
    allowNull: false,
    defaultValue: 'pending',
  },
  actor_id: { type: DataTypes.INTEGER, allowNull: true },
  actor_name: { type: DataTypes.STRING(255), allowNull: true },
  actor_email: { type: DataTypes.STRING(255), allowNull: true },
  decision_channel: { type: DataTypes.ENUM('portal', 'email_link', 'override', 'system'), allowNull: true },
  remarks: { type: DataTypes.TEXT, allowNull: true },
  token_jti: { type: DataTypes.STRING(64), allowNull: true },
  decided_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'tbl_WorkflowApprovalSteps',
  timestamps: true,
  indexes: [
    { name: 'uniq_workflow_step_entity_stage', unique: true, fields: ['entity_type', 'entity_id', 'stage'] },
    { name: 'idx_workflow_step_hostel_stage', fields: ['hostel_id', 'stage', 'status'] },
    { name: 'idx_workflow_step_student_entity', fields: ['student_id', 'entity_type'] },
  ],
});

export const WorkflowSettingsChange = sequelize.define('WorkflowSettingsChange', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  actor_id: { type: DataTypes.INTEGER, allowNull: false },
  actor_name: { type: DataTypes.STRING(255), allowNull: false },
  revision: { type: DataTypes.INTEGER, allowNull: false },
  configuration: { type: DataTypes.JSON, allowNull: false },
}, { tableName: 'tbl_WorkflowSettingsChanges', timestamps: true });
