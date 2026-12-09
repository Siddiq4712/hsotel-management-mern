import { QueryTypes } from 'sequelize';
import sequelize from '../config/database.js';

export async function up() {
  const transaction = await sequelize.transaction();
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS tbl_UserDeviceToken (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        token VARCHAR(512) NOT NULL,
        token_hash VARCHAR(64) NOT NULL,
        platform ENUM('android', 'ios', 'web') NOT NULL DEFAULT 'android',
        device_id VARCHAR(128) NULL,
        last_seen_at DATETIME NOT NULL,
        createdAt DATETIME NOT NULL,
        updatedAt DATETIME NOT NULL,
        UNIQUE KEY uniq_user_device_token_hash (token_hash),
        KEY idx_user_device_token_user (user_id),
        FOREIGN KEY (user_id) REFERENCES tbl_users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `, { type: QueryTypes.RAW, transaction });

    await transaction.commit();
    console.log('✓ Created tbl_UserDeviceToken table.');
  } catch (error) {
    await transaction.rollback();
    console.error('✗ Migration failed:', error.message);
    throw error;
  }
}

export async function down() {
  const transaction = await sequelize.transaction();
  try {
    await sequelize.query(`DROP TABLE IF EXISTS tbl_UserDeviceToken;`, { type: QueryTypes.RAW, transaction });
    await transaction.commit();
    console.log('✓ Dropped tbl_UserDeviceToken table.');
  } catch (error) {
    await transaction.rollback();
    console.error('✗ Migration rollback failed:', error.message);
  }
}
