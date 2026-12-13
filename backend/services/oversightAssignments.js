import { DataTypes, Op, col, fn, where } from 'sequelize';
import sequelize from '../config/database.js';
import { Enrollment, Hostel, Role, Session, User } from '../models/index.js';
import { OVERSIGHT_COLLEGES, OVERSIGHT_ROLES } from '../../shared/roles.js';

export async function ensureOversightSchema() {
  const query = sequelize.getQueryInterface();
  const table = User.getTableName();
  const columns = await query.describeTable(table);
  if (!columns.oversight_scope) {
    try {
      await query.addColumn(table, 'oversight_scope', { type: DataTypes.JSON, allowNull: true });
    } catch (error) {
      if (error.original?.code !== 'ER_DUP_FIELDNAME') throw error;
    }
  }
  for (const roleName of ['Principal', 'Associate Warden']) {
    const names = [roleName.toLowerCase(), roleName.toLowerCase().replace(' ', '_')];
    if (!await Role.findOne({ where: where(fn('LOWER', col('roleName')), { [Op.in]: names }) })) {
      await Role.findOrCreate({ where: { roleName }, defaults: { status: 'Active' } });
    }
  }
}

export async function oversightCollegeMap(hostelIds, batches) {
  const result = new Map(hostelIds.map(id => [id, new Set()]));
  if (!hostelIds.length) return result;
  const where = { hostel_id: { [Op.in]: hostelIds } };
  const attributes = ['hostel_id', 'college'];
  const [sessions, enrollments] = await Promise.all([
    batches ?? Session.findAll({ where: { ...where, is_active: true }, attributes, raw: true }),
    Enrollment.findAll({ where: { ...where, status: { [Op.in]: ['active', 'suspended'] } },
      attributes, group: attributes, raw: true }),
  ]);
  for (const row of [...sessions, ...enrollments]) {
    if (OVERSIGHT_COLLEGES.includes(row.college)) result.get(row.hostel_id)?.add(row.college);
  }
  return result;
}

export async function validateOversightAssignment(role, input) {
  if (!OVERSIGHT_ROLES.includes(role)) return null;
  const collegeList = input?.colleges;
  if (!Array.isArray(collegeList) || !collegeList.length || collegeList.some(college => !OVERSIGHT_COLLEGES.includes(college))) {
    throw Object.assign(new Error('Choose NEC, LAPC, or both where applicable.'), { status: 400 });
  }
  const colleges = [...new Set(collegeList)];
  if (role === 'principal') return { colleges, hostelIds: [] };
  if (colleges.length !== 1) throw Object.assign(new Error('Choose one college for the Associate Warden.'), { status: 400 });
  const hostelList = input?.hostelIds;
  if (!Array.isArray(hostelList) || !hostelList.length || hostelList.some(id => !Number.isSafeInteger(id) || id < 1)) {
    throw Object.assign(new Error('Choose one or more active hostels.'), { status: 400 });
  }
  const hostelIds = [...new Set(hostelList)];
  const count = await Hostel.count({ where: { id: { [Op.in]: hostelIds }, is_active: true } });
  if (count !== hostelIds.length) throw Object.assign(new Error('Choose only active hostels.'), { status: 400 });
  const eligible = await oversightCollegeMap(hostelIds);
  if (hostelIds.some(id => !eligible.get(id).has(colleges[0]))) {
    throw Object.assign(new Error('Choose hostels with a current enrollment or active batch for the selected college.'), { status: 400 });
  }
  return { colleges, hostelIds };
}
