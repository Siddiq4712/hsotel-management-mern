import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import { normalizeDepartment } from '../../shared/roomAllocationRules.js';
import { normalizeEmail, passwordError, validEmail } from './passwordSecurity.js';

export async function createStaffResident({ input, hostelId, models, transaction }) {
  const userName = String(input.userName ?? '').trim();
  const staffCode = String(input.roll_number ?? '').trim();
  const email = normalizeEmail(input.email);
  const department = normalizeDepartment(input.department);
  const passwordProblem = passwordError(input.password, input.confirm_password);
  if (!Number.isSafeInteger(Number(hostelId)) || Number(hostelId) <= 0) throw new Error('Select a hostel before enrolling a staff resident.');
  if (!userName || userName.length > 255) throw new Error('Enter a staff name of up to 255 characters.');
  if (!staffCode || staffCode.length > 50) throw new Error('Enter a staff code of up to 50 characters.');
  if (!validEmail(email)) throw new Error('Enter a valid email address.');
  if (passwordProblem) throw new Error(passwordProblem);

  const [hostel, role, existing] = await Promise.all([
    models.Hostel.findOne({ where: { id: hostelId, is_active: true }, transaction }),
    models.Role.findOne({ where: { roleName: { [Op.like]: 'student' } }, transaction }),
    models.User.findOne({ where: { [Op.or]: [{ userMail: email }, { roll_number: staffCode }] }, transaction }),
  ]);
  if (!hostel) throw new Error('Select an active hostel before enrolling a staff resident.');
  if (!role) throw new Error('The resident login role is unavailable.');
  if (existing) throw new Error('This email or staff code is already in use.');
  return models.User.create({
    userName,
    userMail: email,
    roll_number: staffCode,
    department_name: department,
    resident_type: 'staff',
    hostel_id: hostel.id,
    roleId: role.roleId,
    password: await bcrypt.hash(input.password, 10),
    must_change_password: true,
    status: true,
  }, { transaction });
}
