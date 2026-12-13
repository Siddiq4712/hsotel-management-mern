import sequelize from '../config/database.js';
import { ensureOversightSchema as up } from '../services/oversightAssignments.js';

export async function down() {
  await sequelize.getQueryInterface().removeColumn('tbl_users', 'oversight_scope');
}

export { up };
export default { up, down };
