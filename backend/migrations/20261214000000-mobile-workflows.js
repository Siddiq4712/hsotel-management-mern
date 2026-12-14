import { ComplaintEvent, sequelize } from '../models/index.js';
import { ensureMobileWorkflowSchema } from '../services/mobileWorkflowSchema.js';

const table='tbl_inappnotification';
export async function up() {
  await ensureMobileWorkflowSchema(sequelize);
  await ComplaintEvent.sync();
}

export async function down() {
  const db = sequelize.getQueryInterface();
  await db.dropTable('tbl_complaint_events');
  await db.removeColumn(table,'exit_notice_id');
  await db.removeColumn(table,'link_type');
  await db.removeColumn(table,'link_id');
}
export default { up, down };
