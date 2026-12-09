import sequelize from '../config/database.js';
import { QueryTypes } from 'sequelize';
import { ensureWorkflowSchema } from '../services/workflowSchema.js';

export async function up() {
  const transaction = await sequelize.transaction();
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS tbl_HostelWorkflowSettings (
        hostel_id INT PRIMARY KEY,
        configuration JSON NOT NULL,
        revision INT NOT NULL DEFAULT 1,
        updated_by INT NULL,
        createdAt DATETIME NOT NULL,
        updatedAt DATETIME NOT NULL,
        FOREIGN KEY (hostel_id) REFERENCES tbl_Hostel(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `, { type: QueryTypes.RAW, transaction });

    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS tbl_WorkflowApprovalSteps (
        id INT AUTO_INCREMENT PRIMARY KEY,
        entity_type ENUM('outpass', 'leave', 'reduction') NOT NULL,
        entity_id INT NOT NULL,
        hostel_id INT NOT NULL,
        student_id INT NOT NULL,
        stage ENUM('parent', 'tutor', 'warden', 'admin') NOT NULL,
        stage_order INT NOT NULL DEFAULT 1,
        status ENUM('pending', 'approved', 'rejected', 'skipped_override') NOT NULL DEFAULT 'pending',
        actor_id INT NULL,
        actor_name VARCHAR(255) NULL,
        actor_email VARCHAR(255) NULL,
        decision_channel ENUM('portal', 'email_link', 'override', 'system') NULL,
        remarks TEXT NULL,
        token_jti VARCHAR(64) NULL,
        decided_at DATETIME NULL,
        createdAt DATETIME NOT NULL,
        updatedAt DATETIME NOT NULL,
        UNIQUE KEY uniq_workflow_step_entity_stage (entity_type, entity_id, stage),
        KEY idx_workflow_step_hostel_stage (hostel_id, stage, status),
        KEY idx_workflow_step_student_entity (student_id, entity_type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `, { type: QueryTypes.RAW, transaction });

    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS tbl_WorkflowSettingsChanges (
        id INT AUTO_INCREMENT PRIMARY KEY,
        hostel_id INT NOT NULL,
        actor_id INT NOT NULL,
        actor_name VARCHAR(255) NOT NULL,
        revision INT NOT NULL,
        configuration JSON NOT NULL,
        createdAt DATETIME NOT NULL,
        updatedAt DATETIME NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `, { type: QueryTypes.RAW, transaction });

    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
  await ensureWorkflowSchema(sequelize);
}

export async function down() {
  const transaction = await sequelize.transaction();
  try {
    await sequelize.query(`DROP TABLE IF EXISTS tbl_WorkflowSettingsChanges;`, { type: QueryTypes.RAW, transaction });
    await sequelize.query(`DROP TABLE IF EXISTS tbl_WorkflowApprovalSteps;`, { type: QueryTypes.RAW, transaction });
    await sequelize.query(`DROP TABLE IF EXISTS tbl_HostelWorkflowSettings;`, { type: QueryTypes.RAW, transaction });
    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}
