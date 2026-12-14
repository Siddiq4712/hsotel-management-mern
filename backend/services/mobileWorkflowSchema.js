import { DataTypes } from 'sequelize';


const table = 'tbl_inappnotification';
export async function ensureMobileWorkflowSchema(sequelize) {
  const db = sequelize.getQueryInterface();
  const columns = await db.describeTable(table);
  for (const [name,length] of [['link_type',32],['link_id',64]]) {
    if (!columns[name]) await db.addColumn(table,name,{type:DataTypes.STRING(length),allowNull:true});
  }
  if (!columns.exit_notice_id) await db.addColumn(table,'exit_notice_id',{type:DataTypes.INTEGER,allowNull:true});

}
