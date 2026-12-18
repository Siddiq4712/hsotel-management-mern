import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

export const ExitRequest = sequelize.define('ExitRequest', {
  student_id: { type: DataTypes.INTEGER, allowNull: false },
  hostel_id: { type: DataTypes.INTEGER, allowNull: false },
  college: DataTypes.STRING(20),
  status: { type: DataTypes.STRING(40), allowNull: false },
  trip: { type: DataTypes.JSON, allowNull: false },
  items: DataTypes.JSON,
  version: DataTypes.INTEGER,
  snapshot: DataTypes.JSON,
  history: DataTypes.JSON,
  campusPresence: DataTypes.JSON,
  allowExtension: DataTypes.BOOLEAN,
  cancelledAt: DataTypes.DATE,
}, { tableName:'tbl_exitrequests', indexes:[{ fields:['student_id','hostel_id','status'] }] });

// Older Phase 3 tables predate the student follow-up actions.
export async function ensureExitRequestSchema() {
  const db = sequelize.getQueryInterface();
  const columns = await db.describeTable(ExitRequest.tableName);
  for (const field of ['history', 'allowExtension', 'campusPresence']) {
    if (!columns[field]) {
      await db.addColumn(ExitRequest.tableName, field, {
        type: ExitRequest.rawAttributes[field].type, allowNull: true,
      });
    }
  }
}

export const ExitDocument = sequelize.define('ExitDocument', {
  request_id: { type: DataTypes.INTEGER, allowNull: false, references:{model:ExitRequest,key:'id'} },
  item: { type: DataTypes.STRING(40), allowNull: false },
  name: DataTypes.STRING,
  content: { type: DataTypes.BLOB('medium'), allowNull: false },
}, { tableName:'tbl_exitdocuments', indexes:[{unique:true,fields:['request_id','item']}] });

function linked(name,tableName,fields,keys){
  return sequelize.define(name,{
    request_id:{type:DataTypes.INTEGER,allowNull:false,references:{model:ExitRequest,key:'id'}},
    ...fields,
  },{tableName,indexes:[{unique:true,fields:['request_id',...keys]}]});
}
export const ExitItem=linked('ExitItem','tbl_exitrequestitems',{item:DataTypes.STRING(40),status:DataTypes.STRING(40)},['item']);
export const ExitTask=linked('ExitTask','tbl_exitapprovaltasks',{
  item:DataTypes.STRING(40),role:DataTypes.STRING(40),stage:DataTypes.INTEGER,status:DataTypes.STRING(40),
},['item','role']);
export const ExitEvent=linked('ExitEvent','tbl_exitrequestevents',{position:DataTypes.INTEGER,event:DataTypes.JSON},['position']);
export const ExitArchive=linked('ExitArchive','tbl_exitdocumentversions',{
  item:DataTypes.STRING(40),version:DataTypes.INTEGER,name:DataTypes.STRING,content:DataTypes.BLOB('medium'),
},['item','version']);
