import { Op } from 'sequelize';
import { Hostel } from '../models/index.js';
import { Inventory, InventoryHostel } from '../models/inventory.js';

export async function inventoryScope(hostelId, transaction) {
  if (hostelId && typeof hostelId === 'object' && hostelId.inventory_id) {
    const inventory = await Inventory.findByPk(hostelId.inventory_id, {
      transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    if (!inventory) throw Object.assign(new Error('Assigned inventory no longer exists.'), { status: 404 });
    return { inventory_id: inventory.id };
  }
  if (!Number.isInteger(Number(hostelId)) || Number(hostelId) <= 0) {
    throw Object.assign(new Error('Choose a hostel before accessing inventory.'), { status: 400 });
  }
  const assignment = await InventoryHostel.findByPk(hostelId, { transaction });
  if (!assignment) throw Object.assign(new Error('This hostel has no inventory. Ask an administrator to assign one.'), { status: 409 });
  // Serialize purchases, consumption, and assignments at the shared stock pool,
  // including requests arriving from different hostels.
  const inventory = await Inventory.findByPk(assignment.inventory_id, {
    transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  if (!inventory) throw new Error('Assigned inventory no longer exists.');
  if (transaction) {
    const current = await InventoryHostel.findByPk(hostelId, { transaction, lock: transaction.LOCK.UPDATE });
    if (current?.inventory_id !== inventory.id) throw new Error('Inventory assignment changed. Reload and try again.');
  }
  return { inventory_id: inventory.id };
}

export async function messInventoryContext(req, transaction) {
  const hostelId = Number(req.staffWorkspace && !req.inventory_id
    ? req.staffWorkspace.hostel?.id || 0
    : req.user?.hostel_id || req.staffWorkspace?.hostel?.id || 0);
  const selectedInventory = Number(req.inventory_id || req.staffWorkspace?.inventory?.id || 0);
  if (!selectedInventory && !hostelId) {
    throw Object.assign(new Error('Choose an inventory or hostel before continuing.'), { status: 400 });
  }

  const assignment = selectedInventory ? null : await InventoryHostel.findByPk(hostelId, { transaction });
  const inventoryId = selectedInventory || assignment?.inventory_id;
  if (!inventoryId) {
    return { inventory_id: null, inventory: null, hostel_ids: [hostelId], hostels: [], primary_hostel_id: hostelId };
  }

  const lockOptions = { transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) };
  const inventory = await Inventory.findByPk(inventoryId, lockOptions);
  if (!inventory) throw Object.assign(new Error('Assigned inventory no longer exists.'), { status: 404 });
  const members = await InventoryHostel.findAll({ where: { inventory_id: inventory.id }, ...lockOptions, raw: true });
  const memberIds = members.map(row => Number(row.hostel_id));
  if (hostelId && !memberIds.includes(hostelId)) {
    throw Object.assign(new Error('The hostel assignment changed. Refresh and try again.'), { status: 409 });
  }

  const hostels = memberIds.length ? await Hostel.findAll({
    where: { id: { [Op.in]: memberIds }, is_active: true },
    attributes: ['id', 'name'],
    order: [['id', 'ASC']],
    transaction,
    raw: true,
  }) : [];
  const hostelIds = selectedInventory || req.user?.role === 'mess' ? hostels.map(hostel => Number(hostel.id)) : [hostelId];
  if (!hostelIds.length) throw Object.assign(new Error('No active hostels use this inventory.'), { status: 409 });

  return {
    inventory_id: inventory.id,
    inventory,
    hostel_ids: hostelIds,
    hostels,
    primary_hostel_id: hostelIds.includes(hostelId) ? hostelId : hostelIds[0],
  };
}

export function inventoryOwnedWhere(context) {
  if (context?.inventory_id && context?.hostel_ids?.length) {
    return { [Op.or]: [{ inventory_id: context.inventory_id }, { inventory_id: null, hostel_id: { [Op.in]: context.hostel_ids } }] };
  }
  if (context?.inventory_id) return { inventory_id: context.inventory_id };
  if (context?.hostel_ids?.length) return { inventory_id: null, hostel_id: { [Op.in]: context.hostel_ids } };
  return { hostel_id: context?.primary_hostel_id ?? 0 };
}
