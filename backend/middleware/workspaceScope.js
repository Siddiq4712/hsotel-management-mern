import { Op } from 'sequelize';
import * as models from '../models/index.js';
import { inventoryPolicy } from '../services/inventoryBilling.js';

function entryHostelId(req) {
    return req.get('X-Entry-Hostel-Id') || req.body?.hostel_id || req.body?.hostelId || req.query.hostel_id;
}

export function requireMessWorkspaceInventory(req, res, next) {
  if (req.user.role === 'admin' && req.get('X-Workspace') === 'mess') {
    const selectedId = Number(req.staffWorkspace?.inventory?.id);
    if (!selectedId) {
      return res.status(409).json({ code: 'STAFF_WORKSPACE_UNAVAILABLE', message: 'Select an inventory in the Mess workspace.' });
    }
    const requested = [req.get('X-Inventory-Id'), req.body?.inventory_id, req.query?.inventory_id];
    if (requested.some(value => value != null && Number(value) !== selectedId)) {
      return res.status(403).json({ message: 'This inventory belongs to another workspace.' });
    }
  }
  return next();
}

const modelForPath = {
  students:'User',rooms:'HostelRoom','room-types':'RoomType','leave-requests':'Leave',complaints:'Complaint',
  suspensions:'Suspension',holidays:'Holiday','mess-bills':'MessBill','room-requests':'RoomRequest',
  'day-reduction-requests':'DayReductionRequest',rebates:'Rebate',menus:'Menu','menu-schedule':'MenuSchedule',
  'food-orders':'FoodOrder','daily-expenses':'MessDailyExpense','student-fees':'StudentFee',recipes:'Recipe',
  'special-consumption':'SpecialConsumption','credit-token':'CreditToken','additional-collections':'AdditionalCollection',
  attendance:'Attendance','bed-fees':'StudentFee'
};
const bodyResources = { student_id:'User',room_id:'HostelRoom',room_type_id:'RoomType',menu_id:'Menu',daily_consumption_id:'DailyConsumption',food_order_id:'FoodOrder' };

async function recordHostel(modelName, id) {
  if (!modelName || !id) return null;
  const record = await models[modelName]?.findByPk(id);
  if (!record) throw new Error('The selected record no longer exists. Refresh and try again.');
  return record.get('hostel_id') || (record.get('student_id') ? recordHostel('User',record.get('student_id')) : null);
}
export async function identifyHostel(req, path, portal, allowedStudentHostels) {
  const explicit = entryHostelId(req);
  const owners = new Set();
  for (const [key, model] of Object.entries(bodyResources)) {
    if (model === 'Menu' && req.staffWorkspace?.inventory) continue;
    const id = await recordHostel(model, req.body?.[key] || req.query?.[key]);
    if (id) owners.add(Number(id));
  }
  if (Array.isArray(req.body?.student_ids) && req.body.student_ids.length) {
    const students = await models.User.findAll({where:{userId:{[Op.in]:req.body.student_ids}},attributes:['hostel_id']});
    const studentHostels = students.map(student => Number(student.hostel_id)).filter(Boolean);
    if (allowedStudentHostels && studentHostels.some(id => !allowedStudentHostels.includes(id))) {
      throw Object.assign(new Error('One or more students belong to another inventory.'), { status: 403 });
    }
    if (!allowedStudentHostels || explicit) studentHostels.forEach(id => owners.add(id));
  }
  for (const row of req.body?.attendanceData || []) {
    const owner=await recordHostel('User',row.student_id);
    if(owner)owners.add(Number(owner));
  }
  const segment = path.split('/')[1];
  const resourceId = req.params.student_id || req.params.menu_id || req.params.id;
  const model = portal === 'outpass' ? 'Outpass' : modelForPath[segment];
  const inventoryOwned = req.staffWorkspace?.inventory && ['Menu', 'MenuSchedule', 'Recipe', 'CreditToken', 'SpecialConsumption'].includes(model);
  const inferred = inventoryOwned ? null : await recordHostel(model, resourceId);
  if (inferred) owners.add(Number(inferred));
  if (explicit && explicit !== 'all') {
    const id = Number(explicit);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Choose a valid hostel for this entry.');
    if ([...owners].some(owner => owner !== id)) throw new Error('The selected records do not belong to the hostel chosen for this entry.');
    return id;
  }
  if (owners.size > 1) throw new Error('Select records from one hostel for this operation.');
  return owners.size ? [...owners][0] : null;
}

export async function inventoryEntryScope(req, inventoryId) {
  const id = Number(inventoryId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Choose a valid inventory.');
  const inventory = await models.Inventory.findByPk(inventoryId);
  if (!inventory) throw new Error('Inventory not found.');
  const members = await models.InventoryHostel.findAll({ where: { inventory_id: inventory.id }, raw: true });
  const memberIds = members.map(member => member.hostel_id);
  const explicit = entryHostelId(req);
  if (explicit && !memberIds.includes(Number(explicit))) {
    throw new Error('The selected hostel does not use this inventory. Reload and choose its assigned inventory.');
  }
  const hostels = await models.Hostel.findAll({ where: { id: { [Op.in]: memberIds } }, order: [['id', 'ASC']] });
  if (!hostels.length) throw new Error('Assign at least one hostel to this inventory first.');
  return { inventory, hostels, explicit };
}

export async function distinctBillingHostels(hostels, month, year) {
  const assignments = await models.InventoryHostel.findAll({ raw: true });
  const inventoryByHostel = new Map(assignments.map(row => [row.hostel_id, row.inventory_id]));
  const date = month && year ? `${year}-${String(month).padStart(2, '0')}-01` : undefined;
  const policyByInventory = new Map();
  const seen = new Set();
  const unique = [];
  for (const hostel of hostels) {
    const inventoryId = inventoryByHostel.get(hostel.id);
    if (inventoryId && !policyByInventory.has(inventoryId)) {
      policyByInventory.set(inventoryId, await inventoryPolicy(inventoryId, date));
    }
    if (policyByInventory.get(inventoryId)?.mode === 'shared') {
      if (seen.has(inventoryId)) continue;
      seen.add(inventoryId);
    }
    unique.push(hostel);
  }
  return unique;
}

export async function staffEntryScope(req, { path, portal, method, poolRequest, inventoryId }) {
  const staff = req.staffWorkspace;
  const expectedRole = portal === 'outpass' ? 'warden' : portal;
  const sharedRead = staff.role === 'warden' && portal === 'mess' && method === 'get'
    && ['/students', '/menu-schedule'].includes(path);
  if (staff.role !== expectedRole && !sharedRead) {
    return { status: 403, message: 'Open the matching staff workspace for this action.' };
  }
  const allowedHostels = staff.role === 'mess'
    ? (staff.hostels?.length ? staff.hostels : (staff.hostel ? [staff.hostel] : []))
    : (staff.hostel ? [staff.hostel] : []);
  const allowedIds = allowedHostels.map(row => Number(row.id));
  const supportsGroupStudents = staff.role === 'mess' && staff.inventory && !staff.hostel
    && ['/student-special-consumption-staff', '/student-fees/bulk', '/bed-fees/bulk'].includes(path);
  const owner = await identifyHostel(req, path, portal, supportsGroupStudents ? allowedIds : undefined);
  if (owner && !allowedIds.includes(Number(owner))) {
    return {
      status: 403,
      message: staff.role === 'mess' ? 'This record belongs to another inventory.' : 'This record belongs to another hostel.',
    };
  }
  if (poolRequest && !staff.inventory) return { status: 409, message: 'Assign an inventory to this hostel in Admin.' };
  if (inventoryId && Number(inventoryId) !== Number(staff.inventory?.id)) {
    return { status: 403, message: 'This inventory belongs to another workspace.' };
  }
  const resolvedHostel = owner
    ? (allowedHostels.find(row => Number(row.id) === Number(owner)) || { id: Number(owner) })
    : (staff.hostel || (allowedHostels.length === 1 ? allowedHostels[0] : null));
  return { hostel: resolvedHostel, hostels: allowedHostels, inventory: staff.inventory };
}

export async function dailyRateReportScope(req) {
  if (req.user.role !== 'admin') return { hostels: [{ id: req.user.hostel_id }] };

  const { month, year } = req.query;
  const historicalPeriod = Number(year) === 2026 && [7, 8, 9].includes(Number(month));
  const inventoryId = req.get('X-Inventory-Id') || req.body?.inventory_id || req.query.inventory_id;
  const path = '/reports/daily-rate-calculation';
  if (req.staffWorkspace) {
    const staffScope = await staffEntryScope(req, {
      path, portal: 'mess', method: 'get', poolRequest: historicalPeriod && inventoryId, inventoryId
    });
    if (staffScope.status) return staffScope;
    if (staffScope.hostel) return { hostels: [staffScope.hostel] };
    const hostels = await distinctBillingHostels(staffScope.hostels || [], month, year);
    return { hostels, allHostels: hostels.length !== 1, historicalPeriod };
  }

  if (historicalPeriod && inventoryId) {
    const { hostels, explicit } = await inventoryEntryScope(req, inventoryId);
    return { hostels: [hostels.find(hostel => hostel.id === Number(explicit)) || hostels[0]] };
  }
  const hostelId = await identifyHostel(req, path, 'mess');
  if (hostelId) {
    const hostel = await models.Hostel.findByPk(hostelId);
    return hostel ? { hostels: [hostel] } : { status: 400, message: 'Hostel not found.' };
  }
  const hostels = await models.Hostel.findAll({ order: [['id', 'ASC']] });
  return {
    hostels: historicalPeriod ? await distinctBillingHostels(hostels, month, year) : hostels,
    allHostels: true,
    historicalPeriod
  };
}

