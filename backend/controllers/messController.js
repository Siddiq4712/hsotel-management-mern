import { assertAdditionalFoodMonthOpen, syncAdditionalFoodFee } from '../services/additionalFoodBilling.js';
import { paginationOptions, paginationMeta } from '../utils/pagination.js';
import { assertAdditionalFoodQuantity } from '../services/additionalFoodQuantity.js';
import { normalizeAdditionalFood, validateAdditionalFoodOrder } from '../utils/additionalFood.js';
import { freezeSharedBilling } from '../services/freezeSharedBilling.js';
import { inventoryOwnedWhere, inventoryScope, messInventoryContext } from '../services/inventoryScope.js';
import { loadWorkbookMonthlyMessReport } from '../services/monthlyMessReport.js';
import { allocateWeightedStockIssue } from '../services/weightedStockIssue.js';
import { loadHistoricalStockItemLinks, historicalStockItemError } from '../services/historicalStockItemLinks.js';
import { RECEIVED_ORDER_PREFIX, parseReceivedOrderNotes } from '../services/receivedPurchaseOrder.js';
import { randomUUID } from 'node:crypto';
import { assertBillingOpen, consumptionPolicy, hostelPolicy, inventoryFinancialWhere, inventoryPolicy, datePeriod, schoolToday, consumptionReadScope } from '../services/inventoryBilling.js';
import { InventoryMealEntry } from '../models/inventoryBilling.js';
import { assertDailyConsumptionAllowed, assertDailyEntryCompatible, DAILY_TOTAL } from '../services/monthlyConsumptionPeriod.js';
import { Inventory } from '../models/inventory.js';
import { billingMonth, getBillingDays } from '../services/billingDays.js';
import { assertBillingDetails, getMessCalculation } from '../services/messCalculation.js';
import { buildMonthlyMessReport, loadMonthlyMessReport } from '../services/monthlyMessReport.js';
import ExcelJS from 'exceljs';
import { buildUnitRateWorkbook } from '../utils/unitRateWorkbook.js';
import { loadHistoricalUnitRateRows } from '../services/historicalUnitRateRows.js';
import {
  Menu, Item, ItemCategory, User, MenuItem, Hostel, Attendance, Enrollment, DailyMessCharge,
  MenuSchedule, UOM, ItemStock, DailyConsumption, MessBill, Session, CreditToken, Concern, Holiday,
  Store, ItemStore, InventoryTransaction, ConsumptionLog, IncomeType, AdditionalIncome, StudentFee, RestockPlan,
  InventoryBatch, SpecialFoodItem, FoodOrder, FoodOrderItem, MessDailyExpense, ExpenseType, SpecialConsumption, SpecialConsumptionItem,
  Recipe, RecipeItem, DailyRateLog, Role, MessBillingSnapshot
} from '../models/index.js'; // Ensure .js extension and named imports
import { sendMessBillToStudent } from '../utils/emailUtils.js';
import { Op } from 'sequelize';
import sequelize from '../config/database.js'; // Default export from your converted config
import moment from 'moment';
import { sendConsumptionNotificationToAdmin } from '../utils/emailUtils.js'; // Added .js extension
import { findImsStudentsByRolls, normalizeRoll } from '../services/imsStudentRecords.js';
import { getHistoricalBilling } from '../utils/historicalBilling.js';

async function studentRoleId() {
  const role = await Role.findOne({ where: { roleName: 'Student' } });
  if (!role) throw new Error('Student role is not configured');
  return role.roleId;
}

function customRounding(amount) {
  const num = parseFloat(amount);
  if (isNaN(num)) return 0;

  const integerPart = Math.floor(num);
  const fractionalPart = num - integerPart;

  if (fractionalPart <= 0.20) {
    return integerPart;
  } else {
    return Math.ceil(num);
  }
}
const UNIVERSAL_ROUNDING_INCOME_TYPE_NAME = 'Rounding Adjustments';
const MENU_ROUNDING_INCOME_TYPE_NAME = 'Menu Rounding Adjustments';
const DAILY_CHARGE_ROUNDING_INCOME_TYPE_NAME = 'Daily Charge Calculation Adjustments';

async function stockScopeFromContext(ctx, transaction) {
  return ctx.inventory_id
    ? inventoryScope({ inventory_id: ctx.inventory_id }, transaction)
    : inventoryScope(ctx.primary_hostel_id, transaction);
}

async function resolveStudentHostelId(ctx, studentId, transaction) {
  const enrollment = await Enrollment.findOne({
    where: { student_id: studentId, hostel_id: { [Op.in]: ctx.hostel_ids }, status: 'active' },
    attributes: ['hostel_id'],
    transaction,
  });
  if (enrollment?.hostel_id) return Number(enrollment.hostel_id);
  const user = await User.findOne({
    where: { userId: studentId, hostel_id: { [Op.in]: ctx.hostel_ids } },
    attributes: ['hostel_id'],
    transaction,
  });
  return user?.hostel_id ? Number(user.hostel_id) : null;
}

async function consumptionWhereForContext(ctx, date) {
  if (ctx.inventory_id) {
    const policy = await inventoryPolicy(ctx.inventory_id, date);
    const shared = policy.mode === 'shared';
    const hostelIds = shared ? policy.hostel_ids : ctx.hostel_ids.filter(id => policy.hostel_ids.includes(id));
    return inventoryFinancialWhere(ctx.inventory_id, hostelIds, shared);
  }
  return consumptionReadScope(ctx.primary_hostel_id, date);
}

// MENU MANAGEMENT - Complete CRUD
export const createMenu = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { name, meal_type, description, estimated_servings, preparation_time, items } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;

    console.log('Received menu data:', req.body); // Debug log

    if (!name || !meal_type) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Name and meal type are required'
      });
    }

    // Step 1: Create the main menu record
    const menu = await Menu.create({
      hostel_id,
      inventory_id: ctx.inventory_id || null,
      name,
      meal_type,
      description,
      estimated_servings,
      preparation_time,
      date: new Date()
    }, { transaction });

    // Step 2: If ingredients (items) are provided, create them
    if (items && Array.isArray(items) && items.length > 0) {
      // Fetch all UOM records once to map abbreviations to IDs when needed
      const uomRecords = await UOM.findAll({ transaction });
      const uomMap = {};

      // Create a map of abbreviation to ID for quick lookup
      uomRecords.forEach(uom => {
        uomMap[uom.abbreviation.toLowerCase()] = uom.id;
      });

      // Process the menu items
      const menuItems = items.map(item => {
        // Prefer explicit unit_id from frontend; fallback to abbreviation map.
        let unit_id = item.unit_id || null;

        if (!unit_id && item.unit && typeof item.unit === 'string') {
          unit_id = uomMap[item.unit.toLowerCase()];
        }

        // Last fallback only if UOM records exist.
        if (!unit_id) {
          console.warn(`No UOM found for abbreviation: ${item.unit}`);
          unit_id = uomRecords.length > 0 ? uomRecords[0].id : null;
        }

        if (!unit_id) {
          throw new Error(`Unit is required for item_id ${item.item_id}`);
        }

        return {
          menu_id: menu.id,
          item_id: item.item_id,
          quantity: item.quantity,
          unit_id: unit_id, // Use the mapped unit_id instead of the unit string
          preparation_notes: item.preparation_notes || ''
        };
      });

      // Log the items being created for debugging
      console.log('Creating menu items:', menuItems);

      await MenuItem.bulkCreate(menuItems, { transaction });
    }

    await transaction.commit();

    res.status(201).json({
      success: true,
      data: menu,
      message: 'Menu and its items created successfully'
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Menu creation error:', error);
    console.error('Error details:', {
      message: error.message,
      stack: error.stack,
      originalError: error.original ? {
        message: error.original.message,
        code: error.original.code
      } : 'No original error'
    });
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// GET MENUS
export const getMenus = async (req, res) => {
  try {
    const { meal_type, search } = req.query;
    const ctx = await messInventoryContext(req);

    let whereClause = inventoryOwnedWhere(ctx);

    if (meal_type && meal_type !== 'all') {
      whereClause.meal_type = meal_type;
    }

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    const menus = await Menu.findAll({
      where: whereClause,
      include: [
        {
          model: MenuItem,
          as: 'tbl_Menu_Items',
          required: false,
          include: [
            {
              model: Item,
              as: 'tbl_Item',
              required: false,
              include: [
                {
                  model: ItemCategory,
                  as: 'tbl_ItemCategory',
                  required: false,
                }
              ]
            }
          ]
        }
      ],
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: menus });
  } catch (error) {
    console.error('Menus fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMenuById = async (req, res) => {
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req);

    const menu = await Menu.findOne({
      where: { id, ...inventoryOwnedWhere(ctx) },
      include: [
        {
          model: MenuItem,
          as: 'tbl_Menu_Items',
          include: [
            {
              model: Item,
              as: 'tbl_Item',
              include: [{
                model: ItemCategory,
                as: 'tbl_ItemCategory'
              }]
            }
          ]
        }
      ]
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    res.json({ success: true, data: menu });
  } catch (error) {
    console.error('Menu fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Enhanced updateMenu function - now handles menu details AND items (create/update/delete logic for items)
export const updateMenu = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const { name, meal_type, description, estimated_servings, preparation_time, items } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const ownedWhere = inventoryOwnedWhere(ctx);

    console.log('Received menu update data:', req.body); // Debug log

    if (!name || !meal_type) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Name and meal type are required'
      });
    }

    // Step 1: Fetch the existing menu to verify ownership
    const menu = await Menu.findOne({
      where: { id, ...ownedWhere },
      include: [{ model: MenuItem, as: 'tbl_Menu_Items' }]
    }, { transaction });

    if (!menu) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    // Step 2: Update the main menu record
    await menu.update({
      name,
      meal_type,
      description,
      estimated_servings,
      preparation_time
    }, { transaction });

    // Step 3: Handle items (if provided) - similar to createMenu but for updates
    if (items && Array.isArray(items) && items.length > 0) {
      // Fetch all UOM records once to map abbreviations to IDs when needed
      const uomRecords = await UOM.findAll({ transaction });
      const uomMap = {};
      uomRecords.forEach(uom => {
        uomMap[uom.abbreviation.toLowerCase()] = uom.id;
      });

      // Get existing item IDs for comparison (to detect adds/updates/deletes)
      const existingMenuItemIds = menu.tbl_Menu_Items.map(mi => mi.item_id);

      // Process incoming items
      const incomingItems = items.map(item => {
        let unit_id = item.unit_id || null;
        if (!unit_id && item.unit && typeof item.unit === 'string') {
          unit_id = uomMap[item.unit.toLowerCase()];
        }
        if (!unit_id) {
          console.warn(`No UOM found for abbreviation: ${item.unit}`);
          unit_id = uomRecords.length > 0 ? uomRecords[0].id : null;
        }
        if (!unit_id) {
          throw new Error(`Unit is required for item_id ${item.item_id}`);
        }

        return {
          ...item,
          unit_id,
          preparation_notes: item.preparation_notes || ''
        };
      });

      const incomingItemIds = incomingItems.map(item => item.item_id);

      // Detect items to delete (existing but not in incoming)
      const itemsToDelete = existingMenuItemIds.filter(id => !incomingItemIds.includes(id));
      if (itemsToDelete.length > 0) {
        await MenuItem.destroy({
          where: {
            menu_id: id,
            item_id: { [Op.in]: itemsToDelete }
          }
        }, { transaction });
        console.log(`Deleted ${itemsToDelete.length} menu items.`);
      }

      // Process items to add or update
      for (const incomingItem of incomingItems) {
        const existingItem = menu.tbl_Menu_Items.find(mi => mi.item_id === incomingItem.item_id);
        
        if (existingItem) {
          // Update existing
          await existingItem.update({
            quantity: incomingItem.quantity,
            unit_id: incomingItem.unit_id,
            preparation_notes: incomingItem.preparation_notes
          }, { transaction });
          console.log(`Updated menu item for item_id: ${incomingItem.item_id}`);
        } else {
          // Create new
          await MenuItem.create({
            menu_id: id,
            item_id: incomingItem.item_id,
            quantity: incomingItem.quantity,
            unit_id: incomingItem.unit_id,
            preparation_notes: incomingItem.preparation_notes
          }, { transaction });
          console.log(`Added new menu item for item_id: ${incomingItem.item_id}`);
        }
      }
    } else {
      // If no items provided, optionally clear all items? (Or leave as is)
      // For now, leave as is - user can send empty array to delete all
      if (items && items.length === 0) {
        await MenuItem.destroy({ where: { menu_id: id } }, { transaction });
        console.log('Cleared all menu items.');
      }
    }

    await transaction.commit();

    // Fetch updated menu with items for response
    const updatedMenu = await Menu.findOne({
      where: { id, ...ownedWhere },
      include: [
        {
          model: MenuItem,
          as: 'tbl_Menu_Items',
          include: [
            {
              model: Item,
              as: 'tbl_Item',
              include: [{
                model: ItemCategory,
                as: 'tbl_ItemCategory'
              }]
            }
          ]
        }
      ]
    });

    res.json({
      success: true,
      data: updatedMenu,
      message: 'Menu and its items updated successfully'
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Menu update error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// Enhanced deleteMenu - now checks if used in schedules before deletion
export const deleteMenu = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req, transaction);
    const ownedWhere = inventoryOwnedWhere(ctx);

    // Step 1: Check if menu is used in any schedules
    const scheduleCount = await MenuSchedule.count({
      where: { menu_id: id, ...ownedWhere }
    }, { transaction });

    if (scheduleCount > 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `Cannot delete menu that is scheduled ${scheduleCount} time(s). Please remove schedules first.`
      });
    }

    // Step 2: Fetch and delete the menu
    const menu = await Menu.findOne({
      where: { id, ...ownedWhere }
    }, { transaction });

    if (!menu) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    // Step 3: Delete associated menu items first
    await MenuItem.destroy({ where: { menu_id: id } }, { transaction });
    await menu.destroy({ transaction });

    await transaction.commit();

    res.json({
      success: true,
      message: 'Menu and its items deleted successfully'
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Menu deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// APPLY MENU DATE RANGE - Creates menu schedules for specific days over multiple weeks
export const applyMenuDateRange = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const { start_date, end_date, days } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;

    // Validation
    if (!start_date || !end_date || !days) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Start date, end date, and days are required'
      });
    }

    if (!Array.isArray(days) || days.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Please select at least one day'
      });
    }

    // Check if menu exists
    const menu = await Menu.findOne({
      where: { id, ...inventoryOwnedWhere(ctx) }
    }, { transaction });

    if (!menu) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    // Parse dates
    const start = moment(start_date);
    const end = moment(end_date);
    
    if (!start.isValid() || !end.isValid()) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Use YYYY-MM-DD'
      });
    }

    if (end.isBefore(start)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'End date must be after or equal to start date'
      });
    }

    // Map menu meal_type to valid meal_time values
    const mealTypeMap = {
      'breakfast': 'breakfast',
      'lunch': 'lunch',
      'dinner': 'dinner',
      'snacks': 'snacks'
    };

    const mealTime = mealTypeMap[menu.meal_type] || 'lunch'; // Default to lunch if not found

    // Create schedule entries for each occurrence of selected days between start and end dates
    const schedules = [];
    const dayMap = {
      'Monday': 1,
      'Tuesday': 2,
      'Wednesday': 3,
      'Thursday': 4,
      'Friday': 5,
      'Saturday': 6,
      'Sunday': 0
    };

    // Iterate through each selected day
    for (const dayName of days) {
      const dayNumber = dayMap[dayName];
      let current = start.clone();

      // Find the first occurrence of this day from start_date onwards
      while (current.day() !== dayNumber) {
        current.add(1, 'day');
      }

      // Generate all occurrences of this day until end_date
      while (current.isSameOrBefore(end)) {
        schedules.push({
          menu_id: id,
          hostel_id: hostel_id,
          inventory_id: ctx.inventory_id || null,
          scheduled_date: current.toDate(),
          meal_time: mealTime,
          estimated_servings: menu.estimated_servings,
          status: 'scheduled',
          createdAt: new Date(),
          updatedAt: new Date()
        });
        current.add(1, 'week'); // Move to next week for the same day
      }
    }

    // Remove duplicates if any
    const uniqueSchedules = schedules.filter((item, index, arr) => 
      index === arr.findIndex(t => 
        t.scheduled_date.getTime() === item.scheduled_date.getTime() && 
        t.menu_id === item.menu_id
      )
    );

    // Bulk create schedule entries
    if (uniqueSchedules.length > 0) {
      await MenuSchedule.bulkCreate(uniqueSchedules, { transaction });
    }

    await transaction.commit();

    res.status(201).json({
      success: true,
      data: {
        menu_id: id,
        start_date: start_date,
        end_date: end_date,
        days: days,
        total_schedules_created: uniqueSchedules.length
      },
      message: `Menu applied for ${uniqueSchedules.length} day(s) successfully`
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Apply menu date range error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// Optional: New endpoint to recalculate menu cost with FIFO (call this after updating items if needed)
export const recalculateMenuCostWithFIFO = async (req, res) => {
  try {
    const { menu_id } = req.params;
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    const menu = await Menu.findOne({
      where: { id: menu_id, ...inventoryOwnedWhere(ctx) },
      include: [
        {
          model: MenuItem,
          as: 'tbl_Menu_Items',
          include: [
            {
              model: Item,
              as: 'tbl_Item',
              attributes: ['id', 'name', 'unit_price']
            }
          ]
        }
      ]
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    let total_cost = 0;
    const itemCosts = [];

    if (menu.tbl_Menu_Items && menu.tbl_Menu_Items.length > 0) {
      for (const menuItem of menu.tbl_Menu_Items) {
        const itemId = menuItem.item_id;
        const requestedQty = parseFloat(menuItem.quantity);

        // Fetch active batches for FIFO simulation (same as in scheduleMenu)
        const batches = await InventoryBatch.findAll({
          where: {
            item_id: itemId,
            ...scope,
            status: 'active',
            quantity_remaining: { [Op.gt]: 0 }
          },
          order: [['purchase_date', 'ASC'], ['id', 'ASC']]
        });

        let remainingQty = requestedQty;
        let itemCost = 0;

        // Simulate FIFO consumption for cost preview
        for (const batch of batches) {
          if (remainingQty <= 0) break;
          const qtyFromBatch = Math.min(remainingQty, parseFloat(batch.quantity_remaining));
          itemCost += qtyFromBatch * parseFloat(batch.unit_price);
          remainingQty -= qtyFromBatch;
        }

        // Fallback to base price for any shortfall
        if (remainingQty > 0) {
          const basePrice = parseFloat(menuItem.tbl_Item.unit_price || 0);
          itemCost += remainingQty * basePrice;
          console.warn(`[recalculateMenuCostWithFIFO] Insufficient batches for item ${itemId}; used base price for ${remainingQty} units`);
        }

        total_cost += itemCost;
        itemCosts.push({
          item_id: itemId,
          item_name: menuItem.tbl_Item.name,
          quantity: requestedQty,
          fifo_cost: itemCost,
          breakdown: batches.map(b => ({ batch_id: b.id, qty_used: Math.min(requestedQty, b.quantity_remaining), price: b.unit_price }))
        });
      }
    }

    const costPerServing = menu.estimated_servings > 0 ? total_cost / menu.estimated_servings : 0;

    res.json({
      success: true,
      data: {
        menu_id: menu.id,
        menu_name: menu.name,
        total_cost: total_cost,
        estimated_servings: menu.estimated_servings,
        cost_per_serving: costPerServing,
        item_costs: itemCosts
      },
      message: 'Menu cost recalculated with FIFO pricing'
    });
  } catch (error) {
    console.error('Menu FIFO cost recalculation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
// ITEM MANAGEMENT - Complete CRUD
export const createItem = async (req, res) => {
  try {
    const { name, category_id, unit_price, unit_id, description,maximum_quantity } = req.body;

    if (!name || !category_id) {
      return res.status(400).json({
        success: false,
        message: 'Name and category are required'
      });
    }

    const item = await Item.create({
      name,
      category_id,
      unit_price: unit_price || 0,
      unit_id,
      description,
      maximum_quantity: maximum_quantity ?? null
    });

    const itemWithCategory = await Item.findByPk(item.id, {
      include: [
        {
          model: ItemCategory,
          as: 'tbl_ItemCategory'
        },
        {
          model: UOM,
          as: 'UOM',
          required: false
        }
      ]
    });

    res.status(201).json({
      success: true,
      data: itemWithCategory,
      message: 'Item created successfully'
    });
  } catch (error) {
    console.error('Item creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const createBulkItems = async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: 'No item rows provided for import' });
  }

  const transaction = await sequelize.transaction();
  try {
    const categoryRecords = await ItemCategory.findAll({ transaction });
    const categoryMap = new Map(categoryRecords.map(category => [category.name.trim().toLowerCase(), category]));

    const uomRecords = await UOM.findAll({ transaction });
    const uomMap = new Map(uomRecords.map(uom => [uom.abbreviation.trim().toLowerCase(), uom]));

    const createdItems = [];
    const errors = [];

    for (let index = 0; index < items.length; index += 1) {
      const row = items[index];
      const rowNumber = index + 2;
      const name = String(row.name ?? '').trim();
      const categoryName = String(row.category_name ?? '').trim();
      const unitAbbreviation = String(row.unit ?? '').trim();
      const unitPrice = Number(row.unit_price ?? 0);
      const description = row.description ? String(row.description).trim() : null;
      const maximumQuantity = row.maximum_quantity !== undefined && row.maximum_quantity !== null && row.maximum_quantity !== ''
        ? Number(row.maximum_quantity)
        : null;

      if (!name) {
        errors.push({ row: rowNumber, message: 'Item name is required' });
        continue;
      }
      if (!categoryName) {
        errors.push({ row: rowNumber, message: 'Category is required' });
        continue;
      }
      if (!unitAbbreviation) {
        errors.push({ row: rowNumber, message: 'Unit abbreviation is required' });
        continue;
      }

      let category = categoryMap.get(categoryName.toLowerCase());
      if (!category) {
        category = await ItemCategory.create({ name: categoryName }, { transaction });
        categoryMap.set(categoryName.toLowerCase(), category);
      }

      const uom = uomMap.get(unitAbbreviation.toLowerCase());
      if (!uom) {
        errors.push({ row: rowNumber, message: `UOM not found for abbreviation '${unitAbbreviation}'` });
        continue;
      }

      const existingItem = await Item.findOne({
        where: {
          name,
          category_id: category.id
        },
        transaction
      });
      if (existingItem) {
        errors.push({ row: rowNumber, message: 'Item already exists with same name and category' });
        continue;
      }

      const created = await Item.create({
        name,
        category_id: category.id,
        unit_price: Number.isNaN(unitPrice) ? 0 : unitPrice,
        unit_id: uom.id,
        description,
        maximum_quantity: Number.isNaN(maximumQuantity) ? null : maximumQuantity
      }, { transaction });

      createdItems.push(created);
    }

    await transaction.commit();

    res.status(201).json({
      success: true,
      data: {
        created: createdItems.length,
        errors
      },
      message: `${createdItems.length} item(s) imported successfully`
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Bulk item import error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getItems = async (req, res) => {
  try {
    const { category_id, search } = req.query;
    const hostel_id = req.user.hostel_id;

    let whereClause = {};

    if (category_id && category_id !== 'all') {
      whereClause.category_id = category_id;
    }

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    // First, get all the items
    const items = await Item.findAll({
      where: whereClause,
      include: [
        {
          model: ItemCategory,
          as: 'tbl_ItemCategory'
        },
        {
          model: UOM,
          as: 'UOM',
          required: false
        }
      ],
      order: [['name', 'ASC']]
    });

    // Get the latest stock entry for each item
       // ... (Your previous code fetching 'items' goes here) ...

    const itemIds = items.map(item => item.id);

    // Initialize latestStocks as an empty array
    let latestStocks = [];

    // FIX: Only run the SQL query if we actually have item IDs
    if (itemIds.length > 0 && hostel_id) {
      latestStocks = await sequelize.query(`
        WITH RankedStocks AS (
          SELECT 
            id, item_id, current_stock, minimum_stock, last_purchase_date,
            ROW_NUMBER() OVER (PARTITION BY item_id ORDER BY updatedAt DESC) as rn
          FROM tbl_itemstock
          WHERE inventory_id = :inventory_id AND item_id IN (:itemIds)
        )
        SELECT * FROM RankedStocks WHERE rn = 1
      `, {
        replacements: { ...(await inventoryScope(hostel_id)), itemIds },
        type: sequelize.QueryTypes.SELECT,
        raw: true
      });
    }

    // Create a map for quick lookup of stock data
    const stockMap = {};
    
    // This loop simply won't run if latestStocks is empty, preventing errors
    latestStocks.forEach(stock => {
      stockMap[stock.item_id] = {
        current_stock: parseFloat(stock.current_stock),
        minimum_stock: parseFloat(stock.minimum_stock),
        last_purchase_date: stock.last_purchase_date
      };
    });

    // Format the response with the latest stock data
    const formattedItems = items.map(item => {
      const itemJSON = item.toJSON();
      // If stockMap is empty, it correctly defaults to 0
      const stockData = stockMap[item.id] || { current_stock: 0, minimum_stock: 0, last_purchase_date: null };

      return {
        ...itemJSON,
        maximum_quantity: itemJSON.maximum_quantity,
        stock_quantity: stockData.current_stock,
        minimum_stock: stockData.minimum_stock,
        last_purchase_date: stockData.last_purchase_date
      };
    });

    res.json({ success: true, data: formattedItems });
  } catch (error) {
    console.error('Items fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getItemById = async (req, res) => {
  try {
    const { id } = req.params;

    const item = await Item.findByPk(id, {
      include: [
        {
          model: ItemCategory,
          as: 'tbl_ItemCategory'
        },
        {
          model: UOM,
          as: 'UOM',
          required: false
        }
      ]
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Item not found'
      });
    }

    res.json({ success: true, data: item });
  } catch (error) {
    console.error('Item fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
export const updateItem = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, category_id, unit_price, unit_id, description,maximum_quantity } = req.body;

    const item = await Item.findByPk(id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Item not found'
      });
    }

    await item.update({
      name,
      category_id,
      unit_price,
      unit_id,
      description,
      maximum_quantity: maximum_quantity ?? null
    });

    const updatedItem = await Item.findByPk(id, {
      include: [
        {
          model: ItemCategory,
          as: 'tbl_ItemCategory'
        },
        {
          model: UOM,
          as: 'UOM',
          required: false
        }
      ]
    });

    res.json({
      success: true,
      data: updatedItem,
      message: 'Item updated successfully'
    });
  } catch (error) {
    console.error('Item update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteItem = async (req, res) => {
  try {
    const { id } = req.params;

    const item = await Item.findByPk(id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Item not found'
      });
    }

    // Check if item is being used in menus
    const menuItemCount = await MenuItem.count({ where: { item_id: id } });
    if (menuItemCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete item that is being used in menus'
      });
    }

    await item.destroy();
    res.json({
      success: true,
      message: 'Item deleted successfully'
    });
  } catch (error) {
    console.error('Item deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ITEM CATEGORY MANAGEMENT - Complete CRUD
export const createItemCategory = async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Name is required'
      });
    }

    const category = await ItemCategory.create({
      name,
      description
    });

    res.status(201).json({
      success: true,
      data: category,
      message: 'Category created successfully'
    });
  } catch (error) {
    console.error('Category creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getItemCategories = async (req, res) => {
  try {
    const { search } = req.query;

    let whereClause = {};

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    const categories = await ItemCategory.findAll({
      where: whereClause,
      order: [['name', 'ASC']]
    });

    res.json({ success: true, data: categories });
  } catch (error) {
    console.error('Categories fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateItemCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const category = await ItemCategory.findByPk(id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found'
      });
    }

    await category.update({
      name,
      description
    });

    res.json({
      success: true,
      data: category,
      message: 'Category updated successfully'
    });
  } catch (error) {
    console.error('Category update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteItemCategory = async (req, res) => {
  try {
    const { id } = req.params;

    const category = await ItemCategory.findByPk(id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found'
      });
    }

    // Check if category is being used
    const itemCount = await Item.count({ where: { category_id: id } });
    if (itemCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete category that is being used by items'
      });
    }

    await category.destroy();
    res.json({
      success: true,
      message: 'Category deleted successfully'
    });
  } catch (error) {
    console.error('Category deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// MENU ITEM MANAGEMENT - Complete CRUD
// backend/controllers/messController.js

export const addItemsToMenu = async (req, res) => {
  try {
    const { menu_id } = req.params;
    const { items } = req.body; // Incoming from frontend

    if (!items || !Array.isArray(items)) {
      return res.status(400).json({ success: false, message: 'Items array is required' });
    }

    const menuItems = await MenuItem.bulkCreate(
      items.map(item => ({
        menu_id: parseInt(menu_id),
        item_id: item.item_id,
        quantity: item.quantity,
        // CHANGE THIS LINE: Ensure it uses 'unit_id'
        unit_id: item.unit_id, 
        preparation_notes: item.preparation_notes
      }))
    );

    res.status(201).json({ success: true, data: menuItems });
  } catch (error) {
    console.error('Menu items creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMenuWithItems = async (req, res) => {
  try {
    const { menu_id } = req.params;
    const ctx = await messInventoryContext(req);

    const menu = await Menu.findOne({
      where: { id: menu_id, ...inventoryOwnedWhere(ctx) },
      include: [
        {
          model: MenuItem,
          as: 'tbl_Menu_Items',
          include: [
            {
              model: Item,
              as: 'tbl_Item',
              include: [{
                model: ItemCategory,
                as: 'tbl_ItemCategory'
              }]
            }
          ]
        }
      ]
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    res.json({
      success: true,
      data: {
        menu: menu,
        menu_items: menu.tbl_Menu_Items || []
      }
    });
  } catch (error) {
    console.error('Menu with items fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
export const removeItemFromMenu = async (req, res) => {
  try {
    const { menu_id, item_id } = req.params;
    const ctx = await messInventoryContext(req);

    // Verify menu belongs to user's inventory/hostel
    const menu = await Menu.findOne({
      where: { id: menu_id, ...inventoryOwnedWhere(ctx) }
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    const deleted = await MenuItem.destroy({
      where: {
        menu_id: parseInt(menu_id),
        item_id: parseInt(item_id)
      }
    });

    if (deleted === 0) {
      return res.status(404).json({
        success: false,
        message: 'Menu item not found'
      });
    }

    res.json({
      success: true,
      message: 'Item removed from menu successfully'
    });
  } catch (error) {
    console.error('Menu item deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// MENU SCHEDULING
export const scheduleMenu = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { menu_id, scheduled_date, meal_time } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;

    if (!menu_id || !scheduled_date || !meal_time) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Menu ID, date, and meal time are required' });
    }

    const menu = await Menu.findOne({
      where: { id: menu_id, ...inventoryOwnedWhere(ctx) },
      include: [{ model: MenuItem, as: 'tbl_Menu_Items', include: [{ model: Item, as: 'tbl_Item', attributes: ['id', 'name', 'unit_price'] }] }],
      transaction
    });

    if (!menu) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Menu not found' });
    }

    const menuEstimatedServings = menu.estimated_servings;
    if (menuEstimatedServings <= 0) {
      await transaction.rollback();
      return res.status(400).json({ message: 'The selected menu has zero or invalid estimated servings. Please update the menu.' });
    }

    // UPDATED: Calculate FIFO-based estimate (simulation: no stock deduction)
let total_cost = 0;
    if (menu.tbl_Menu_Items?.length) {
      for (const menuItem of menu.tbl_Menu_Items) {
const totals = await InventoryBatch.findOne({
  attributes: [
    [sequelize.fn('SUM', sequelize.col('quantity_remaining')), 'totalQty'],
    [sequelize.fn('SUM', sequelize.literal('quantity_remaining * unit_price')), 'totalValue'],
  ],
  where: {
    item_id: menuItem.item_id,
    ...(await stockScopeFromContext(ctx, transaction)),
    status: 'active',
    quantity_remaining: { [Op.gt]: 0 },
  },
  transaction,
  raw: true,
});

const totalQty = parseFloat(totals?.totalQty || 0);

if (totalQty > 0) {
  const totalValue = parseFloat(totals.totalValue || 0);
  const avgCost = totalValue / totalQty;
  const itemCost = avgCost * parseFloat(menuItem.quantity);
  total_cost += itemCost;
} else {
  const fallback = parseFloat(menuItem.tbl_Item?.unit_price || 0);
  const itemCost = fallback * parseFloat(menuItem.quantity);
  total_cost += itemCost;
}
      }
    }
    console.log(`[scheduleMenu] Total estimated cost (weighted avg): ${total_cost.toFixed(2)}`);


    console.log(`[scheduleMenu] Total estimated FIFO cost: â‚¹${total_cost.toFixed(2)}`);

    // Cost per serving (raw, unrounded)
    const initial_raw_cost_per_serving = total_cost / menuEstimatedServings;

    const schedule = await MenuSchedule.create({
      hostel_id,
      inventory_id: ctx.inventory_id || null,
      menu_id,
      scheduled_date,
      meal_time,
      status: 'scheduled',
      estimated_servings: menuEstimatedServings,
      total_cost: total_cost, // Now FIFO-based estimate
      cost_per_serving: initial_raw_cost_per_serving, // FIFO-based per serving
    }, { transaction });

    await transaction.commit();
    res.status(201).json({ 
      success: true, 
      data: schedule, 
      message: 'Menu scheduled successfully with FIFO cost estimate' 
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Schedule menu error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
// getMenuSchedule
export const getMenuSchedule = async (req, res) => {
  try {
    const { start_date, end_date, meal_time } = req.query; // â† ADD meal_time
    const ctx = await messInventoryContext(req);

    let whereClause = inventoryOwnedWhere(ctx);

    // Date filter
    if (start_date && end_date) {
      whereClause.scheduled_date = {
        [Op.between]: [start_date, end_date]
      };
    }

    // FIX: Add meal_time filter
    if (meal_time && meal_time !== 'all') {
      whereClause.meal_time = meal_time;
    }

    const schedules = await MenuSchedule.findAll({
      where: whereClause,
      include: [
        {
          model: Menu,
          include: [
            {
              model: MenuItem,
              as: 'tbl_Menu_Items',
              required: false,
              include: [
                {
                  model: Item,
                  as: 'tbl_Item',
                  required: false,
                  include: [
                    {
                      model: ItemCategory,
                      as: 'tbl_ItemCategory',
                      required: false,
                    }
                  ]
                }
              ]
            }
          ]
        }
      ],
      order: [['scheduled_date', 'DESC'], ['meal_time', 'ASC']]
    });

    res.json({ success: true, data: schedules });

  } catch (error) {
    console.error('Get menu schedule error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateMenuSchedule = async (req, res) => {
  try {
    const { id } = req.params;
    const { menu_id, meal_time, estimated_servings, status } = req.body;
    const ctx = await messInventoryContext(req);
    const ownedWhere = inventoryOwnedWhere(ctx);

    const schedule = await MenuSchedule.findOne({ where: { id, ...ownedWhere } });
    if (!schedule) {
      return res.status(404).json({ success: false, message: "Schedule not found" });
    }

    // Recalculate cost if menu or servings change
    let total_cost = schedule.total_cost;
    let cost_per_serving = schedule.cost_per_serving;

    if (estimated_servings > 0 && (schedule.menu_id !== menu_id || schedule.estimated_servings !== estimated_servings)) {
      const menu = await Menu.findOne({
        where: { id: menu_id, ...ownedWhere },
        include: [{ model: MenuItem, as: 'tbl_Menu_Items', include: [{ model: Item, as: 'tbl_Item' }] }]
      });
      if (menu) {
        total_cost = menu.tbl_Menu_Items.reduce((sum, item) => sum + (parseFloat(item.tbl_Item.unit_price || 0) * parseFloat(item.quantity)), 0);
        cost_per_serving = total_cost / estimated_servings;
      }
    }

    await schedule.update({
      menu_id,
      meal_time,
      status,
      estimated_servings,
      total_cost,
      cost_per_serving
    });

    res.json({ success: true, data: schedule, message: "Schedule updated successfully" });
  } catch (error) {
    console.error('Update schedule error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteMenuSchedule = async (req, res) => {
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req);

    const result = await MenuSchedule.destroy({ where: { id, ...inventoryOwnedWhere(ctx) } });

    if (result === 0) {
      return res.status(404).json({ success: false, message: "Schedule not found" });
    }
    res.json({ success: true, message: "Schedule deleted successfully" });
  } catch (error) {
    console.error('Delete schedule error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// UOM MANAGEMENT
export const createUOM = async (req, res) => {
  try {
    const { name, abbreviation, type } = req.body;

    if (!name || !abbreviation || !type) {
      return res.status(400).json({
        success: false,
        message: 'Name, abbreviation, and type are required'
      });
    }

    const uom = await UOM.create({
      name,
      abbreviation,
      type
    });

    res.status(201).json({
      success: true,
      data: uom,
      message: 'UOM created successfully'
    });
  } catch (error) {
    console.error('UOM creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getUOMs = async (req, res) => {
  try {
    const { type } = req.query;

    let whereClause = {};

    if (type && type !== 'all') {
      whereClause.type = type;
    }

    const uoms = await UOM.findAll({
      where: whereClause,
      order: [['name', 'ASC']]
    });

    res.json({
      success: true,
      data: uoms
    });
  } catch (error) {
    console.error('Get UOMs error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateUOM = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, abbreviation, type } = req.body;

    const uom = await UOM.findByPk(id);
    if (!uom) {
      return res.status(404).json({
        success: false,
        message: 'UOM not found'
      });
    }

    await uom.update({ name, abbreviation, type });

    res.json({
      success: true,
      data: uom,
      message: 'UOM updated successfully'
    });
  } catch (error) {
    console.error('UOM update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteUOM = async (req, res) => {
  try {
    const { id } = req.params;

    const uom = await UOM.findByPk(id);
    if (!uom) {
      return res.status(404).json({
        success: false,
        message: 'UOM not found'
      });
    }

    // Check if UOM is being used
    const itemCount = await Item.count({ where: { unit_id: id } });

    if (itemCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete UOM that is being used'
      });
    }

    await uom.destroy();
    res.json({
      success: true,
      message: 'UOM deleted successfully'
    });
  } catch (error) {
    console.error('UOM deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// MENU COST CALCULATION
export const calculateMenuCost = async (req, res) => {
  try {
    const { menu_id } = req.params;
    const ctx = await messInventoryContext(req);

    const menu = await Menu.findOne({
      where: { id: menu_id, ...inventoryOwnedWhere(ctx) },
      include: [
        {
          model: MenuItem,
          as: 'tbl_Menu_Items',
          include: [
            {
              model: Item,
              as: 'tbl_Item',
              attributes: ['id', 'name', 'unit_price']
            }
          ]
        }
      ]
    });

    if (!menu) {
      return res.status(404).json({
        success: false,
        message: 'Menu not found'
      });
    }

    let totalCost = 0;
    const itemCosts = menu.tbl_Menu_Items.map(menuItem => {
      const itemCost = parseFloat(menuItem.quantity) * parseFloat(menuItem.tbl_Item.unit_price || 0);
      totalCost += itemCost;

      return {
        item_id: menuItem.tbl_Item.id,
        item_name: menuItem.tbl_Item.name,
        quantity: menuItem.quantity,
        unit: menuItem.unit,
        unit_price: menuItem.tbl_Item.unit_price,
        total_cost: itemCost
      };
    });

    const costPerServing = menu.estimated_servings > 0 ? totalCost / menu.estimated_servings : 0;

    res.json({
      success: true,
      data: {
        menu_id: menu.id,
        menu_name: menu.name,
        total_cost: totalCost,
        estimated_servings: menu.estimated_servings,
        cost_per_serving: costPerServing,
        item_costs: itemCosts
      }
    });
  } catch (error) {
    console.error('Menu cost calculation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// DASHBOARD AND STATISTICS
export const getMessDashboardStats = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);

    const totalMenus = await Menu.count({ where: inventoryOwnedWhere(ctx) });
    const totalItems = await Item.count();

    // Low stock items
    const lowStockCount = await ItemStock.count({
      where: {
        ...(await stockScopeFromContext(ctx)),
        [Op.where]: sequelize.where(
          sequelize.col('current_stock'),
          Op.lte,
          sequelize.col('minimum_stock')
        )
      }
    });

    res.json({
      success: true,
      data: {
        totalMenus,
        totalItems,
        lowStockCount
      }
    });
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getMonthlyExpensesChartData = async (req, res) => {
  try {
    const { month, year } = req.query; // Expect month (1-12) and year
    const ctx = await messInventoryContext(req);

    if (!month || !year) {
      return res.status(400).json({ success: false, message: 'Month and year are required query parameters.' });
    }

    const period = billingMonth(month, year);
    const policy = ctx.inventory_id ? await inventoryPolicy(ctx.inventory_id, period.start) : null;
    const members = policy ? ctx.hostel_ids.filter(id => policy.hostel_ids.includes(id)) : ctx.hostel_ids;
    const hosts = policy?.mode === 'shared' ? members.slice(0, 1) : members;
    const calculations = await Promise.all(hosts.map(id => getMessCalculation(id, period.month, period.year)));
    const expenseTotals = new Map();
    for (const calc of calculations) {
      for (const row of calc.expenses || []) {
        expenseTotals.set(row.name, (expenseTotals.get(row.name) || 0) + Number(row.amount || 0));
      }
    }
    const foodConsumptionCosts = expenseTotals.get('Rice & Grocery') || 0;
    const otherMessExpenses = [...expenseTotals.entries()]
      .filter(([name]) => name !== 'Rice & Grocery')
      .map(([expense_type_name, total_amount]) => ({ expense_type_name, total_amount }));

    // Combine and format data
    const labels = [];
    const data = [];
    let totalMonthlyExpense = 0;

    if (foodConsumptionCosts > 0) {
      labels.push('Food Ingredients');
      data.push(parseFloat(foodConsumptionCosts));
      totalMonthlyExpense += parseFloat(foodConsumptionCosts);
    }

    otherMessExpenses.forEach(exp => {
      labels.push(exp.expense_type_name);
      data.push(parseFloat(exp.total_amount));
      totalMonthlyExpense += parseFloat(exp.total_amount);
    });

    res.json({
      success: true,
      data: {
        labels,
        datasets: [{
          label: 'Monthly Expenses (₹)',
          data,
          backgroundColor: [
            'rgba(255, 99, 132, 0.6)', 'rgba(54, 162, 235, 0.6)', 'rgba(255, 206, 86, 0.6)',
            'rgba(75, 192, 192, 0.6)', 'rgba(153, 102, 255, 0.6)', 'rgba(255, 159, 64, 0.6)',
            'rgba(199, 199, 199, 0.6)', 'rgba(83, 102, 103, 0.6)'
          ],
          borderColor: [
            'rgba(255, 99, 132, 1)', 'rgba(54, 162, 235, 1)', 'rgba(255, 206, 86, 1)',
            'rgba(75, 192, 192, 1)', 'rgba(153, 102, 255, 1)', 'rgba(255, 159, 64, 1)',
            'rgba(199, 199, 199, 1)', 'rgba(83, 102, 103, 1)'
          ],
          borderWidth: 1,
        }]
      },
      totalMonthlyExpense: totalMonthlyExpense.toFixed(2),
      message: 'Monthly expenses chart data fetched successfully'
    });

  } catch (error) {
    console.error('Error fetching monthly expenses chart data:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// NEW: API for Item Stock Chart Data (Top 10 items by quantity)
export const getItemStockChartData = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    console.log(`[Chart Data] Fetching item stock data for inventory ${scope.inventory_id}`);

    const itemStocks = await ItemStock.findAll({
      where: scope,
      attributes: [
        'item_id',
        'current_stock',
      ],
      include: [{
        model: Item,
        attributes: ['name'],
        required: true,
        include: [{
          model: UOM,
          as: 'UOM',
          attributes: ['abbreviation'],
          required: false
        }]
      }],
      order: [['current_stock', 'DESC']], // Order by current stock to get top items
      limit: 10, // Limit to top 10 items for the chart
      raw: true,
      nest: true // Return nested results for easy access to Item.name, Item.UOM.abbreviation
    });

    // Format for Chart.js
    const labels = itemStocks.map(stock => `${stock.Item.name} (${stock.Item.UOM.abbreviation})`);
    const data = itemStocks.map(stock => parseFloat(stock.current_stock));

    res.json({
      success: true,
      data: {
        labels,
        datasets: [{
          label: 'Current Stock Quantity',
          data,
          backgroundColor: 'rgba(75, 192, 192, 0.6)',
          borderColor: 'rgba(75, 192, 192, 1)',
          borderWidth: 1,
        }]
      },
      message: 'Item stock chart data fetched successfully'
    });

  } catch (error) {
    console.error('Error fetching item stock chart data:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// STOCK MANAGEMENT - Updated for FIFO
export const updateItemStock = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;
    const { item_id, quantity, unit_price, purchase_date, expiry_date } = req.body;

    // Validate inputs
    if (!item_id || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0 || !Number.isFinite(Number(unit_price)) || Number(unit_price) < 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Item, positive quantity, and a non-negative unit price are required.' });
    }

    // Ensure Item and Hostel exist
    const scope = await stockScopeFromContext(ctx, transaction);
    const links = await loadHistoricalStockItemLinks(scope.inventory_id, transaction);
    const itemError = historicalStockItemError(links, item_id);
    if (itemError) {
      await transaction.rollback();
      return res.status(409).json({ success: false, message: itemError });
    }
    const item = await Item.findByPk(item_id, { transaction });
    if (!item) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    const hostel = await Hostel.findByPk(hostel_id, { transaction });
    if (!hostel) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Hostel not found' });
    }

    // Update or create ItemStock with the user's hostel_id
    let itemStock = await ItemStock.findOne({ where: { item_id, ...scope }, transaction });
    if (itemStock) {
      await itemStock.update(
        {
          current_stock: parseFloat(itemStock.current_stock) + parseFloat(quantity),
          last_purchase_date: purchase_date || new Date()
        },
        { transaction }
      );
    } else {
      itemStock = await ItemStock.create(
        {
          item_id,
          hostel_id, ...scope,
          current_stock: quantity,
          minimum_stock: 0,
          last_purchase_date: purchase_date || new Date()
        },
        { transaction }
      );
    }

    // Create InventoryBatch with the user's hostel_id
    const batch = await InventoryBatch.create(
      {
        item_id,
        hostel_id, ...scope,
        quantity_purchased: parseFloat(quantity),
        quantity_remaining: parseFloat(quantity),
        unit_price: parseFloat(unit_price),
        purchase_date: purchase_date || new Date(),
        expiry_date: expiry_date || null,
        status: 'active'
      },
      { transaction }
    );

    await transaction.commit();
    res.json({ success: true, message: 'Stock and batch updated', data: { itemStock, batch } });
  } catch (error) {
    await transaction.rollback();
    console.error('Update stock error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const editItemStockDetails = async (req, res) => {
  const itemId = Number(req.params.item_id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return res.status(400).json({ success: false, message: 'A valid item ID is required.' });
  }

  const { name, category_id, unit_id, current_stock, minimum_stock, unit_rate, rate_edited } = req.body;
  const hasAnyUpdate = [name, category_id, unit_id, current_stock, minimum_stock, unit_rate].some((value) => value !== undefined);
  if (!hasAnyUpdate) {
    return res.status(400).json({ success: false, message: 'Provide at least one item or stock field to update.' });
  }

  const trimmedName = name !== undefined ? String(name).trim() : undefined;
  if (trimmedName !== undefined && !trimmedName) {
    return res.status(400).json({ success: false, message: 'Item name cannot be empty.' });
  }
  if (category_id !== undefined && (!Number.isInteger(Number(category_id)) || Number(category_id) <= 0)) {
    return res.status(400).json({ success: false, message: 'Choose a valid category.' });
  }
  if (unit_id !== undefined && (!Number.isInteger(Number(unit_id)) || Number(unit_id) <= 0)) {
    return res.status(400).json({ success: false, message: 'Choose a valid unit.' });
  }
  if (current_stock !== undefined && (!Number.isFinite(Number(current_stock)) || Number(current_stock) < 0)) {
    return res.status(400).json({ success: false, message: 'Current stock must be zero or a positive number.' });
  }
  if (minimum_stock !== undefined && (!Number.isFinite(Number(minimum_stock)) || Number(minimum_stock) < 0)) {
    return res.status(400).json({ success: false, message: 'Minimum stock must be zero or a positive number.' });
  }
  if (unit_rate !== undefined && (!Number.isFinite(Number(unit_rate)) || Number(unit_rate) < 0)) {
    return res.status(400).json({ success: false, message: 'Unit rate must be zero or a positive number.' });
  }

  const transaction = await sequelize.transaction();
  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;
    const scope = await stockScopeFromContext(ctx, transaction);
    const item = await Item.findByPk(itemId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!item) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Item not found.' });
    }

    if (current_stock !== undefined || unit_rate !== undefined) {
      const links = await loadHistoricalStockItemLinks(scope.inventory_id, transaction);
      const itemError = historicalStockItemError(links, itemId);
      if (itemError) {
        await transaction.rollback();
        return res.status(409).json({ success: false, message: itemError });
      }
    }

    const itemUpdates = {};
    if (trimmedName !== undefined && trimmedName !== item.name) {
      itemUpdates.name = trimmedName;
    }
    if (category_id !== undefined && Number(category_id) !== Number(item.category_id)) {
      const category = await ItemCategory.findByPk(Number(category_id), { transaction });
      if (!category) {
        await transaction.rollback();
        return res.status(404).json({ success: false, message: 'Category not found.' });
      }
      itemUpdates.category_id = Number(category_id);
    }
    if (unit_id !== undefined && Number(unit_id) !== Number(item.unit_id)) {
      const uom = await UOM.findByPk(Number(unit_id), { transaction });
      if (!uom) {
        await transaction.rollback();
        return res.status(404).json({ success: false, message: 'Unit not found.' });
      }
      itemUpdates.unit_id = Number(unit_id);
    }
    if (Object.keys(itemUpdates).length > 0) {
      await item.update(itemUpdates, { transaction });
    }

    let itemStock = await ItemStock.findOne({
      where: { item_id: itemId, ...scope },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!itemStock) {
      const hostel = await Hostel.findByPk(hostel_id, { transaction });
      if (!hostel) {
        await transaction.rollback();
        return res.status(404).json({ success: false, message: 'Hostel not found.' });
      }
      itemStock = await ItemStock.create({
        item_id: itemId,
        hostel_id,
        ...scope,
        current_stock: 0,
        minimum_stock: 0,
      }, { transaction });
    }

    const activeBatches = await InventoryBatch.findAll({
      where: { item_id: itemId, ...scope, status: 'active', quantity_remaining: { [Op.gt]: 0 } },
      order: [['purchase_date', 'ASC'], ['id', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const currentBatchTotal = activeBatches.reduce((sum, batch) => sum + Number(batch.quantity_remaining), 0);
    const currentBatchValue = activeBatches.reduce(
      (sum, batch) => sum + Number(batch.quantity_remaining) * Number(batch.unit_price),
      0
    );
    const currentWeightedRate = currentBatchTotal > 0 ? currentBatchValue / currentBatchTotal : Number(item.unit_price || 0);

    const targetStock = current_stock !== undefined
      ? Number(Number(current_stock).toFixed(2))
      : Number(itemStock.current_stock);
    const targetMinStock = minimum_stock !== undefined
      ? Number(Number(minimum_stock).toFixed(2))
      : Number(itemStock.minimum_stock);
    const hasRate = unit_rate !== undefined;
    const targetRate = hasRate ? Number(unit_rate) : currentWeightedRate;
    const shouldUpdateRate = hasRate && (
      rate_edited === true
      || Math.abs(targetRate - Number(currentWeightedRate.toFixed(2))) > 1e-4
    );

    if (current_stock !== undefined || shouldUpdateRate) {
      if (targetStock === 0) {
        for (const batch of activeBatches) {
          await batch.update({ quantity_remaining: 0, status: 'depleted' }, { transaction });
        }
      } else {
        const diff = Number((targetStock - currentBatchTotal).toFixed(8));
        if (diff > 1e-8) {
          const createdBatch = await InventoryBatch.create({
            item_id: itemId,
            hostel_id,
            ...scope,
            quantity_purchased: Number(diff.toFixed(2)),
            quantity_remaining: diff,
            unit_price: shouldUpdateRate ? targetRate : currentWeightedRate,
            purchase_date: schoolToday(),
            status: 'active',
          }, { transaction });
          activeBatches.push(createdBatch);
        } else if (diff < -1e-8) {
          for (const { batch, remaining } of allocateWeightedStockIssue(activeBatches, Number((-diff).toFixed(8)))) {
            batch.quantity_remaining = remaining;
            if (remaining <= 0) {
              batch.status = 'depleted';
            }
            await batch.save({ transaction });
          }
        }

        if (shouldUpdateRate) {
          for (const batch of activeBatches) {
            if (Number(batch.quantity_remaining) > 0 && batch.status === 'active') {
              await batch.update({ unit_price: targetRate }, { transaction });
            }
          }
        }
      }
    }

    await itemStock.update({
      current_stock: targetStock,
      minimum_stock: targetMinStock,
      last_updated: new Date(),
    }, { transaction });

    await transaction.commit();
    res.json({
      success: true,
      message: 'Item stock details updated successfully',
      data: { item, itemStock },
    });
  } catch (error) {
    if (!transaction.finished) {
      await transaction.rollback();
    }
    console.error('Edit item stock details error:', error);
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

export const createBulkStock = async (req, res) => {
  const { stocks } = req.body;

  if (!Array.isArray(stocks) || stocks.length === 0) {
    return res.status(400).json({ success: false, message: 'No stock records provided for import' });
  }

  const transaction = await sequelize.transaction();
  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;
    const scope = await stockScopeFromContext(ctx, transaction);
    const links = await loadHistoricalStockItemLinks(scope.inventory_id, transaction);
    const itemIds = [...new Set(stocks.filter((row) => row.item_id).map((row) => row.item_id))];
    const itemNames = [...new Set(stocks.filter((row) => row.item_name).map((row) => String(row.item_name).trim().toLowerCase()))];

    const itemsById = new Map(
      (itemIds.length ? await Item.findAll({ where: { id: itemIds }, transaction }) : []).map((item) => [item.id, item])
    );

    const itemsByName = new Map(
      (itemNames.length ? await Item.findAll({ where: { name: itemNames }, transaction }) : []).map((item) => [String(item.name).trim().toLowerCase(), item])
    );

    const created = [];
    const errors = [];

    for (let index = 0; index < stocks.length; index += 1) {
      const row = stocks[index];
      const rowNumber = index + 2;
      const itemIdFromRow = row.item_id;
      const itemNameFromRow = row.item_name ? String(row.item_name).trim() : '';
      const quantity = Number(row.quantity);
      const unit_price = Number(row.unit_price);
      const purchase_date = row.purchase_date || new Date();
      const expiry_date = row.expiry_date || null;

      let item = null;
      if (itemIdFromRow) {
        item = itemsById.get(itemIdFromRow);
      }

      if (!item && itemNameFromRow) {
        item = itemsByName.get(itemNameFromRow.toLowerCase());
      }

      if (!item) {
        errors.push({ row: rowNumber, message: `Item not found: ${itemNameFromRow || itemIdFromRow || 'unknown'}` });
        continue;
      }

      if (!itemNameFromRow || Number.isNaN(quantity) || Number.isNaN(unit_price) || quantity <= 0 || unit_price < 0) {
        errors.push({ row: rowNumber, message: 'Missing or invalid quantity, unit price, or item name' });
        continue;
      }

      const itemError = historicalStockItemError(links, item.id);
      if (itemError) {
        errors.push({ row: rowNumber, message: itemError });
        continue;
      }

      let itemStock = await ItemStock.findOne({ where: { item_id: item.id, ...scope }, transaction });
      if (itemStock) {
        itemStock = await itemStock.update(
          {
            current_stock: parseFloat(itemStock.current_stock) + parseFloat(quantity),
            last_purchase_date: purchase_date
          },
          { transaction }
        );
      } else {
        itemStock = await ItemStock.create(
          {
            item_id: item.id,
            hostel_id, ...scope,
            current_stock: quantity,
            minimum_stock: 0,
            last_purchase_date: purchase_date
          },
          { transaction }
        );
      }

      await InventoryBatch.create(
        {
          item_id: item.id,
          hostel_id, ...scope,
          quantity_purchased: parseFloat(quantity),
          quantity_remaining: parseFloat(quantity),
          unit_price: parseFloat(unit_price),
          purchase_date,
          expiry_date,
          status: 'active'
        },
        { transaction }
      );

      created.push({ item_id: item.id, item_name: item.name });
    }

    await transaction.commit();
    res.status(201).json({
      success: true,
      data: {
        created: created.length,
        errors
      },
      message: `${created.length} stock record(s) imported successfully`
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Bulk stock import error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getItemStock = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);
    const { low_stock } = req.query;

    const query = `
      WITH LastPurchase AS (
        SELECT
          it.item_id,
          it.store_id,
          it.quantity,
          it.unit_price,
          it.transaction_date,
          ROW_NUMBER() OVER (PARTITION BY it.item_id ORDER BY it.transaction_date DESC, it.id DESC) as rn
        FROM \`tbl_inventorytransaction\` AS it
        WHERE it.transaction_type = 'purchase' AND it.inventory_id = :inventory_id
      ),
      BatchRate AS (
        SELECT item_id, SUM(quantity_remaining * unit_price) / NULLIF(SUM(quantity_remaining), 0) AS average_unit_price
        FROM \`tbl_inventorybatch\`
        WHERE inventory_id = :inventory_id AND status = 'active' AND quantity_remaining > 0
        GROUP BY item_id
      ),
      FifoBatch AS (
        SELECT
          ib.item_id,
          ib.unit_price AS fifo_unit_price,
          ib.quantity_remaining AS fifo_batch_remaining,
          ROW_NUMBER() OVER (PARTITION BY ib.item_id ORDER BY ib.purchase_date ASC, ib.id ASC) AS rn
        FROM \`tbl_inventorybatch\` AS ib
        WHERE ib.inventory_id = :inventory_id
          AND ib.status = 'active'
          AND ib.quantity_remaining > 0
      )
      SELECT
        stock.*,
        item.name AS "Item.name",
        item.category_id AS "Item.category_id",
        category.name AS "Item.tbl_ItemCategory.name",
        uom.abbreviation AS "Item.UOM.abbreviation",
        item.unit_id AS "Item.unit_id",
        item.unit_price AS "Item.base_unit_price", -- Added base unit price from Item model
        lp.quantity as last_bought_qty,
        lp.unit_price as last_bought_unit_price,
        (lp.quantity * lp.unit_price) as last_bought_overall_cost,
        store.name as last_bought_store_name,
        lp.store_id as last_bought_store_id,
        fb.fifo_unit_price,
        fb.fifo_batch_remaining,
        br.average_unit_price
      FROM \`tbl_itemstock\` AS stock
      JOIN \`tbl_item\` AS item ON item.id = stock.item_id
      LEFT JOIN \`tbl_itemcategory\` AS category ON category.id = item.category_id
      LEFT JOIN \`tbl_uom\` as uom ON uom.id = item.unit_id
      LEFT JOIN (SELECT * FROM LastPurchase WHERE rn = 1) AS lp ON lp.item_id = stock.item_id
      LEFT JOIN \`tbl_store\` AS store ON store.id = lp.store_id
      LEFT JOIN FifoBatch AS fb ON fb.item_id = stock.item_id AND fb.rn = 1
      LEFT JOIN BatchRate AS br ON br.item_id = stock.item_id
      WHERE stock.inventory_id = :inventory_id
      ${low_stock === 'true' ? "AND stock.current_stock <= stock.minimum_stock" : ""}
      ORDER BY item.name ASC;
    `;
    // --- END MODIFIED QUERY ---

    const itemStocks = await sequelize.query(query, {
      replacements: scope,
      type: sequelize.QueryTypes.SELECT,
      nest: false
    });

    // --- MODIFIED DATA MAPPING ---
    const formattedData = itemStocks.map(stock => {
      // Match the weighted rate used by consumption; preserve legitimate zero-cost stock.
      const effectiveUnitPrice = stock.average_unit_price
        ?? stock.last_bought_unit_price
        ?? stock['Item.base_unit_price']
        ?? 0;
      return {
        id: stock.id,
        inventory_id: stock.inventory_id,
        item_id: stock.item_id,
        hostel_id: stock.hostel_id,
        current_stock: parseFloat(stock.current_stock),
        minimum_stock: parseFloat(stock.minimum_stock),
        last_purchase_date: stock.last_purchase_date,
        last_updated: stock.last_updated,
        last_bought_qty: parseFloat(stock.last_bought_qty || 0),
        last_bought_unit_price: parseFloat(stock.last_bought_unit_price || 0),
        last_bought_overall_cost: parseFloat(stock.last_bought_overall_cost || 0),
        last_bought_store_name: stock.last_bought_store_name,
        last_bought_store_id: stock.last_bought_store_id,
        fifo_unit_price: parseFloat(stock.fifo_unit_price || 0), // Current FIFO batch unit price
        fifo_batch_remaining: parseFloat(stock.fifo_batch_remaining || 0), // Quantity in that FIFO batch
        effective_unit_price: parseFloat(effectiveUnitPrice), // The price to show in the main list
        Item: {
          id: stock.item_id,
          name: stock['Item.name'],
          category_id: stock['Item.category_id'],
          unit_id: stock['Item.unit_id'],
          unit_price: parseFloat(stock['Item.base_unit_price'] || 0), // Base item unit price
          tbl_ItemCategory: { name: stock['Item.tbl_ItemCategory.name'] },
          UOM: { abbreviation: stock['Item.UOM.abbreviation'] }
        }
      };
    });

    res.json({ success: true, data: formattedData });
  } catch (error) {
    console.error('Item stock fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getDailyConsumption = async (req, res) => {
  try {
    const { date, meal_type, item_id } = req.query;
    const ctx = await messInventoryContext(req);

    let whereClause = await consumptionWhereForContext(ctx, date);

    if (date) whereClause.consumption_date = date;
    if (meal_type) whereClause.meal_type = meal_type;
    if (item_id) whereClause.item_id = item_id;

    const consumptions = await DailyConsumption.findAll({
      where: whereClause,
      include: [
        {
          model: Item, as: 'tbl_Item',
          include: [{
            model: ItemCategory,
            as: 'tbl_ItemCategory'
          }]
        },
        {
          model: User,
          as: 'RecordedBy',
          attributes: ['userId', 'userName']
        },
        {
          model: ConsumptionLog,
          as: 'ConsumptionLogs',
          required: false,
          include: [
            {
              model: InventoryBatch,
              as: 'tbl_inventorybatch',
              required: false
            }
          ]
        }
      ],
      order: [['consumption_date', 'DESC'], ['createdAt', 'DESC']]
    });

    res.json({
      success: true,
      data: consumptions.map(row => ({ ...row.toJSON(), Item: row.tbl_Item, ConsumptionRecordedBy: row.RecordedBy }))
    });
  } catch (error) {
    console.error('Daily consumption fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const _recordBulkConsumptionLogic = async (consumptions, hostel_id, user_id, transaction, inventoryId = null) => {
  console.log("[WEIGHTED-AVG] === Starting weighted-average consumption processing ===");
  console.log("[WEIGHTED-AVG] Payload:", JSON.stringify(consumptions, null, 2));

  const scopeTarget = inventoryId ? { inventory_id: inventoryId } : hostel_id;
  const scope = await inventoryScope(scopeTarget, transaction);
  const policies = new Map();
  const claimed = new Set();
  const checkedMonths = new Set();
  const checkedDates = new Set();
  for (const entry of consumptions) {
    const date = datePeriod(entry.consumption_date || schoolToday()).date;
    const policy = await consumptionPolicy(
      hostel_id || { inventory_id: scope.inventory_id },
      date,
      transaction
    );
    if (policy.inventory_id && Number(policy.inventory_id) !== Number(scope.inventory_id)) {
      throw Object.assign(new Error('This hostel used a different inventory for the billing period.'), { status: 409 });
    }
    const month = date.slice(0, 7);
    if (!checkedMonths.has(month)) {
      await assertDailyConsumptionAllowed(policy, hostel_id, date, transaction);
      checkedMonths.add(month);
    }
    const entryType = entry.meal_type === DAILY_TOTAL ? DAILY_TOTAL : 'meal';
    const dateKey = `${date}:${entryType}`;
    const otherType = entryType === DAILY_TOTAL ? 'meal' : DAILY_TOTAL;
    if (checkedDates.has(`${date}:${otherType}`)) {
      throw Object.assign(new Error('Submit one type of consumption entry per date.'), { status: 400 });
    }
    if (!checkedDates.has(dateKey)) {
      if (entryType === DAILY_TOTAL && policy.mode === 'hostel') {
        await assertBillingOpen({ ...policy, hostel_ids: [hostel_id] }, date, transaction);
      }
      await assertDailyEntryCompatible(policy, hostel_id, date, entryType, transaction);
      checkedDates.add(dateKey);
    }
    policies.set(date, policy);
    if (policy.mode === 'shared') {
      if (date > schoolToday()) throw Object.assign(new Error('Record actual shared consumption on or before today.'), { status: 400 });
      const meal = entry.meal_type || 'snacks';
      const key = `${date}:${meal}`;
      if (!claimed.has(key)) {
        const existing = await DailyConsumption.findOne({ where: { inventory_id: policy.inventory_id, consumption_date: date, meal_type: meal, quantity_consumed: { [Op.gt]: 0 } }, transaction, lock: transaction.LOCK.UPDATE });
        if (existing) throw Object.assign(new Error(`This inventory already has consumption for ${meal} on ${date}. Review that entry instead of deducting stock again.`), { status: 409 });
        await InventoryMealEntry.create({ inventory_id: policy.inventory_id, date, meal_type: meal, recorded_by: user_id }, { transaction });
        claimed.add(key);
      }
    }
  }
  const lowStockItems = [];
  const createdDailyConsumptions = [];

  for (const payload of consumptions) {
    // payload may specify total quantity_consumed or provide per-student and servings
    const { item_id, quantity_consumed, unit, consumption_date, meal_type, qty_per_serving, servings } = payload;

    // compute requested quantity
    let requestedQty = parseFloat(quantity_consumed || 0);
    if ((!requestedQty || requestedQty <= 0) && qty_per_serving && servings) {
      requestedQty = parseFloat(qty_per_serving) * parseFloat(servings);
    }

    console.log(`\n[WEIGHTED-AVG] â†’ Item ${item_id} | Requested qty: ${requestedQty} (raw ${quantity_consumed} perStudent ${qty_per_serving} servings ${servings})`);

    if (!item_id || !requestedQty || requestedQty <= 0) {
      throw new Error("Invalid consumption data: item_id and a positive quantity_consumed are required.");
    }

    const requiredQty = Number(requestedQty.toFixed(2));
    if (!Number.isFinite(requiredQty) || requiredQty <= 0) throw new Error('Issue quantity must be at least 0.01 stock units.');

    // Determine unit id
    let unitId = unit;
    if (!unitId) {
      const item = await Item.findByPk(item_id, { transaction });
      if (!item || !item.unit_id) throw new Error(`Cannot determine unit for item_id ${item_id}.`);
      unitId = item.unit_id;
    }

    // Load all active batches
    const batches = await InventoryBatch.findAll({
      where: { item_id, ...scope, status: "active", quantity_remaining: { [Op.gt]: 0 } },
      order: [["purchase_date", "ASC"], ["id", "ASC"]],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    console.log(`[WEIGHTED-AVG] Found ${batches.length} active batch(es).`);
    batches.forEach((batch, idx) => {
      console.log(`  Batch ${idx + 1}: id=${batch.id}, remaining=${batch.quantity_remaining}, unit_price=${batch.unit_price}`);
    });

    if (!batches.length) throw new Error(`No active batches for item_id ${item_id}`);

    const availableQty = batches.reduce((sum, batch) => sum + parseFloat(batch.quantity_remaining), 0);
    console.log(`[WEIGHTED-AVG] Total available qty: ${availableQty}`);
    if (Number(availableQty.toFixed(8)) < requiredQty) throw new Error(`Not enough stock for item ${item_id}. Needed ${requiredQty}, available ${availableQty}`);

    const totalValue = batches.reduce(
      (sum, batch) => sum + parseFloat(batch.quantity_remaining) * parseFloat(batch.unit_price),
      0,
    );
    const averageUnitCost = totalValue / availableQty;
    const totalCost = averageUnitCost * requiredQty;
    console.log(`[WEIGHTED-AVG] Weighted average unit cost: ${averageUnitCost.toFixed(4)} | Total cost: ${totalCost.toFixed(4)}`);

    const batchBreakdown = [];
    let cumulativeCost = 0;
    let loggedCost = 0;
    for (const { batch, used, remaining } of allocateWeightedStockIssue(batches, requiredQty)) {
      batch.quantity_remaining = remaining;

      if (batch.quantity_remaining <= 0) {
        console.log(`[WEIGHTED-AVG] Batch ${batch.id} depleted.`);
        batch.status = "depleted";
      } else {
        console.log(`[WEIGHTED-AVG] Batch ${batch.id} remaining after deduction: ${batch.quantity_remaining}.`);
      }
      await batch.save({ transaction });

      cumulativeCost += used * averageUnitCost;
      const totalLoggedCost = Math.round(cumulativeCost * 100);
      batchBreakdown.push({
        batch_id: batch.id,
        quantity_used: used,
        cost: (totalLoggedCost - loggedCost) / 100,
      });
      loggedCost = totalLoggedCost;
    }

    const policy = policies.get(datePeriod(consumption_date || schoolToday()).date);
    const dailyConsumption = await DailyConsumption.create({
      hostel_id: policy.mode === 'shared' ? null : hostel_id,
      ...scope,
      item_id,
      consumption_date: consumption_date || new Date(),
      quantity_consumed: requiredQty,
      unit: unitId,
      meal_type: meal_type || "snacks",
      recorded_by: user_id,
      total_cost: totalCost,
    }, { transaction });

    createdDailyConsumptions.push(dailyConsumption);
    const { month, year } = datePeriod(consumption_date || schoolToday());
    const [restockPlan, created] = await RestockPlan.findOrCreate({
      where: { ...scope, item_id, month, year },
      defaults: {
        hostel_id: hostel_id || policy.hostel_ids[0],
        ...scope,
        item_id,
        month,
        year,
        quantity_needed: requiredQty,
        last_consumed_at: consumption_date || new Date(),
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!created) {
      await restockPlan.increment('quantity_needed', { by: requiredQty, transaction });
      await restockPlan.update({ last_consumed_at: consumption_date || new Date() }, { transaction });
    }

    console.log(`[WEIGHTED-AVG] DailyConsumption #${dailyConsumption.id}: total_cost=${totalCost.toFixed(4)}, quantity=${requiredQty}`);
    batchBreakdown.forEach((entry, idx) => {
      console.log(`  â””â”€ Batch ${entry.batch_id}: qty ${entry.quantity_used}, cost ${entry.cost.toFixed(4)}`);
    });

    // Record breakdown logs
    for (const entry of batchBreakdown) {
      await ConsumptionLog.create({
        daily_consumption_id: dailyConsumption.id,
        batch_id: entry.batch_id,
        quantity_consumed: entry.quantity_used,
        cost: entry.cost,
        meal_type: meal_type || "snacks",
      }, { transaction });
    }

    // Update ItemStock
    const stock = await ItemStock.findOne({
      where: { item_id, ...scope },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!stock) throw new Error(`ItemStock missing for item ${item_id} (hostel ${hostel_id})`);

    stock.current_stock = parseFloat(stock.current_stock) - requiredQty;
    stock.last_updated = new Date();
    await stock.save({ transaction });

    console.log(`[WEIGHTED-AVG] Updated ItemStock â†’ New balance: ${stock.current_stock}`);

    if (stock.current_stock <= parseFloat(stock.minimum_stock)) {
      const info = await Item.findByPk(item_id, {
        include: [{ model: UOM, as: "UOM" }],
        transaction,
      });
      if (info) {
        lowStockItems.push({
          name: info.name,
          current_stock: stock.current_stock,
          unit: info.UOM ? info.UOM.abbreviation : "units",
          minimum_stock: stock.minimum_stock,
        });
      }
    }
  }

  console.log("[WEIGHTED-AVG] === Finished weighted-average consumption processing ===");
  return { lowStockItems, createdDailyConsumptions };
};
// Add this to your messController.js
export const getItemFIFOPrice = async (req, res) => {
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    const batches = await InventoryBatch.findAll({
      where: { item_id: id, ...scope, status: "active", quantity_remaining: { [Op.gt]: 0 } },
      attributes: ["quantity_remaining", "unit_price"],
    });

    let average = 0;
    if (batches.length) {
      const qty = batches.reduce((sum, batch) => sum + parseFloat(batch.quantity_remaining), 0);
      const value = batches.reduce((sum, batch) => sum + parseFloat(batch.quantity_remaining) * parseFloat(batch.unit_price), 0);
      average = qty > 0 ? value / qty : 0;
      console.log(`[getItemAveragePrice] Item ${id}: qty=${qty.toFixed(3)}, value=${value.toFixed(2)}, avg=${average.toFixed(4)}`);
    } else {
      const item = await Item.findByPk(id, { attributes: ["unit_price"] });
      average = parseFloat(item?.unit_price || 0);
      console.warn(`[getItemAveragePrice] Item ${id}: no batches, fallback base price ${average.toFixed(2)}`);
    }

    res.json({
      success: true,
      data: {
        fifo_price: average, // keep response key for compatibility
        base_price: average,
        batch_id: null,
      },
    });
  } catch (error) {
    console.error("Error fetching weighted average price:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
// In messController.js
export const getItemBatches = async (req, res) => {
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    const batches = await InventoryBatch.findAll({
      where: {
        item_id: id,
        ...scope },
      attributes: [
        'id', 'purchase_date', 'unit_price',
        'quantity_purchased', 'quantity_remaining',
        'status', 'expiry_date'
      ],
      order: [
        ['status', 'ASC'], // Active batches first
        ['purchase_date', 'ASC'] // FIFO order
      ]
    });

    res.json({
      success: true,
      data: batches
    });
  } catch (error) {
    console.error('Error fetching batches:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
export const fetchBatchPrices = async (itemId) => {
  try {
    // Add an API endpoint to get the active batches for an item
    const response = await messAPI.getItemBatches(itemId);
    const batches = response.data.data || [];

    if (batches.length > 0) {
      // Use the oldest batch for FIFO pricing (or weighted average if preferred)
      return batches[0].unit_price;
    }
    return null;
  } catch (error) {
    console.error(`Failed to fetch batch prices for item ${itemId}:`, error);
    return null;
  }
};

// Then in the handleQuantityChange function
export const handleQuantityChange = async (itemId, value) => {
  console.log(`[CreateMenu] Quantity changed for item ${itemId} to ${value}`);

  // Only calculate if quantity > 0
  let updatedItems;

  if (value > 0) {
    setDataLoading(true);
    try {
      const itemIndex = items.findIndex(item => item.id === itemId);
      const currentItem = items[itemIndex];

      // Calculate the multi-batch price
      const batchCalculation = await calculateMultiBatchPrice(itemId, value);

      // Update the item with batch breakdown
      updatedItems = [...items];
      updatedItems[itemIndex] = {
        ...currentItem,
        quantity: value,
        multi_batch_price: batchCalculation.totalCost,
        multi_batch_breakdown: batchCalculation.batchBreakdown,
        average_unit_price: batchCalculation.averageUnitPrice,
        // Keep track of single batch price for comparison
        fifo_price: batchCalculation.batchBreakdown.length > 0
          ? batchCalculation.batchBreakdown[0].unit_price
          : null,
        fifo_batch_id: batchCalculation.batchBreakdown.length > 0
          ? batchCalculation.batchBreakdown[0].batch_id
          : null,
        is_multi_batch: batchCalculation.batchBreakdown.length > 1
      };

      console.log(`[CreateMenu] Updated item with multi-batch calculation:`,
        updatedItems[itemIndex].multi_batch_breakdown);

    } catch (error) {
      console.error(`[CreateMenu] Error in quantity change:`, error);
      message.error('Failed to calculate batch prices');

      // Simple fallback - just update quantity
      updatedItems = items.map(item =>
        item.id === itemId ? { ...item, quantity: value } : item
      );
    } finally {
      setDataLoading(false);
    }
  } else {
    // Reset everything if quantity is 0
    updatedItems = items.map(item =>
      item.id === itemId ? {
        ...item,
        quantity: 0,
        fifo_price: null,
        fifo_batch_id: null,
        multi_batch_price: null,
        multi_batch_breakdown: null,
        average_unit_price: null,
        is_multi_batch: false
      } : item
    );
  }

  setItems(updatedItems);

  // Update menuItems for cost calculation
  updateMenuItems(updatedItems);
};

// Update the updateMenuItems function to use batch prices
export const updateMenuItems = (updatedItems) => {
  console.log("[CreateMenu] Updating menu items for cost calculation");

  const selectedItems = updatedItems.filter(item => item.quantity > 0)
    .map(item => {
      // Use multi-batch price if available
      let totalCost = item.multi_batch_price;
      let unitPrice = item.average_unit_price;

      // Fallback to simple calculation if no multi-batch price
      if (totalCost === null || totalCost === undefined) {
        unitPrice = item.fifo_price !== null ? item.fifo_price : (item.unit_price || 0);
        totalCost = unitPrice * item.quantity;
      }

      console.log(`[CreateMenu] Menu item ${item.id}: Quantity=${item.quantity}, Total Cost=${totalCost}, Unit Price=${unitPrice}`);

      // Add batch breakdown for tooltip
      let batchDetails = null;
      if (item.multi_batch_breakdown && item.multi_batch_breakdown.length > 0) {
        batchDetails = item.multi_batch_breakdown.map(b =>
          `${b.quantity} Ã— â‚¹${b.unit_price} = â‚¹${b.cost}`
        ).join(', ');
      }

      return {
        item_id: item.id,
        name: item.name,
        quantity: item.quantity,
        unit: item.UOM?.abbreviation || 'unit',
        unit_price: unitPrice,
        is_fifo_price: item.fifo_price !== null,
        is_multi_batch: item.is_multi_batch,
        batch_details: batchDetails,
        category: item.tbl_ItemCategory?.name || 'N/A',
        preparation_notes: item.preparation_notes || '',
        total_cost: totalCost
      };
    });

  setMenuItems(selectedItems);

  // Log the total cost
  const totalCost = selectedItems.reduce((sum, item) => sum + item.total_cost, 0);
  console.log(`[CreateMenu] Total menu cost: ${totalCost}`);
};

// Update the `recordBulkConsumption` API handler to use the new logic
export const recordBulkConsumption = async (req, res) => {
  const { consumptions } = req.body;
  const user_id = req.user.userId;
  const transaction = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' });

  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = req.user.hostel_id || (ctx.inventory_id ? null : ctx.primary_hostel_id);
    if (!consumptions || !Array.isArray(consumptions) || consumptions.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Consumptions array is required' });
    }

    const { lowStockItems, createdDailyConsumptions } = await _recordBulkConsumptionLogic(
      consumptions,
      hostel_id,
      user_id,
      transaction,
      ctx.inventory_id
    );

    await transaction.commit();

    res.status(201).json({
      success: true,
      message: 'Consumptions recorded successfully',
      data: {
        consumptions: createdDailyConsumptions,
        lowStockItems,
      }
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Bulk consumption record error:', error);
    res.status(error.status || 500).json({
      success: false,
      message: 'Server error: ' + (error.message || 'Unknown error')
    });
  }
};

/**
 * Single-Page Daily Consumption Entry
 * Groups breakfast, lunch, snacks, dinner items into one submission payload,
 * runs weighted-average batch depletion, stock reduction, logging, and restock planning.
 */
export const recordSinglePageDailyConsumption = async (req, res) => {
  const { consumption_date, items, meals, entry_type } = req.body;
  const user_id = req.user.userId;
  const transaction = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' });

  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = req.user.hostel_id || (ctx.inventory_id ? null : ctx.primary_hostel_id);
    const stockScope = await stockScopeFromContext(ctx, transaction);
    let consumptionsList = [];

    if (entry_type === DAILY_TOTAL) {
      const date = datePeriod(consumption_date).date;
      if (date > schoolToday()) throw Object.assign(new Error('Choose today or an earlier date.'), { status: 400 });
      if (!Array.isArray(items) || !items.length || items.some(item => !Number.isSafeInteger(Number(item?.item_id))
        || Number(item.item_id) <= 0 || !/^\d+(?:\.\d{1,2})?$/.test(String(item.quantity_consumed))
        || Number(item.quantity_consumed) <= 0 || Number(item.quantity_consumed) >= 100000000)
        || new Set(items.map(item => Number(item.item_id))).size !== items.length) {
        throw Object.assign(new Error('Enter one positive total per item with up to two decimal places.'), { status: 400 });
      }
      consumptionsList = items.map(item => ({
        item_id: item.item_id, quantity_consumed: item.quantity_consumed, unit: item.unit,
        consumption_date: date, meal_type: DAILY_TOTAL,
      }));
    } else if (Array.isArray(items) && items.length > 0) {
      consumptionsList = items.map(item => ({
        ...item,
        consumption_date: item.consumption_date || consumption_date || new Date()
      }));
    } else if (meals && typeof meals === 'object') {
      const mealTypes = ['breakfast', 'lunch', 'snacks', 'dinner'];
      mealTypes.forEach(mType => {
        if (Array.isArray(meals[mType])) {
          meals[mType].forEach(item => {
            if (item.item_id && parseFloat(item.quantity_consumed) > 0) {
              consumptionsList.push({
                item_id: parseInt(item.item_id),
                quantity_consumed: parseFloat(item.quantity_consumed),
                unit: item.unit_id || item.unit,
                consumption_date: consumption_date || new Date(),
                meal_type: mType
              });
            }
          });
        }
      });
    }

    if (consumptionsList.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ 
        success: false, 
        message: 'At least one item with a valid quantity must be entered.' 
      });
    }

    // ===============================================
// Validate total requested quantity against stock
// ===============================================

// Combine quantities for the same item across all meals
const itemTotals = new Map();

for (const item of consumptionsList) {
  const itemId = parseInt(item.item_id);
  const qty = parseFloat(item.quantity_consumed || 0);

  itemTotals.set(itemId, (itemTotals.get(itemId) || 0) + qty);
}

// Validate stock
for (const [itemId, totalQty] of itemTotals.entries()) {

  const stock = await ItemStock.findOne({
    where: {
      ...stockScope,
      item_id: itemId
    },
    include: [
      {
        model: Item,
        attributes: ['name']
      }
    ],
    transaction
  });

  if (!stock) {
    await transaction.rollback();

    return res.status(400).json({
      success: false,
      message: `No stock record found for Item ID ${itemId}.`
    });
  }

  const availableStock = parseFloat(stock.current_stock || 0);

  if (totalQty > availableStock) {
    await transaction.rollback();

    return res.status(400).json({
      success: false,
      message: `${stock.Item?.name || 'Selected Item'} has only ${availableStock} ${stock.unit || ''} available, but ${totalQty} was entered.`
    });
  }
}

    const { lowStockItems, createdDailyConsumptions } = await _recordBulkConsumptionLogic(
      consumptionsList,
      hostel_id,
      user_id,
      transaction,
      ctx.inventory_id
    );

    await transaction.commit();

    const totalCost = createdDailyConsumptions.reduce((sum, c) => sum + parseFloat(c.total_cost || 0), 0);

    res.status(201).json({
      success: true,
      message: 'Single-page daily consumption recorded successfully and inventory stock updated.',
      data: {
        consumptions: createdDailyConsumptions,
        totalCost,
        itemCount: createdDailyConsumptions.length,
        lowStockItems,
      }
    });
  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error('Single-page daily consumption error:', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status || error.message.includes('stock') ? error.message : ('Server error: ' + error.message)
    });
  }
};

export const recordInventoryPurchase = async (req, res) => {
  const { items } = req.body;
  const user_id = req.user.userId;
  console.log('[API] recordInventoryPurchase CALLED at', new Date().toISOString());
  console.log('[API] Received items:', JSON.stringify(items, null, 2));

  if (!items || !Array.isArray(items) || items.length === 0) {
    console.error('[API Error] Purchase failed: Items array is missing or empty.');
    return res.status(400).json({ success: false, message: 'Items array is required.' });
  }

  const transaction = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' });
  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = ctx.primary_hostel_id;
    const scope = await stockScopeFromContext(ctx, transaction);
    const links = await loadHistoricalStockItemLinks(scope.inventory_id, transaction);
    for (const item of items) {
      const itemError = historicalStockItemError(links, item?.item_id);
      if (itemError) {
        await transaction.rollback();
        return res.status(409).json({ success: false, message: itemError });
      }
    }
    const orderNotes = req.receivedOrderReference ? `${RECEIVED_ORDER_PREFIX}${req.receivedOrderReference}\nReceipt: ${randomUUID()}` : null;
    if (orderNotes) {
      const previous = await InventoryTransaction.findAll({ where: { ...scope, store_id: items[0].store_id,
        transaction_type: 'purchase', notes: { [Op.like]: `${RECEIVED_ORDER_PREFIX}%` } }, attributes: ['notes'], transaction, lock: transaction.LOCK.UPDATE });
      if (previous.some(row => parseReceivedOrderNotes(row.notes)?.reference.toLowerCase() === req.receivedOrderReference.toLowerCase())) {
        await transaction.rollback();
        return res.status(409).json({ success: false, message: 'This supplier/order reference has already been received. Stock was not added again.' });
      }
    }
    const createdBatches = [];
    for (const item of items) {
      console.log(`[API LOOP] --- Processing item_id: ${item.item_id} ---`);

      // 1. Validate Item Data
      if (!item.item_id || !item.quantity || item.unit_price === undefined || !item.store_id) {
        throw new Error(`Missing required fields in item: ${JSON.stringify(item)}`);
      }
      if (!Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || !Number.isFinite(Number(item.unit_price)) || Number(item.unit_price) < 0) {
        throw new Error('Purchase quantities must be positive and prices must be non-negative.');
      }
      console.log('[API LOOP] Step 1: Basic validation passed.');

      // 2. Validate Item Exists with its UOM
      const itemRecord = await Item.findByPk(item.item_id, { 
        include: [{ model: UOM, as: 'UOM', required: false }],
        transaction 
      });
      if (!itemRecord) {
        throw new Error(`Item with ID ${item.item_id} not found.`);
      }
      console.log(`[API LOOP] Step 2: Found item "${itemRecord.name}" in DB with unit_id=${itemRecord.unit_id}.`);

      // 3. Validate Store Exists
      const storeRecord = await Store.findByPk(item.store_id, { transaction });
      if (!storeRecord) {
        throw new Error(`Store with ID ${item.store_id} not found.`);
      }
      console.log(`[API LOOP] Step 3: Found store "${storeRecord.name}" in DB.`);

      // 4. Validate Unit (UOM) - Use item's unit_id if available
      console.log(`[API LOOP] Step 4: Validating unit. Item unit_id=${itemRecord.unit_id}, received unit="${item.unit}".`);
      let uomRecord;
      if (itemRecord.unit_id) {
        uomRecord = await UOM.findByPk(itemRecord.unit_id, { transaction });
        if (!uomRecord) {
          throw new Error(`Item's unit (ID ${itemRecord.unit_id}) not found in UOM table.`);
        }
        console.log(`[API LOOP] Found UOM record for item: ID=${uomRecord.id}, abbreviation="${uomRecord.abbreviation}".`);
      } else {
        // Fallback: try to match received unit abbreviation
        uomRecord = await UOM.findOne({ where: { abbreviation: item.unit }, transaction });
        if (!uomRecord) {
          console.warn(`[API LOOP] Unit abbreviation "${item.unit}" NOT FOUND. This may cause issues.`);
        }
      }
      console.log('[API LOOP] Unit validation passed.');

      // 5. Create Inventory Batch
      console.log('[API LOOP] Step 5: Creating InventoryBatch...');
      const batch = await InventoryBatch.create({
        item_id: item.item_id, hostel_id, ...scope,
        quantity_purchased: parseFloat(item.quantity), quantity_remaining: parseFloat(item.quantity),
        unit_price: parseFloat(item.unit_price), purchase_date: new Date(), status: 'active',
      }, { transaction });
      console.log(`[API LOOP] Created InventoryBatch ID: ${batch.id}`);

      // 6. Create Inventory Transaction
      console.log('[API LOOP] Step 6: Creating InventoryTransaction...');
      const unitAbbreviation = uomRecord?.abbreviation || item.unit || 'unit';
      await InventoryTransaction.create({
        item_id: item.item_id, hostel_id, ...scope, store_id: item.store_id, transaction_date: batch.purchase_date,
        quantity: batch.quantity_purchased, unit: unitAbbreviation, unit_price: batch.unit_price,
        transaction_type: 'purchase', recorded_by: user_id, notes: orderNotes,
      }, { transaction });
      console.log('[API LOOP] Created InventoryTransaction.');

      // 7. Update Item Stock
      console.log('[API LOOP] Step 7: Updating ItemStock...');
      let itemStock = await ItemStock.findOne({ where: { item_id: item.item_id, ...scope }, transaction });
      if (itemStock) {
        await itemStock.increment('current_stock', { by: parseFloat(item.quantity), transaction });
        await itemStock.update({ last_purchase_date: new Date() }, { transaction });
        console.log(`[API LOOP] Incremented stock for item ${item.item_id}.`);
      } else {
        await ItemStock.create({
          item_id: item.item_id, hostel_id, ...scope, current_stock: parseFloat(item.quantity),
          minimum_stock: 0, last_purchase_date: new Date(),
        }, { transaction });
        console.log(`[API LOOP] Created new stock record for item ${item.item_id}.`);
      }
      console.log(`[API LOOP] --- Finished processing item_id: ${item.item_id} ---`);
      createdBatches.push(batch);
    }

    await transaction.commit();
    console.log('[API] Transaction committed successfully.');
    return res.status(201).json({ success: true, message: 'Purchases recorded successfully.', data: { createdBatches } });

  } catch (error) {
    await transaction.rollback();
    console.error('[API FATAL ERROR] Transaction rolled back. Reason:', error.message);
    console.error(error.stack); // Print full stack trace
    return res.status(500).json({ success: false, message: `Failed to record purchases: ${error.message}` });
  }
};


export const getInventoryTransactions = async (req, res) => {
  try {
    const { transaction_type, item_id, store_id, from_date, to_date } = req.query;
    const ctx = await messInventoryContext(req);

    let whereClause = { ...(await stockScopeFromContext(ctx)) };

    if (transaction_type) {
      whereClause.transaction_type = transaction_type;
    }

    if (item_id) {
      whereClause.item_id = item_id;
    }

    if (store_id) {
      whereClause.store_id = store_id;
    }

    if (from_date && to_date) {
      whereClause.transaction_date = {
        [Op.between]: [from_date, to_date]
      };
    }

    const transactions = await InventoryTransaction.findAll({
      where: whereClause,
      include: [
        {
          model: Item,
          include: [{
            model: ItemCategory,
            as: 'tbl_ItemCategory'
          }]
        },
        {
          model: Store,
          attributes: ['id', 'name']
        },
        {
          model: User,
          as: 'RecordedBy',
          attributes: ['userId', 'userName']
        }
      ],
      order: [['transaction_date', 'DESC'], ['createdAt', 'DESC']]
    });

    res.json({
      success: true,
      data: transactions
    });
  } catch (error) {
    console.error('Inventory transactions fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
// STORE MANAGEMENT
export const createStore = async (req, res) => {
  try {
    const { name, address, contact_number } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Store name is required'
      });
    }

    const store = await Store.create({
      name,
      address,
      contact_number,
      is_active: true
    });

    res.status(201).json({
      success: true,
      data: store,
      message: 'Store created successfully'
    });
  } catch (error) {
    console.error('Store creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const createBulkStores = async (req, res) => {
  const { stores } = req.body;
  if (!Array.isArray(stores) || stores.length === 0) {
    return res.status(400).json({ success: false, message: 'No store rows provided for import' });
  }

  const transaction = await sequelize.transaction();
  try {
    const existingStores = await Store.findAll({ transaction });
    const existingMap = new Map(existingStores.map((store) => [store.name.trim().toLowerCase(), store]));

    const createdStores = [];
    const errors = [];

    for (let index = 0; index < stores.length; index += 1) {
      const row = stores[index];
      const rowNumber = index + 2;
      const name = String(row.name ?? '').trim();
      const address = row.address ? String(row.address).trim() : null;
      const contact_number = row.contact_number ? String(row.contact_number).trim() : null;
      const is_active = row.is_active !== undefined ? Boolean(row.is_active) : true;

      if (!name) {
        errors.push({ row: rowNumber, message: 'Store name is required' });
        continue;
      }

      if (existingMap.has(name.toLowerCase())) {
        errors.push({ row: rowNumber, message: 'Store already exists with same name' });
        continue;
      }

      const created = await Store.create({
        name,
        address,
        contact_number,
        is_active
      }, { transaction });

      existingMap.set(name.toLowerCase(), created);
      createdStores.push(created);
    }

    await transaction.commit();

    res.status(201).json({
      success: true,
      data: {
        created: createdStores.length,
        errors
      },
      message: `${createdStores.length} store(s) imported successfully`
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Bulk store import error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getStores = async (req, res) => {
  try {
    const { search, is_active } = req.query;

    let whereClause = {};

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    if (is_active !== undefined) {
      whereClause.is_active = is_active === 'true';
    }

    const stores = await Store.findAll({
      where: whereClause,
      order: [['name', 'ASC']]
    });

    res.json({
      success: true,
      data: stores
    });
  } catch (error) {
    console.error('Stores fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateStore = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, address, contact_number, is_active } = req.body;

    const store = await Store.findByPk(id);
    if (!store) {
      return res.status(404).json({
        success: false,
        message: 'Store not found'
      });
    }

    await store.update({
      name,
      address,
      contact_number,
      is_active
    });

    res.json({
      success: true,
      data: store,
      message: 'Store updated successfully'
    });
  } catch (error) {
    console.error('Store update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteStore = async (req, res) => {
  try {
    const { id } = req.params;

    const store = await Store.findByPk(id);
    if (!store) {
      return res.status(404).json({
        success: false,
        message: 'Store not found'
      });
    }

    // Check if store is being used
    const itemStoreCount = await ItemStore.count({ where: { store_id: id } });
    const transactionCount = await InventoryTransaction.count({ where: { store_id: id } });

    if (itemStoreCount > 0 || transactionCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Store is in use and cannot be deleted'
      });
    }

    await store.destroy();
    res.json({
      success: true,
      message: 'Store deleted successfully'
    });
  } catch (error) {
    console.error('Store deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Item-Store Mapping
export const mapItemToStore = async (req, res) => {
  try {
    const { item_id, store_id, price, is_preferred } = req.body;

    if (!item_id || !store_id) {
      return res.status(400).json({
        success: false,
        message: 'Item ID and Store ID are required'
      });
    }

    // Check if mapping already exists
    const existingMapping = await ItemStore.findOne({
      where: { item_id, store_id }
    });

    if (existingMapping) {
      await existingMapping.update({
        price,
        is_preferred
      });

      res.json({
        success: true,
        data: existingMapping,
        message: 'Item-Store mapping updated successfully'
      });
    } else {
      const newMapping = await ItemStore.create({
        item_id,
        store_id,
        price,
        is_preferred
      });

      res.status(201).json({
        success: true,
        data: newMapping,
        message: 'Item-Store mapping created successfully'
      });
    }
  } catch (error) {
    console.error('Item-Store mapping error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getItemStores = async (req, res) => {
  try {
    const { item_id } = req.query;

    let whereClause = {};

    if (item_id) {
      whereClause.item_id = item_id;
    }

    const itemStores = await ItemStore.findAll({
      where: whereClause,
      include: [
        {
          model: Store,
          attributes: ['id', 'name', 'address', 'contact_number']
        },
        {
          model: Item,
          include: [{
            model: ItemCategory,
            as: 'tbl_ItemCategory'
          }]
        }
      ],
      order: [['is_preferred', 'DESC'], ['price', 'ASC']]
    });

    res.json({
      success: true,
      data: itemStores
    });
  } catch (error) {
    console.error('Item stores fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const removeItemStoreMapping = async (req, res) => {
  try {
    const { id } = req.params;

    const mapping = await ItemStore.findByPk(id);
    if (!mapping) {
      return res.status(404).json({
        success: false,
        message: 'Item-Store mapping not found'
      });
    }

    await mapping.destroy();
    res.json({
      success: true,
      message: 'Item-Store mapping removed successfully'
    });
  } catch (error) {
    console.error('Item-Store mapping removal error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// SPECIAL FOOD ITEMS MANAGEMENT
export const createSpecialFoodItem = async (req, res) => {
  try {
    let payload;
    try { payload = normalizeAdditionalFood(req.body); }
    catch (error) { return res.status(400).json({ success: false, message: error.message }); }
    const foodItem = await SpecialFoodItem.create(payload);

    res.status(201).json({
      success: true,
      data: foodItem,
      message: 'Additional food item created successfully'
    });
  } catch (error) {
    console.error('Additional food item creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getSpecialFoodItems = async (req, res) => {
  try {
    const { category, meal_type, is_available, search } = req.query;
    let whereClause = {};
    if (category) {
      whereClause.category = category;
    }
    if (meal_type) whereClause.meal_type = meal_type;
    if (is_available !== undefined) {
      whereClause.is_available = is_available === 'true';
    }
    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }
    const foodItems = await SpecialFoodItem.findAll({
      where: whereClause,
      order: [['category', 'ASC'], ['name', 'ASC']],
    });
    res.json({ success: true, data: foodItems });
  } catch (error) {
    console.error('Additional food items fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

export const getSpecialFoodItemById = async (req, res) => {
  try {
    const { id } = req.params;

    const foodItem = await SpecialFoodItem.findByPk(id);
    if (!foodItem) {
      return res.status(404).json({
        success: false,
        message: 'Additional food item not found'
      });
    }

    res.json({
      success: true,
      data: foodItem
    });
  } catch (error) {
    console.error('Additional food item fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateSpecialFoodItem = async (req, res) => {
  try {
    const { id } = req.params;
    let payload;
    try { payload = normalizeAdditionalFood(req.body); }
    catch (error) { return res.status(400).json({ success: false, message: error.message }); }

    const foodItem = await SpecialFoodItem.findByPk(id);
    if (!foodItem) {
      return res.status(404).json({
        success: false,
        message: 'Additional food item not found'
      });
    }

    await foodItem.update(payload);

    res.json({
      success: true,
      data: foodItem,
      message: 'Additional food item updated successfully'
    });
  } catch (error) {
    console.error('Additional food item update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateSpecialFoodAvailability = async (req, res) => {
  if (typeof req.body.is_available !== 'boolean') {
    return res.status(400).json({ success: false, message: 'Availability must be true or false.' });
  }
  try {
    const foodItem = await SpecialFoodItem.findByPk(req.params.id);
    if (!foodItem) return res.status(404).json({ success: false, message: 'Additional food item not found.' });
    await foodItem.update({ is_available: req.body.is_available });
    return res.json({ success: true, data: foodItem, message: req.body.is_available ? 'Food is now available.' : 'Food is now not available.' });
  } catch (error) {
    console.error('Additional food availability update error:', error);
    return res.status(500).json({ success: false, message: 'Unable to update food availability.' });
  }
};

export const deleteSpecialFoodItem = async (req, res) => {
  try {
    const { id } = req.params;

    const foodItem = await SpecialFoodItem.findByPk(id);
    if (!foodItem) {
      return res.status(404).json({
        success: false,
        message: 'Additional food item not found'
      });
    }

    // Check if food item is used in any orders
    const orderItemCount = await FoodOrderItem.count({ where: { food_item_id: id } });
    if (orderItemCount > 0) {
      // Instead of deleting, just mark as unavailable
      await foodItem.update({ is_available: false });
      return res.json({
        success: true,
        message: 'Additional food item has been used in orders. Marked as unavailable instead of deleting.'
      });
    }

    await foodItem.destroy();
    res.json({
      success: true,
      message: 'Additional food item deleted successfully'
    });
  } catch (error) {
    console.error('Additional food item deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// FOOD ORDERS MANAGEMENT
export const createFoodOrder = async (req, res) => {
  try {
    const { items, notes, serving_date } = req.body;
    let requested_time = serving_date ? `${serving_date}T12:00:00+05:30` : req.body.requested_time;
    const student_id = req.user.userId;
    const hostel_id = req.user.hostel_id;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'At least one food item is required'
      });
    }

    if (!requested_time) {
      return res.status(400).json({
        success: false,
        message: 'Requested time is required'
      });
    }

    const servingDate = serving_date || moment(requested_time).utcOffset(330).format('YYYY-MM-DD');
    try { validateAdditionalFoodOrder(items, null, servingDate); }
    catch (error) { return res.status(400).json({ success: false, message: error.message }); }

    const transaction = await sequelize.transaction();

    try {
      await assertAdditionalFoodMonthOpen(hostel_id, `${servingDate}T12:00:00+05:30`, transaction);
      // Fetch food items to validate and get prices
      const foodItemIds = items.map(item => item.food_item_id);
      const foodItems = await SpecialFoodItem.findAll({
        where: {
          id: { [Op.in]: foodItemIds },
          is_available: true
        },
        transaction
      });

      if (foodItems.length !== foodItemIds.length) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          message: 'One or more food items are not available'
        });
      }

      try {
        validateAdditionalFoodOrder(items, foodItems, servingDate);
        await assertAdditionalFoodQuantity(student_id, hostel_id, servingDate, foodItems, items, transaction);
      }
      catch (error) {
        await transaction.rollback();
        return res.status(400).json({ success: false, message: error.message });
      }

      if (serving_date) {
        const hour = { Breakfast: '08', Lunch: '13', Dinner: '20' }[foodItems[0].meal_type] || '12';
        requested_time = `${serving_date}T${hour}:00:00+05:30`;
      }

      // Calculate total amount
      let totalAmount = 0;
      const orderItems = items.map(item => {
        const foodItem = foodItems.find(fi => fi.id === item.food_item_id);
        const subtotal = Math.round(Number(foodItem.price) * 100) * item.quantity / 100;
        totalAmount += subtotal;

        return {
          food_item_id: item.food_item_id,
          food_name_snapshot: foodItem.name,
          category_snapshot: foodItem.category,
          meal_type_snapshot: foodItem.meal_type,
          quantity: item.quantity,
          unit_price: foodItem.price,
          subtotal,
          special_instructions: item.special_instructions
        };
      });

      // Create order
      const foodOrder = await FoodOrder.create({
        order_source: 'student',
        student_id,
        hostel_id,
        requested_time,
        total_amount: Math.round(totalAmount * 100) / 100,
        notes,
        status: 'pending',
        payment_status: 'pending',
        order_date: new Date()
      }, { transaction });

      await syncAdditionalFoodFee(foodOrder, transaction, { create: true, issuedBy: student_id });

      // Create order items
      await Promise.all(orderItems.map(item =>
        FoodOrderItem.create({
          food_order_id: foodOrder.id,
          food_item_id: item.food_item_id,
          quantity: item.quantity,
          unit_price: item.unit_price,
          subtotal: item.subtotal,
          special_instructions: item.special_instructions,
          food_name_snapshot: item.food_name_snapshot, category_snapshot: item.category_snapshot, meal_type_snapshot: item.meal_type_snapshot
        }, { transaction })
      ));

      // 1. Move the fetch BEFORE the commit
      const completeOrder = await FoodOrder.findByPk(foodOrder.id, {
        transaction,
        include: [{
          model: FoodOrderItem,
          // Note: Ensure the alias or model name matches your association
          include: [{ model: SpecialFoodItem }]
        }, {
          model: User,
          as: 'Student',
          attributes: ['userId', 'userName', 'userMail']
        }]
      });

      // 2. Commit only after everything (including the fetch) is successful
      await transaction.commit();

      res.status(201).json({
        success: true,
        data: completeOrder,
        message: 'Food order created successfully'
      });
    } catch (error) {
      // 3. Only rollback if the transaction hasn't been committed yet
      if (transaction && !transaction.finished) {
        await transaction.rollback();
      }
      throw error;
    }
  } catch (error) {
    console.error('Food order creation error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error' });
  }
};

export const getFoodOrders = async (req, res) => {
  try {
    const { status, from_date, to_date, student_id } = req.query;
    const user = req.user;

    let whereClause = {};

    // If student, show only their orders
    if (user.role === 'student') {
      whereClause.student_id = user.userId;
    } else {
      // For mess staff / inventory workspace, show orders from all hostels in the inventory
      const ctx = await messInventoryContext(req);
      whereClause.hostel_id = ctx.hostel_ids.length > 1 ? { [Op.in]: ctx.hostel_ids } : ctx.primary_hostel_id;

      // Filter by student if provided
      if (student_id) {
        whereClause.student_id = student_id;
      }
    }

    // Filter by status
    if (status) {
      const statusList = String(status)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      whereClause.status = statusList.length > 1 ? { [Op.in]: statusList } : statusList[0];
    }

    // Filter by date range
    if (from_date && to_date) {
      whereClause.order_date = {
        [Op.between]: [from_date, to_date]
      };
    }

    const paging = paginationOptions(req.query);
    const options = {
      where: whereClause,
      include: [{
        model: FoodOrderItem,
        include: [{
          model: SpecialFoodItem,
          attributes: ['id', 'name', 'price', 'category', 'meal_type']
        }]
      }, {
        model: User,
        as: 'Student',
        attributes: ['userId', 'userName', 'userMail']
      }],
      order: [['order_date', 'DESC'], ['id', 'DESC']],
      ...(paging ? { limit: paging.limit, offset: paging.offset } : {}),
    };
    // Count parents separately: an order with multiple items is still one order.
    const [orders, count] = await Promise.all([
      FoodOrder.findAll(options),
      paging ? FoodOrder.count({ where: whereClause }) : Promise.resolve(null),
    ]);

    res.json({
      success: true,
      data: orders,
      ...(paging ? { pagination: paginationMeta(paging, count) } : {}),
    });
  } catch (error) {
    console.error('Food orders fetch error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Server error' });
  }
};

export const recordItemReturn = async (req, res) => {
  const { items, return_date, reason } = req.body;
  const user_id = req.user.userId;
  const transaction = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' });

  try {
    const ctx = await messInventoryContext(req, transaction);
    const hostel_id = req.user.hostel_id || ctx.primary_hostel_id;
    const scope = await stockScopeFromContext(ctx, transaction);
    const returnPolicy = await consumptionPolicy(
      req.user.hostel_id || { inventory_id: scope.inventory_id },
      return_date || schoolToday(),
      transaction
    );
    if (returnPolicy.inventory_id && Number(returnPolicy.inventory_id) !== Number(scope.inventory_id)) {
      throw Object.assign(new Error('This hostel used a different inventory for the billing period.'), { status: 409 });
    }
    await assertDailyConsumptionAllowed(returnPolicy, hostel_id, return_date || schoolToday(), transaction);
    if (!items || !Array.isArray(items) || items.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Items array is required.' });
    }

    const results = [];

    for (const payload of items) {
      const { item_id, quantity_returned } = payload;
      const qty = Number(Number(quantity_returned).toFixed(2));

      if (!item_id || !Number.isFinite(qty) || qty <= 0) throw new Error('Invalid return data: item_id and positive quantity required.');

      let returnedUnitCost;
      if (returnPolicy.mode === 'shared') {
        const period = datePeriod(return_date || schoolToday());
        const end = new Date(Date.UTC(period.year, period.month, 0)).toISOString().slice(0, 10);
        const consumed = await DailyConsumption.findAll({ where: { inventory_id: returnPolicy.inventory_id, item_id,
          consumption_date: { [Op.between]: [period.start, end] } }, transaction, lock: transaction.LOCK.UPDATE });
        const netQty = consumed.reduce((sum, row) => sum + Number(row.quantity_consumed), 0);
        if (qty > netQty) throw Object.assign(new Error('A return cannot exceed the inventory quantity consumed in this billing month.'), { status: 400 });
        const positive = consumed.filter(row => Number(row.quantity_consumed) > 0);
        const positiveQty = positive.reduce((sum, row) => sum + Number(row.quantity_consumed), 0);
        returnedUnitCost = positiveQty ? positive.reduce((sum, row) => sum + Number(row.total_cost), 0) / positiveQty : 0;
      }

      // 1. Find the most recently depleted or active batch for this item/hostel to credit back
      const latestBatch = await InventoryBatch.findOne({
        where: { item_id, ...scope, status: { [Op.in]: ['active', 'depleted'] } },
        order: [['purchase_date', 'DESC'], ['id', 'DESC']],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!latestBatch) throw new Error(`No inventory batch found for item_id ${item_id}.`);

      const returnUnitCost = returnedUnitCost ?? Number(latestBatch.unit_price);
      // A return restores value at its credited rate without changing a supplier lot's cost.
      await InventoryBatch.create({
        item_id, hostel_id, ...scope,
        quantity_purchased: 0, quantity_remaining: qty, unit_price: returnUnitCost,
        purchase_date: return_date || schoolToday(), status: 'active',
      }, { transaction });

      // 3. Update ItemStock
      const stock = await ItemStock.findOne({
        where: { item_id, ...scope },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!stock) throw new Error(`ItemStock missing for item ${item_id}.`);

      stock.current_stock = parseFloat(stock.current_stock) + qty;
      stock.last_updated = new Date();
      await stock.save({ transaction });

      // 4. Log a negative consumption record (return transaction)
      const returnRecord = await DailyConsumption.create({
        hostel_id: returnPolicy.mode === 'shared' ? null : hostel_id,
        ...scope,
        item_id,
        consumption_date: return_date || new Date(),
        quantity_consumed: -qty,           // negative = return
        unit: payload.unit_id || (await Item.findByPk(item_id, { transaction }))?.unit_id,
        meal_type: 'snacks',
        recorded_by: user_id,
        total_cost: -(qty * returnUnitCost),
      }, { transaction });

      results.push(returnRecord);
    }

    await transaction.commit();
    res.status(201).json({ success: true, message: 'Items returned to stock successfully.', data: results });
  } catch (error) {
    await transaction.rollback();
    console.error('Item return error:', error);
    res.status(error.status || 500).json({ success: false, message: `Server error: ${error.message}` });
  }
};

export const getFoodOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    let whereClause = { id };

    if (user.role === 'student') {
      whereClause.student_id = user.userId;
    } else {
      const context = await messInventoryContext(req);
      whereClause.hostel_id = { [Op.in]: context.hostel_ids };
    }

    const order = await FoodOrder.findOne({
      where: whereClause,
      include: [{
        model: FoodOrderItem,
        include: [{
          model: SpecialFoodItem
        }]
      }, {
        model: User,
        as: 'Student',
        attributes: ['userId', 'userName', 'userMail']
      }]
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Food order not found'
      });
    }

    res.json({
      success: true,
      data: order
    });
  } catch (error) {
    console.error('Food order fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

async function changeAdditionalFoodOrder(req, res, changes, cancellation = false) {
  try {
    const updated = await sequelize.transaction(async transaction => {
      let scopeFilter;
      if (req.user.role === 'student') {
        scopeFilter = { student_id: req.user.userId, ...(cancellation ? { status: 'pending' } : {}) };
      } else {
        const ctx = await messInventoryContext(req, transaction);
        scopeFilter = { hostel_id: ctx.hostel_ids.length > 1 ? { [Op.in]: ctx.hostel_ids } : ctx.primary_hostel_id };
      }
      const where = { id: req.params.id, ...scopeFilter };
      const before = await FoodOrder.findOne({ where, transaction });
      if (!before) throw Object.assign(new Error('Food order not found or cannot be changed.'), { status: 404 });
      await assertAdditionalFoodMonthOpen(before.hostel_id, before.requested_time, transaction);
      const order = await FoodOrder.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
      if (!order) throw Object.assign(new Error('The order changed. Refresh and try again.'), { status: 409 });
      if (cancellation && order.status === 'delivered') {
        throw Object.assign(new Error('A delivered order cannot be cancelled.'), { status: 409 });
      }
      const values = { ...changes };
      if (values.status === 'cancelled' && order.payment_status === 'paid') values.payment_status = 'refunded';
      await order.update(values, { transaction });
      await syncAdditionalFoodFee(order, transaction);
      return FoodOrder.findByPk(order.id, { include: [{ model: FoodOrderItem, include: [{ model: SpecialFoodItem }] }, { model: User, as: 'Student', attributes: ['userId', 'userName', 'userMail'] }], transaction });
    });
    return res.json({ success: true, data: updated, message: 'Food order updated successfully.' });
  } catch (error) {
    console.error('Food order update error:', error);
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to update order.' });
  }
}

export const updateFoodOrderStatus = (req, res) => {
  const { status } = req.body;
  if (!['pending', 'confirmed', 'preparing', 'ready', 'delivered', 'cancelled'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
  return changeAdditionalFoodOrder(req, res, { status });
};

export const updatePaymentStatus = (req, res) => {
  const { payment_status } = req.body;
  if (!['pending', 'paid', 'refunded'].includes(payment_status)) return res.status(400).json({ success: false, message: 'Invalid payment status' });
  return changeAdditionalFoodOrder(req, res, { payment_status });
};

export const cancelFoodOrder = (req, res) => changeAdditionalFoodOrder(req, res, { status: 'cancelled' }, true);

// Generate Monthly Food Order Report
export const getMonthlyFoodOrderReport = async (req, res) => {
  try {
    const { month, year } = req.query;
    const ctx = await messInventoryContext(req);

    if (!month || !year) {
      return res.status(400).json({
        success: false,
        message: 'Month and year are required'
      });
    }

    // Set date range for the month
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0); // Last day of month
    endDate.setHours(23, 59, 59, 999);

    // Find all completed orders for the month
    const orders = await FoodOrder.findAll({
      where: {
        hostel_id: ctx.hostel_ids.length > 1 ? { [Op.in]: ctx.hostel_ids } : ctx.primary_hostel_id,
        order_date: {
          [Op.between]: [startDate, endDate]
        },
        status: {
          [Op.in]: ['delivered', 'ready']
        },
        payment_status: {
          [Op.ne]: 'refunded'
        }
      },
      include: [{
        model: FoodOrderItem,
        include: [{
          model: SpecialFoodItem,
          attributes: ['id', 'name', 'price', 'category', 'meal_type']
        }]
      }, {
        model: User,
        as: 'Student',
        attributes: ['userId', 'userName', 'userMail']
      }]
    });

    // Aggregate data by student
    const studentSummary = {};
    orders.forEach(order => {
      const studentId = order.student_id;
      if (!studentSummary[studentId]) {
        studentSummary[studentId] = {
          student_id: studentId,
          student_name: order.Student.userName,
          student_email: order.Student.userMail,
          orders: [],
          total_amount: 0
        };
      }

      studentSummary[studentId].orders.push({
        order_id: order.id,
        order_date: order.order_date,
        total_amount: order.total_amount,
        items: order.FoodOrderItems.map(item => ({
          name: item.SpecialFoodItem.name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          subtotal: item.subtotal
        }))
      });

      studentSummary[studentId].total_amount += parseFloat(order.total_amount);
    });

    res.json({
      success: true,
      data: {
        month,
        year,
        students: Object.values(studentSummary),
        total_orders: orders.length,
        total_revenue: orders.reduce((sum, order) => sum + parseFloat(order.total_amount), 0)
      }
    });
  } catch (error) {
    console.error('Monthly food order report error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getItemsByStoreId = async (req, res) => {
  try {
    const { store_id } = req.params;
    const itemStores = await ItemStore.findAll({
      where: { store_id },
      include: [
        {
          model: Item,
          include: [{ model: UOM, as: 'UOM', required: false }]
        }
      ],
      order: [[Item, 'name', 'ASC']]
    });
    if (!itemStores || itemStores.length === 0) {
      return res.status(404).json({ success: false, message: 'No items mapped to this store yet.' });
    }
    const items = itemStores.map(is => ({
      item_id: is.item_id,
      name: is.Item.name,
      unit_price: is.price,
      unit: is.Item.UOM?.abbreviation || 'unit', // Return UOM abbreviation
      unit_id: is.Item.unit_id // Optional: include for reference
    }));
    res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error fetching items by store:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getStoresByItemId = async (req, res) => {
  try {
    const { item_id } = req.params;

    const itemStores = await ItemStore.findAll({
      where: { item_id },
      include: [
        {
          model: Store,
          attributes: ['id', 'name']
        }
      ],
      order: [['is_preferred', 'DESC'], ['updatedAt', 'DESC']]
    });

    if (!itemStores) {
      return res.status(404).json({ success: false, message: 'No stores mapped to this item yet.' });
    }

    const stores = itemStores.map(is => ({
      store_id: is.store_id,
      name: is.Store.name,
      price: is.price,
      is_preferred: is.is_preferred
    }));

    res.json({ success: true, data: stores });
  } catch (error) {
    console.error('Error fetching stores by item:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
// In messController.js

export const getSummarizedConsumptionReport = async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    const ctx = await messInventoryContext(req);

    if (!start_date || !end_date) {
      return res.status(400).json({ success: false, message: 'Start and end date are required.' });
    }

    // The main change is in this database query
    const result = await DailyConsumption.findAll({
      where: {
        ...(await consumptionWhereForContext(ctx, start_date)),
        consumption_date: { [Op.between]: [start_date, end_date] },
      },
      // MODIFIED: Select the category name and sum the cost
      attributes: [
        [sequelize.col('tbl_item->tbl_itemcategory.name'), 'category_name'],
        [sequelize.fn('SUM', sequelize.col('DailyConsumption.total_cost')), 'total_cost'],
      ],
      // MODIFIED: Include Item and its associated ItemCategory to access the category name
      include: [
        {
          model: Item,
          as: 'tbl_Item',
          attributes: [], // We don't need item attributes in the final result
          required: true,
          include: [
            {
              model: ItemCategory,
              as: 'tbl_ItemCategory',
              attributes: [],
              required: true,
            }
          ]
        },
      ],
      // MODIFIED: Group the results by the category name
      group: [sequelize.col('tbl_item->tbl_itemcategory.name')],
      order: [['category_name', 'ASC']], // Order by alias
      raw: true, // Keep it raw for a clean result
    });

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error generating summarized consumption report:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
// In messController.js - Final fix for markMenuAsServed with correct ENUM mapping

export const markMenuAsServed = async (req, res) => {
  const { id } = req.params; // MenuSchedule ID
  // FIX 1: Use userId consistently based on your other functions
  const { userId } = req.user;
  const transaction = await sequelize.transaction();

  try {
    const ctx = await messInventoryContext(req, transaction);
    const schedule = await MenuSchedule.findOne({
      where: { id, ...inventoryOwnedWhere(ctx) },
      include: [{
        model: Menu,
        include: [{
            model: MenuItem,
            as: 'tbl_Menu_Items',
            include: [{ 
              model: Item, 
              as: 'tbl_Item', 
              include: [{ model: UOM, as: 'UOM' }] // Verify alias matches model
            }]
        }]
      }],
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!schedule) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Menu schedule not found' });
    }

    if (schedule.status === 'served') {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Menu is already marked as served' });
    }

    const policy = ctx.inventory_id ? await inventoryPolicy(ctx.inventory_id, schedule.scheduled_date, transaction) : null;
    const hostelId = req.user.hostel_id || (ctx.hostel_ids.length === 1 ? ctx.primary_hostel_id : null);
    const billingHostels = policy?.mode === 'shared'
      ? policy.hostel_ids
      : policy?.hostel_ids.filter(id => ctx.hostel_ids.includes(id)) || ctx.hostel_ids;
    if (policy?.mode !== 'shared' && (!hostelId || !billingHostels.includes(Number(hostelId)))) {
      await transaction.rollback();
      const hostels = ctx.hostels.filter(hostel => billingHostels.includes(Number(hostel.id)));
      return res.status(409).json({
        success: false,
        message: 'Choose the hostel for this meal consumption.',
        ...(hostels.length ? { code: 'HOSTEL_REQUIRED', hostels } : {}),
      });
    }
    const billingHostel = policy?.mode === 'shared' ? null : hostelId;
    const chargeHostels = billingHostel ? [Number(billingHostel)] : billingHostels;

    // Record inventory consumption before applying charges.
    const consumptions = schedule.Menu.tbl_Menu_Items.map(menuItem => ({
      item_id: menuItem.item_id,
      quantity_consumed: parseFloat(menuItem.quantity),
      unit: menuItem.tbl_Item.unit_id,
      consumption_date: schedule.scheduled_date,
      meal_type: schedule.meal_time
    }));

    // This calls your FIFO / Weighted Avg logic
    const { lowStockItems } = await _recordBulkConsumptionLogic(consumptions, billingHostel, userId, transaction, ctx.inventory_id);
    
    // --- Step 2: Identify chargeable students ---
    const activeEnrollments = await Enrollment.findAll({
      where: { hostel_id: { [Op.in]: chargeHostels }, status: 'active' },
      attributes: ['student_id', 'hostel_id'],
      raw: true,
      transaction
    });
    const allActiveStudentIds = activeEnrollments.map(e => e.student_id);
    const enrollmentHostelMap = new Map(activeEnrollments.map(e => [e.student_id, Number(e.hostel_id)]));

    const attendanceRecords = await Attendance.findAll({
      where: { 
        student_id: { [Op.in]: allActiveStudentIds }, 
        date: schedule.scheduled_date 
      },
      attributes: ['student_id', 'status'],
      raw: true,
      transaction
    });
    const attendanceMap = new Map(attendanceRecords.map(att => [att.student_id, att.status]));

    // Helper to map status to DB Enums
    const mapAttendanceToChargeStatus = (attStatus) => {
      const status = (attStatus || '').toString().trim().toUpperCase();
      if (status === 'P') return 'present';
      if (status === 'A') return 'absent';
      if (status === 'OD') return 'on_duty';
      return 'not_marked';
    };

    const mealDate = String(schedule.scheduled_date).slice(0,10);
    const billingEntries = await Promise.all(
      [...new Set(activeEnrollments.map(e => Number(e.hostel_id)))].map(async hid => [
        hid,
        await getBillingDays(hid, Number(mealDate.slice(5,7)), Number(mealDate.slice(0,4)), transaction),
      ])
    );
    const billingByHostel = new Map(billingEntries);
    const costPerServing = parseFloat(schedule.cost_per_serving) || 0;
    
    // --- Step 3: Accumulate Charges ---
    // We use a map to ensure we only have ONE entry per student per date
    const chargesMap = new Map();

    for (const studentId of allActiveStudentIds) {
      const studentHostelId = enrollmentHostelMap.get(studentId);
      const mealBilling = billingByHostel.get(studentHostelId);
      const rawStatus = attendanceMap.get(studentId);
      const chargeStatus = mapAttendanceToChargeStatus(rawStatus);
      const is_charged = mealBilling?.byStudent.get(String(studentId))?.billableDates.includes(schedule.scheduled_date) || false;
      const amount = is_charged ? costPerServing : 0;

      // Check if student already has a charge record for this date (e.g. from a previous meal)
      const existingInCurrentBatch = chargesMap.get(studentId);
      
      if (existingInCurrentBatch) {
        existingInCurrentBatch.amount += amount;
      } else {
        chargesMap.set(studentId, {
          hostel_id: studentHostelId,
          student_id: studentId,
          date: schedule.scheduled_date,
          amount: amount,
          attendance_status: chargeStatus,
          is_charged: is_charged
        });
      }
    }

    const accumulatedCharges = Array.from(chargesMap.values());

    if (accumulatedCharges.length > 0) {
      // FIX 2: updateOnDuplicate requires unique keys in the table 
      // Ensure student_id and date are part of a Unique Index in your DB
      await DailyMessCharge.bulkCreate(accumulatedCharges, {
        updateOnDuplicate: ['amount', 'attendance_status', 'is_charged'],
        transaction
      });
    }
    
    await schedule.update({ status: 'served' }, { transaction });
    await transaction.commit();
    
    res.status(200).json({
      success: true,
      message: `Menu served successfully.`,
      data: { lowStockItems }
    });

  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error('[markMenuAsServed] CRITICAL ERROR:', error);
    res.status(error.status || 500).json({
      success: false, 
      message: error.status || error.message.includes('stock') ? error.message : 'Database error during serving'
    });
  }
};
// DEPRECATED: This function is replaced by the new monthly calculation in generateMonthlyMessReport.
// Ensure frontend calls `markMenuAsServed` to record daily menu costs.
export const calculateAndApplyDailyMessCharges = async (req, res) => {
  return res.status(200).json({
    success: false,
    message: 'This endpoint is deprecated. Daily menu costs are now recorded via `markMenuAsServed`, and total monthly charges are calculated via `generateMonthlyMessReport`.'
  });
};


export const createMessDailyExpense = async (req, res) => {
  try {
    const { expense_type_id, amount, expense_date, description } = req.body;
    const hostel_id = req.user.hostel_id;
    const recorded_by = req.user.userId; // User recording the expense

    if (!expense_type_id || !amount || parseFloat(amount) <= 0 || !expense_date) {
      return res.status(400).json({
        success: false,
        message: 'Expense type, amount, and date are required'
      });
    }

    const messExpense = await MessDailyExpense.create({
      hostel_id,
      expense_type_id,
      amount,
      expense_date,
      description,
      recorded_by
    });

    res.status(201).json({
      success: true,
      data: messExpense,
      message: 'Mess daily expense recorded successfully'
    });
  } catch (error) {
    console.error('Mess daily expense creation error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getMessDailyExpenses = async (req, res) => {
  try {
    const { expense_type_id, from_date, to_date, search } = req.query;
    const hostel_id = req.user.hostel_id;

    let whereClause = { hostel_id };

    if (expense_type_id && expense_type_id !== 'all') {
      whereClause.expense_type_id = expense_type_id;
    }

    if (from_date && to_date) {
      whereClause.expense_date = {
        [Op.between]: [from_date, to_date]
      };
    }

    if (search) {
      whereClause[Op.or] = [
        { description: { [Op.like]: `%${search}%` } },
        // Ensure ExpenseType is included in query if searching by its name
        // This might require a join in raw SQL or specific Sequelize include setup
        // For eager loading to work with '$ExpenseType.name$', ExpenseType must be included.
        // As per your models, ExpenseType is associated.
        { '$ExpenseType.name$': { [Op.like]: `%${search}%` } }
      ];
    }

    const expenses = await MessDailyExpense.findAll({
      where: whereClause,
      include: [
        {
          model: ExpenseType,
          as: 'ExpenseType',
          attributes: ['id', 'name'],
          required: false // Use required: false if you want to include expenses without a type if type filter is not active
        },
        {
          model: User,
          as: 'RecordedBy',
          attributes: ['userId', 'userName']
        }
      ],
      order: [['expense_date', 'DESC'], ['createdAt', 'DESC']]
    });

    res.json({ success: true, data: expenses });
  } catch (error) {
    console.error('Get mess daily expenses error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const getMessDailyExpenseById = async (req, res) => {
  try {
    const { id } = req.params;
    const hostel_id = req.user.hostel_id;

    const expense = await MessDailyExpense.findOne({
      where: { id, hostel_id },
      include: [
        {
          model: ExpenseType,
          as: 'ExpenseType',
          attributes: ['id', 'name']
        },
        {
          model: User,
          as: 'RecordedBy',
          attributes: ['userId', 'userName']
        }
      ]
    });

    if (!expense) {
      return res.status(404).json({ success: false, message: 'Mess daily expense not found' });
    }

    res.json({ success: true, data: expense });
  } catch (error) {
    console.error('Get mess daily expense by ID error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const updateMessDailyExpense = async (req, res) => {
  try {
    const { id } = req.params;
    const { expense_type_id, amount, expense_date, description } = req.body;
    const hostel_id = req.user.hostel_id;

    const messExpense = await MessDailyExpense.findOne({ where: { id, hostel_id } });

    if (!messExpense) {
      return res.status(404).json({ success: false, message: 'Mess daily expense not found' });
    }

    await messExpense.update({
      expense_type_id,
      amount,
      expense_date,
      description
    });

    res.json({ success: true, data: messExpense, message: 'Mess daily expense updated successfully' });
  } catch (error) {
    console.error('Update mess daily expense error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const deleteMessDailyExpense = async (req, res) => {
  try {
    const { id } = req.params;
    const hostel_id = req.user.hostel_id;

    const result = await MessDailyExpense.destroy({ where: { id, hostel_id } });

    if (result === 0) {
      return res.status(404).json({ success: false, message: 'Mess daily expense not found' });
    }

    res.json({ success: true, message: 'Mess daily expense deleted successfully' });
  } catch (error) {
    console.error('Delete mess daily expense error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
// const createExpenseTypeForMess = async (req, res) => {
//   try {
//     const { name, description } = req.body;

//     if (!name) {
//       return res.status(400).json({
//         success: false,
//         message: 'Expense Type name is required'
//       });
//     }

//     const expenseType = await ExpenseType.create({
//       name,
//       description,
//       is_active: true // Default to active when created
//     });

//     res.status(201).json({
//       success: true,
//       data: expenseType,
//       message: 'Expense Type created successfully'
//     });
//   } catch (error) {
//     console.error('Mess Expense Type creation error:', error);
//     res.status(500).json({ success: false, message: 'Server error: ' + error.message });
//   }
// };
export const createExpenseType = async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Name is required'
      });
    }

    const expenseType = await ExpenseType.create({
      name,
      description
    });

    res.status(201).json({
      success: true,
      data: expenseType,
      message: 'Expense type created successfully'
    });
  } catch (error) {
    console.error('Expense type creation error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getExpenseTypes = async (req, res) => {
  try {
    const { search } = req.query;

    let whereClause = { is_active: true };

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    const expenseTypes = await ExpenseType.findAll({
      where: whereClause,
      order: [['name', 'ASC']]
    });

    res.json({ success: true, data: expenseTypes });
  } catch (error) {
    console.error('Expense types fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const updateExpenseType = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const expenseType = await ExpenseType.findByPk(id);

    if (!expenseType) {
      return res.status(404).json({
        success: false,
        message: 'Expense type not found'
      });
    }

    await expenseType.update({
      name,
      description
    });

    res.json({
      success: true,
      data: expenseType,
      message: 'Expense type updated successfully'
    });
  } catch (error) {
    console.error('Expense type update error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const deleteExpenseType = async (req, res) => {
  try {
    const { id } = req.params;

    const expenseType = await ExpenseType.findByPk(id);

    if (!expenseType) {
      return res.status(404).json({
        success: false,
        message: 'Expense type not found'
      });
    }

    await expenseType.update({ is_active: false });

    res.json({
      success: true,
      message: 'Expense type deactivated successfully'
    });
  } catch (error) {
    console.error('Expense type deletion error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
// Add this function to your CreateMenu component
export const calculateMultiBatchPrice = async (itemId, requestedQuantity) => {
  try {
    console.log(`[createMenu] Fetching batches for item ${itemId} to compute weighted average`);
    const response = await messAPI.getItemBatches(itemId);
    const batches = (response.data?.data || []).filter((b) => b.status === "active" && parseFloat(b.quantity_remaining) > 0);

    if (!batches.length || requestedQuantity <= 0) {
      console.warn("[createMenu] No active batches or zero quantity; returning zeros");
      return { totalCost: 0, batchBreakdown: [], averageUnitPrice: 0, consumedQuantity: 0, shortage: requestedQuantity };
    }

    const totalQty = batches.reduce((sum, batch) => sum + parseFloat(batch.quantity_remaining), 0);
    const totalValue = batches.reduce((sum, batch) => sum + parseFloat(batch.quantity_remaining) * parseFloat(batch.unit_price), 0);
    const avgUnit = totalQty > 0 ? totalValue / totalQty : 0;

    console.log(`[createMenu] Weighted average = ${avgUnit.toFixed(4)} from totalQty ${totalQty.toFixed(3)} value ${totalValue.toFixed(2)}`);

    let remaining = requestedQuantity;
    const breakdown = [];

    for (const batch of batches) {
      if (remaining <= 0) break;
      const qty = Math.min(parseFloat(batch.quantity_remaining), remaining);
      breakdown.push({
        batch_id: batch.id,
        quantity: qty,
        unit_price: avgUnit,
        cost: qty * avgUnit,
        purchase_date: batch.purchase_date,
      });
      remaining -= qty;
      console.log(`[createMenu] Consuming ${qty.toFixed(3)} (value ${(qty * avgUnit).toFixed(2)}) from batch #${batch.id}`);
    }

    const consumed = requestedQuantity - remaining;
    return {
      totalCost: consumed * avgUnit,
      batchBreakdown: breakdown,
      averageUnitPrice: avgUnit,
      consumedQuantity: consumed,
      shortage: Math.max(0, remaining),
    };
  } catch (error) {
    console.error("[createMenu] Error calculating weighted average price:", error);
    return { totalCost: 0, batchBreakdown: [], averageUnitPrice: 0, consumedQuantity: 0, shortage: requestedQuantity };
  }
};

export const createSpecialConsumption = async (req, res) => {
  const { name, description, consumption_date, items } = req.body;
  const user_id = req.user.userId;
  const transaction = await sequelize.transaction();

  try {
    const ctx = await messInventoryContext(req, transaction);
    if (!name || !consumption_date) {
      throw new Error('Consumption name and date are required.');
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      throw new Error('At least one item must be provided for consumption.');
    }
    const policy = ctx.inventory_id ? await inventoryPolicy(ctx.inventory_id, consumption_date, transaction) : null;
    const hostel_id = policy?.mode === 'shared' ? null : req.user.hostel_id || ctx.primary_hostel_id;

    const consumptionsForLogic = items.map(item => ({
      item_id: item.item_id,
      quantity_consumed: parseFloat(item.quantity_consumed),
      unit: item.unit_id,
      consumption_date,
      meal_type: 'snacks', // Use a generic meal_type
    }));

    // Record the consumption using existing logic
    const { lowStockItems, createdDailyConsumptions } = await _recordBulkConsumptionLogic(
      consumptionsForLogic,
      hostel_id,
      user_id,
      transaction,
      ctx.inventory_id
    );

    if (!createdDailyConsumptions || createdDailyConsumptions.length === 0) {
      throw new Error("Failed to record any item consumptions in the database.");
    }

    const totalCost = createdDailyConsumptions.reduce((sum, record) => sum + parseFloat(record.total_cost), 0);

    const specialConsumption = await SpecialConsumption.create({
      hostel_id,
      inventory_id: ctx.inventory_id,
      name,
      description,
      consumption_date,
      recorded_by: user_id,
      total_cost: totalCost,
    }, { transaction });

    const consumptionItemPromises = createdDailyConsumptions.map(dc => {
      return SpecialConsumptionItem.create({
        special_consumption_id: specialConsumption.id,
        item_id: dc.item_id,
        daily_consumption_id: dc.id,
        quantity_consumed: dc.quantity_consumed,
        unit_id: dc.unit,
        cost: dc.total_cost,
      }, { transaction });
    });

    await Promise.all(consumptionItemPromises);

    await transaction.commit();

    // ============ EMAIL NOTIFICATION TO ADMIN ============
    // Fetch additional data for email after transaction commits
    try {
      // Get hostel name
      const hostel = hostel_id ? await Hostel.findByPk(hostel_id, { attributes: ['name'] }) : null;
      
      // Get user (mess staff) name
      const messUser = await User.findByPk(user_id, { attributes: ['userName', 'userMail'] });
      
      // Get item details for email
      const itemIds = createdDailyConsumptions.map(dc => dc.item_id);
      const itemDetails = await Item.findAll({
        where: { id: { [Op.in]: itemIds } },
        include: [{ model: UOM, as: 'UOM', attributes: ['abbreviation'] }],
        attributes: ['id', 'name']
      });
      
      const itemMap = new Map(itemDetails.map(item => [item.id, item]));
      
      // Prepare items data for email
      const emailItems = createdDailyConsumptions.map(dc => {
        const itemInfo = itemMap.get(dc.item_id);
        return {
          item_name: itemInfo ? itemInfo.name : `Item #${dc.item_id}`,
          quantity_consumed: dc.quantity_consumed,
          unit: itemInfo && itemInfo.UOM ? itemInfo.UOM.abbreviation : 'unit',
          cost: dc.total_cost
        };
      });

      // Send email notification to admin
      const emailResult = await sendConsumptionNotificationToAdmin({
        eventName: name,
        consumptionDate: moment(consumption_date).format('DD MMM YYYY'),
        description: description || '',
        items: emailItems,
        totalCost: totalCost,
        recordedBy: messUser ? messUser.userName : 'Mess Staff',
        hostelName: hostel?.name || ctx.inventory?.name,
        lowStockItems: lowStockItems || []
      });

      if (emailResult.success) {
        console.log(`[SpecialConsumption] âœ… Admin notification email sent successfully for "${name}"`);
      } else {
        console.warn(`[SpecialConsumption] âš ï¸ Failed to send admin notification email: ${emailResult.error}`);
      }

    } catch (emailError) {
      // Don't fail the main operation if email fails - just log the error
      console.error('[SpecialConsumption] âŒ Error sending email notification:', emailError.message);
    }
    // ============ END EMAIL NOTIFICATION ============

    res.status(201).json({
      success: true,
      message: 'Special consumption recorded successfully. Admin has been notified via email.',
      data: {
        ...specialConsumption.toJSON(),
        lowStockItems,
      },
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Special consumption creation error:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `Server error: ${error.message}` });
  }
};


export const getSpecialConsumptions = async (req, res) => {
  try {
    const { from_date, to_date, search } = req.query;
    const ctx = await messInventoryContext(req);

    const whereClause = inventoryOwnedWhere(ctx);

    if (from_date && to_date) {
      whereClause.consumption_date = { [Op.between]: [from_date, to_date] };
    }

    if (search) {
      whereClause.name = { [Op.like]: `%${search}%` };
    }

    const consumptions = await SpecialConsumption.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'RecordedBy', attributes: ['userId', 'userName'] }
      ],
      order: [['consumption_date', 'DESC'], ['createdAt', 'DESC']],
    });

    res.json({ success: true, data: consumptions });
  } catch (error) {
    console.error('Get special consumptions error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

export const getSpecialConsumptionById = async (req, res) => {
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req);

    const consumption = await SpecialConsumption.findOne({
      where: { id, ...inventoryOwnedWhere(ctx) },
      include: [
        { model: User, as: 'RecordedBy', attributes: ['userId', 'userName'] },
        {
          model: SpecialConsumptionItem,
          as: 'ItemsConsumed',
          include: [
            { model: Item, attributes: ['id', 'name'] },
            { model: UOM, attributes: ['id', 'abbreviation'] },
          ],
        },
      ],
    });

    if (!consumption) {
      return res.status(404).json({ success: false, message: 'Record not found.' });
    }

    res.json({ success: true, data: consumption });
  } catch (error) {
    console.error('Get special consumption by ID error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
// In messController.js

// NEW: Function to get Additional Income related to menu rounding
export const getMenuRoundingAdjustments = async (req, res) => {
  try {
    const { from_date, to_date } = req.query;
    const ctx = await messInventoryContext(req);

    const roundingIncomeType = await IncomeType.findOne({
      where: { name: MENU_ROUNDING_INCOME_TYPE_NAME }
    });

    if (!roundingIncomeType) {
      return res.status(200).json({ success: true, data: [], message: 'No "Menu Rounding Adjustments" income type found.' });
    }

    let whereClause = {
      ...inventoryOwnedWhere(ctx),
      income_type_id: roundingIncomeType.id
    };

    if (from_date && to_date) {
      whereClause.received_date = {
        [Op.between]: [from_date, to_date]
      };
    }

    const adjustments = await AdditionalIncome.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'IncomeReceivedBy', attributes: ['userId', 'userName'] },
        { model: IncomeType, as: 'IncomeType', attributes: ['id', 'name'] }
      ],
      order: [['received_date', 'DESC']],
    });

    res.status(200).json({ success: true, data: adjustments });

  } catch (error) {
    console.error('Error fetching menu rounding adjustments:', error);
    res.status(500).json({ success: false, message: `Server error: ${error.message}` });
  }
};

// NEW: Function to get Additional Income related to daily charge rounding
export const getDailyChargeRoundingAdjustments = async (req, res) => {
  try {
    const { from_date, to_date } = req.query;
    const ctx = await messInventoryContext(req);

    const roundingIncomeType = await IncomeType.findOne({
      where: { name: DAILY_CHARGE_ROUNDING_INCOME_TYPE_NAME }
    });

    if (!roundingIncomeType) {
      return res.status(200).json({ success: true, data: [], message: 'No "Daily Charge Rounding Adjustments" income type found.' });
    }

    let whereClause = {
      ...inventoryOwnedWhere(ctx),
      income_type_id: roundingIncomeType.id
    };

    if (from_date && to_date) {
      whereClause.received_date = {
        [Op.between]: [from_date, to_date]
      };
    }

    const adjustments = await AdditionalIncome.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'IncomeReceivedBy', attributes: ['userId', 'userName'] },
        { model: IncomeType, as: 'IncomeType', attributes: ['id', 'name'] }
      ],
      order: [['received_date', 'DESC']],
    });

    res.status(200).json({ success: true, data: adjustments });

  } catch (error) {
    console.error('Error fetching daily charge rounding adjustments:', error);
    res.status(500).json({ success: false, message: `Server Error: ${error.message}` });
  }
};

// REVISED getRoundingAdjustments: Now fetches all relevant rounding types
export const getRoundingAdjustments = async (req, res) => {
  try {
    const { from_date, to_date } = req.query;
    const ctx = await messInventoryContext(req);

    // Find all IncomeTypes whose names contain keywords related to rounding
    const roundingIncomeTypes = await IncomeType.findAll({
      where: {
        name: {
          [Op.or]: [
            { [Op.like]: `%${MENU_ROUNDING_INCOME_TYPE_NAME}%` },
            { [Op.like]: `%${DAILY_CHARGE_ROUNDING_INCOME_TYPE_NAME}%` },
            { [Op.like]: `%Rounding Adjustments%` } // Catch older/generic ones like your ID 6
            // Add any other specific names from your tbl_incometype that are related to rounding
          ]
        }
      }
    });

    const roundingIncomeTypeIds = roundingIncomeTypes.map(type => type.id);

    if (roundingIncomeTypeIds.length === 0) {
      return res.status(200).json({ success: true, data: [], message: 'No relevant rounding adjustment income types found.' });
    }

    let whereClause = {
      ...inventoryOwnedWhere(ctx),
      income_type_id: { [Op.in]: roundingIncomeTypeIds } // Filter by all identified rounding IDs
    };

    if (from_date && to_date) {
      whereClause.received_date = {
        [Op.between]: [from_date, to_date]
      };
    }

    const adjustments = await AdditionalIncome.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'IncomeReceivedBy', attributes: ['userId', 'userName'] },
        { model: IncomeType, as: 'IncomeType', attributes: ['id', 'name'] }
      ],
      order: [['received_date', 'DESC']],
    });

    res.status(200).json({ success: true, data: adjustments });

  } catch (error) {
    console.error('Error fetching rounding adjustments:', error);
    res.status(500).json({ success: false, message: `Server Error: ${error.message}` });
  }
};
// Add this new function inside messController.js

// In messController.js
export const getLatestPurchaseReport = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);
    const { store_id } = req.query;

    const replacements = { ...(await stockScopeFromContext(ctx)) };

    const whereConditions = [
      `it.transaction_type = 'purchase'`,
      `it.inventory_id = :inventory_id`
    ];

    if (store_id) {
      whereConditions.push(`it.store_id = :store_id`);
      replacements.store_id = store_id;
    }

    const whereClauseString = whereConditions.join(' AND ');

    const query = `
      WITH LatestTransactions AS (
        SELECT
          it.item_id,
          it.store_id,
          it.quantity,
          it.unit_price,
          it.transaction_date,
          ROW_NUMBER() OVER(PARTITION BY it.item_id ORDER BY it.transaction_date DESC, it.id DESC) as rn
        FROM \`tbl_inventorytransaction\` AS it
        WHERE ${whereClauseString}
      )
      SELECT
        i.name AS "itemName",
        s.name AS "storeName",
        lt.quantity,
        lt.unit_price AS "unitPrice",
        (lt.quantity * lt.unit_price) AS "totalCost"
      FROM LatestTransactions AS lt
      JOIN \`tbl_item\` AS i ON i.id = lt.item_id
      LEFT JOIN \`tbl_store\` AS s ON s.id = lt.store_id -- <<< THIS IS THE FIX (was JOIN)
      WHERE lt.rn = 1
      ORDER BY i.name;
    `;

    const reportData = await sequelize.query(query, {
      replacements,
      type: sequelize.QueryTypes.SELECT,
    });

    res.json({ success: true, data: reportData });
  } catch (error) {
    console.error('Error generating latest purchase report:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const correctLastPurchase = async (req, res) => {
  const { item_id, new_quantity, new_unit_price } = req.body;
  const transaction = await sequelize.transaction();

  try {
    const ctx = await messInventoryContext(req, transaction);
    const scope = await stockScopeFromContext(ctx, transaction);
    if (!item_id || new_quantity === undefined || new_unit_price === undefined) {
      throw new Error("Item ID, new quantity, and new unit price are required.");
    }
    if (!Number.isFinite(Number(new_quantity)) || Number(new_quantity) <= 0 || !Number.isFinite(Number(new_unit_price)) || Number(new_unit_price) < 0) {
      throw new Error('Corrected quantity must be positive and price must be non-negative.');
    }

    // 1. Find the latest inventory BATCH for this item
    const latestBatch = await InventoryBatch.findOne({
      where: { item_id, ...scope },
      order: [['purchase_date', 'DESC'], ['id', 'DESC']],
      transaction
    });

    if (!latestBatch) {
      throw new Error("No purchase batch found for this item to correct.");
    }

    // 2. IMPORTANT: Check if items from this batch have already been consumed
    if (Number(latestBatch.quantity_remaining) !== Number(latestBatch.quantity_purchased)) {
      throw new Error('Cannot correct purchase: this batch has consumption or returns. Use a stock adjustment.');
    }

    // 3. Find the corresponding inventory TRANSACTION to correct
    const latestTransaction = await InventoryTransaction.findOne({
      where: {
        item_id,
        ...scope,
        transaction_type: 'purchase',
        // Match the transaction to the batch by date and price (this assumes one purchase per item per day, which is reasonable)
        // A better approach in the future would be to link transaction_id to batch_id
        transaction_date: latestBatch.purchase_date,
        unit_price: latestBatch.unit_price,
        quantity: latestBatch.quantity_purchased,
      },
      order: [['createdAt', 'DESC']],
      transaction
    });

    if (!latestTransaction) {
      throw new Error("Could not find the matching purchase transaction log to correct.");
    }

    const old_quantity = parseFloat(latestBatch.quantity_purchased);
    const quantity_difference = parseFloat(new_quantity) - old_quantity;

    // 4. Update the Inventory Batch
    await latestBatch.update({
      quantity_purchased: new_quantity,
      quantity_remaining: new_quantity, // Since none was consumed, remaining equals purchased
      unit_price: new_unit_price
    }, { transaction });

    // 5. Update the Inventory Transaction Log
    await latestTransaction.update({
      quantity: new_quantity,
      unit_price: new_unit_price
    }, { transaction });

    // 6. Adjust the main Item Stock total
    const itemStock = await ItemStock.findOne({ where: { item_id, ...scope }, transaction });
    if (itemStock) {
      // Adjust by the difference
      itemStock.current_stock = parseFloat(itemStock.current_stock) + quantity_difference;
      await itemStock.save({ transaction });
    }

    await transaction.commit();
    res.json({ success: true, message: 'Last purchase corrected successfully.' });

  } catch (error) {
    await transaction.rollback();
    console.error('Error correcting last purchase:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
/**
 * Fetches enrolled hosteller students stored in the database where role is 'student'
 */
const getHostellerStudentsFromDB = async ({ hostel_id = null, college = null, requires_bed = null, session_id = null, transaction = null } = {}) => {
  try {
    let enrollmentWhere = {
      status: 'active'
    };

    if (hostel_id && hostel_id !== 0 && hostel_id !== 'all') {
      enrollmentWhere.hostel_id = Array.isArray(hostel_id) ? { [Op.in]: hostel_id } : hostel_id;
    }
    if (college && college !== 'all') {
      enrollmentWhere.college = college;
    }
    if (session_id && session_id !== 'all' && session_id !== 'undefined') {
      enrollmentWhere.session_id = parseInt(session_id, 10);
    }
    if (requires_bed === 'true' || requires_bed === true || requires_bed === 1 || requires_bed === '1') {
      enrollmentWhere.requires_bed = { [Op.in]: [true, 1] };
    }

    const enrollments = await Enrollment.findAll({
      where: enrollmentWhere,
      include: [
        {
          model: User,
          as: 'Student',
          attributes: ['userId', 'userName', 'roll_number', 'userMail', 'status', 'roleId', 'hostel_id'],
          required: false
        },
        {
          model: Session,
          attributes: ['id', 'name'],
          required: false
        }
      ],
      order: [[{ model: User, as: 'Student' }, 'userName', 'ASC']],
      transaction: transaction || undefined
    });

    return enrollments.map(e => {
      const plain = e.get ? e.get({ plain: true }) : e;
      const student = plain.Student || {};
      const roll = student.roll_number || plain.roll_number || '';
      const sId = student.userId || plain.student_id;
      const sName = student.userName || student.name || `Student ${roll}`;
      return {
        id: sId,
        userId: sId,
        student_id: sId,
        hostel_id: plain.hostel_id ?? student.hostel_id ?? null,
        enrollment_id: plain.id,
        userName: sName,
        username: sName,
        name: sName,
        roll_number: roll,
        registerNumber: roll,
        userMail: student.userMail || '',
        email: student.userMail || '',
        college: plain.college || 'NEC',
        requires_bed: Boolean(plain.requires_bed),
        remaining_dues: plain.remaining_dues || 0,
        session_id: plain.session_id,
        session_name: plain.Session?.name || ''
      };
    });
  } catch (err) {
    console.error('[Mess DB Students Query Error]:', err);
    return [];
  }
};

export const getMessFeeSummary = async (req, res) => {
  try {
    const { month, year } = req.query;
    const ctx = await messInventoryContext(req);

    if (!month || !year) {
      return res.status(400).json({
        success: false,
        message: 'Month and year are required query parameters.'
      });
    }

    // 1. Fetch hosteller students stored in DB where roles.rolename = 'student'
    const students = await getHostellerStudentsFromDB({ hostel_id: ctx.hostel_ids });

    if (students.length === 0) {
      return res.json({
        success: true,
        data: { students: [], summary: {} }
      });
    }

    // 2. Get all mess bills for the specified month and year
    const bills = await MessBill.findAll({
      where: {
        hostel_id: { [Op.in]: ctx.hostel_ids },
        month,
        year
      }
    });

    // 3. Create a map for quick lookup of bills by student_id
    const billMap = new Map();
    bills.forEach(bill => billMap.set(String(bill.student_id), bill));

    // 4. Combine student data with their bill information
    let totalAmount = 0;
    let pendingAmount = 0;
    let paidAmount = 0;
    let pendingBills = 0;
    let paidBills = 0;

    const studentsWithFees = students.map(student => {
      const studentId = String(student.userId || student.id);
      const bill = billMap.get(studentId);

      if (bill) {
        totalAmount += parseFloat(bill.amount);
        if (bill.status === 'paid') {
          paidAmount += parseFloat(bill.amount);
          paidBills++;
        } else {
          pendingAmount += parseFloat(bill.amount);
          pendingBills++;
        }
        return {
          ...student,
          amount: bill.amount,
          status: bill.status,
          due_date: bill.due_date,
          payment_date: bill.payment_date,
          bill_id: bill.id
        };
      } else {
        return {
          ...student,
          amount: 0,
          status: 'not_generated',
          due_date: null,
          payment_date: null,
          bill_id: null
        };
      }
    });

    res.json({
      success: true,
      data: {
        students: studentsWithFees,
        summary: {
          totalStudents: students.length,
          totalAmount: totalAmount.toFixed(2),
          pendingAmount: pendingAmount.toFixed(2),
          paidAmount: paidAmount.toFixed(2),
          billsGenerated: bills.length,
          pendingBills,
          paidBills
        }
      }
    });

  } catch (error) {
    console.error('Error fetching mess fee summary:', error);
    res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

export const getStudentFeeBreakdown = async (req, res) => {
  try {
    const { month, year } = req.query;
    const ctx = await messInventoryContext(req);
    const reports = await Promise.all(ctx.hostel_ids.map(hid => loadMonthlyMessReport(hid, month, year)));
    const rows = reports.flatMap(report => report.data || []);
    res.json({ success: true, data: rows.map(row => ({
      userId: row.studentId, userName: row.name, roll_number: row.regNo,
      baseDays: row.baseDays, approvedReductionDays: row.approvedReductionDays, messDays: row.messDays,
      mess_bill: Number(row.messAmount).toFixed(2), water_bill: Number(row.waterCharges || 0).toFixed(2),
      special_food_cost: Number(row.specialFoodAmount || 0).toFixed(2),
      other_expenses: (Number(row.additionalAmount || 0) - Number(row.waterCharges || 0) - Number(row.specialFoodAmount || 0) + Number(row.bedCharges || 0) + Number(row.hinduIndianExpress || 0)).toFixed(2),
      total: Number(row.finalAmount).toFixed(2)
    })) });
  } catch (error) { res.status(error.status || 500).json({ message: error.message }); }
};
export const getSessions = async (req, res) => {
    try {
        const sessions = await Session.findAll({ where: { is_active: true }, order: [['start_date', 'DESC']] });
        res.json({ success: true, data: sessions });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error fetching sessions: ' + error.message });
    }
};

// Also, add CRUD functions for the new StudentFee model
export const createStudentFee = async (req, res) => {
  try {
    const { student_id, fee_type, amount, description, month, year } = req.body;
    const ctx = await messInventoryContext(req);
    const hostel_id = await resolveStudentHostelId(ctx, student_id);
    if (!hostel_id) return res.status(404).json({ success: false, message: 'Student not found in this workspace.' });
    const issued_by = req.user.userId || req.user.id;

    const fee = await StudentFee.create({
      student_id, hostel_id, fee_type, amount, description, month, year, issued_by
    });

    res.status(201).json({ success: true, data: fee, message: 'Fee created successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// messController.js - Modifications to createBulkStudentFee

export const createBulkStudentFee = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { session_id, fee_type, amount, month, year, student_ids, description } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const issued_by = req.user?.userId || req.user?.id || 1;

    let targetStudentIds = [];
    const studentHostelMap = new Map();

    // 1. Determine which students to target
    if (student_ids && Array.isArray(student_ids) && student_ids.length > 0) {
      targetStudentIds = student_ids;
      const enrollments = await Enrollment.findAll({
        where: { student_id: { [Op.in]: targetStudentIds }, hostel_id: { [Op.in]: ctx.hostel_ids }, status: 'active' },
        attributes: ['student_id', 'hostel_id'],
        raw: true,
        transaction,
      });
      enrollments.forEach(e => studentHostelMap.set(Number(e.student_id), Number(e.hostel_id)));
      if (targetStudentIds.some(id => !studentHostelMap.has(Number(id)))) {
        throw Object.assign(new Error('One or more students lack an active enrollment in this workspace.'), { status: 403 });
      }
    } else {
      // SESSION-BASED BULK LOGIC
      if (!session_id) throw new Error('Session ID is required');

      const enrollmentWhere = {
        session_id: parseInt(session_id, 10),
        status: 'active',
        hostel_id: { [Op.in]: ctx.hostel_ids },
      };

      // ONLY filter by requires_bed if it's a bed charge
      if (fee_type === 'bed_charge') {
        enrollmentWhere.requires_bed = { [Op.in]: [true, 1] };
      }

      const enrollments = await Enrollment.findAll({
        where: enrollmentWhere,
        attributes: ['student_id', 'hostel_id'],
        raw: true,
        transaction
      });
      targetStudentIds = enrollments.map(e => e.student_id);
      enrollments.forEach(e => studentHostelMap.set(Number(e.student_id), Number(e.hostel_id)));
    }

    if (targetStudentIds.length === 0) {
      await transaction.rollback();
      return res.status(404).json({ 
        success: false, 
        message: `No eligible students found for session ${session_id}.` 
      });
    }

    // 2. Logic specific to Bed Charges (Decrementing dues)
    if (fee_type === 'bed_charge') {
      const activeEnrollments = await Enrollment.findAll({
        where: {
          student_id: { [Op.in]: targetStudentIds },
          status: 'active'
        },
        transaction
      });

      if (activeEnrollments.length > 0) {
        await Enrollment.decrement('remaining_dues', {
          by: 1,
          where: { id: { [Op.in]: activeEnrollments.map(e => e.id) } },
          transaction
        });
      }
    }

    // 3. Prevent Duplicates (Don't apply the SAME fee type twice in the same month)
    const existingFees = await StudentFee.findAll({
      where: { 
        student_id: { [Op.in]: targetStudentIds }, 
        fee_type, 
        month, 
        year 
      },
      attributes: ['student_id'],
      transaction
    });

    const existingFeeStudentIds = existingFees.map(fee => fee.student_id);
    const eligibleStudentIds = targetStudentIds.filter(id => !existingFeeStudentIds.includes(id));

    if (eligibleStudentIds.length === 0) {
        await transaction.rollback();
        return res.status(400).json({ success: false, message: 'Fees already exist for all selected students this month.' });
    }

    // 4. Create the records
    const feesToCreate = eligibleStudentIds.map(student_id => ({
      student_id,
      hostel_id: studentHostelMap.get(Number(student_id)),
      fee_type,
      amount,
      description: description || `${fee_type} fee for ${month}/${year}`,
      month,
      year,
      issued_by
    }));

    await StudentFee.bulkCreate(feesToCreate, { transaction });
    await transaction.commit();

    res.status(201).json({ 
      success: true, 
      message: `Created ${fee_type} fees for ${feesToCreate.length} students.` 
    });

  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error("BULK FEE ERROR:", error);
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

export const getStudents = async (req, res) => {
  try {
    let targetHostel;
    if (req.staffWorkspace?.role === 'mess' || req.inventory_id || (!req.staffWorkspace && req.user.role === 'mess')) {
      const ctx = await messInventoryContext(req);
      const requested = Number(req.query.hostel_id);
      if (requested > 0) {
        if (!ctx.hostel_ids.includes(requested)) {
          return res.status(403).json({ success: false, message: 'This hostel belongs to another inventory.' });
        }
        targetHostel = requested;
      } else {
        targetHostel = ctx.hostel_ids;
      }
    } else {
      const hostel_id = req.user.role === 'admin' ? Number(req.query.hostel_id || req.user.hostel_id) : (req.user?.hostel_id || req.user?.hostelId);
      if (!hostel_id) return res.status(400).json({ success: false, message: 'Select a hostel.' });
      targetHostel = hostel_id;
    }
    const { requires_bed, session_id, college } = req.query;

    // Fetch stored hosteller students from DB where roles.rolename = 'student'
    const students = await getHostellerStudentsFromDB({
      hostel_id: targetHostel,
      college,
      requires_bed,
      session_id
    });

    res.json({ success: true, data: students });
  } catch (error) {
    console.error("FATAL ERROR IN GET STUDENTS:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getStudentFees = async (req, res) => {
    try {
        const { month, year, fee_type, session_id } = req.query;
        const ctx = await messInventoryContext(req);
        const hostelFilter = ctx.hostel_ids.length > 1 ? { [Op.in]: ctx.hostel_ids } : ctx.primary_hostel_id;

        let whereClause = {};
        if (hostelFilter) whereClause.hostel_id = hostelFilter;
        if (month) whereClause.month = parseInt(month, 10);
        if (year) whereClause.year = parseInt(year, 10);
        if (fee_type) whereClause.fee_type = fee_type;

        if (session_id && session_id !== 'undefined' && session_id !== 'all') {
          const sessionEnrollments = await Enrollment.findAll({
            where: { session_id: parseInt(session_id, 10), ...(hostelFilter ? { hostel_id: hostelFilter } : {}) },
            attributes: ['student_id'],
            raw: true
          });
          const sessionStudentIds = sessionEnrollments.map(e => e.student_id);
          whereClause.student_id = { [Op.in]: sessionStudentIds };
        }

        const fees = await StudentFee.findAll({
            where: whereClause,
            include: [
                { model: User, as: 'Student', attributes: ['userId', 'userName', 'roll_number', 'userMail'], required: false },
                { model: User, as: 'IssuedBy', attributes: ['userId', 'userName'], required: false }
            ],
            order: [['createdAt', 'DESC']],
        });

        const studentIds = fees.map(f => f.student_id).filter(Boolean);
        
        // Lookup from User table
        const localUsers = await User.findAll({
          where: { userId: { [Op.in]: studentIds } },
          attributes: ['userId', 'userName', 'roll_number', 'userMail'],
          raw: true
        });
        const userMap = new Map(localUsers.map(u => [String(u.userId), u]));

        // Lookup from Enrollment table to get roll_number if not in User
        const enrollments = await Enrollment.findAll({
          where: { student_id: { [Op.in]: studentIds } },
          attributes: ['student_id', 'roll_number', 'college'],
          raw: true
        });
        const enrollMap = new Map(enrollments.map(e => [String(e.student_id), e]));

        const imsRolls = fees.flatMap(fee => {
          const enrollment = enrollMap.get(String(fee.student_id));
          return fee.Student?.userName || enrollment?.college !== 'nec' ? [] : [enrollment.roll_number];
        });
        const imsStudents = await findImsStudentsByRolls(imsRolls).catch(() => new Map());
        const enrichedFees = fees.map(f => {
          const plain = f.get ? f.get({ plain: true }) : f;
          const u = userMap.get(String(plain.student_id));
          const e = enrollMap.get(String(plain.student_id));
          const imsStudent = e?.college === 'nec' ? imsStudents.get(normalizeRoll(e.roll_number)) : null;

          const sName = plain.Student?.userName || u?.userName || imsStudent?.name || `Student #${plain.student_id}`;
          const sRoll = plain.Student?.roll_number || u?.roll_number || e?.roll_number || imsStudent?.roll_number || `#${plain.student_id}`;
          const sEmail = plain.Student?.userMail || u?.userMail || imsStudent?.email || '';

          return {
            ...plain,
            Student: {
              userId: plain.student_id,
              userName: sName,
              username: sName,
              roll_number: sRoll,
              userMail: sEmail
            },
            userName: sName,
            roll_number: sRoll
          };
        });

        res.json({ success: true, data: enrichedFees });

    } catch (error) {
        console.error('Error fetching student fees:', error);
        res.status(500).json({ success: false, message: 'Server error: ' + error.message });
    }
};
export const createIncomeEntry = async (req, res) => {
  console.log('--- [START] Create Income Entry (Cash Token/Sister Concern) ---');
  const { type, amount, description, date } = req.body;
  const recorded_by = req.user.userId || req.user.id;

  try {
    const ctx = await messInventoryContext(req);
    console.log('[LOG] Received payload:', req.body);
    if (!type || !amount || !date) {
      throw new Error('Type, amount, and date are required.');
    }

    const policy = ctx.inventory_id ? await inventoryPolicy(ctx.inventory_id, date) : null;
    const hostelId = req.user.hostel_id || (ctx.hostel_ids.length === 1 ? ctx.primary_hostel_id : null);
    if (policy?.mode !== 'shared' && !hostelId) {
      return res.status(409).json({ message: 'Choose the hostel that received this income.' });
    }
    if (policy?.mode === 'hostel' && !policy.hostel_ids.includes(Number(hostelId))) {
      return res.status(409).json({ message: 'This hostel was not in the inventory for the billing period.' });
    }

    // Find or create the IncomeType to ensure it exists
    const [incomeType] = await IncomeType.findOrCreate({
      where: { name: type },
      defaults: { name: type, description: `Entries for ${type}` }
    });

    const newEntry = await AdditionalIncome.create({
      inventory_id: ctx.inventory_id || null,
      hostel_id: policy?.mode === 'shared' ? null : hostelId,
      income_type_id: incomeType.id,
      amount: parseFloat(amount),
      description,
      received_date: date,
      received_by: recorded_by,
    });
    
    console.log('[LOG] Successfully created new AdditionalIncome entry.');
    console.log('--- [END] Create Income Entry ---');

    res.status(201).json({
      success: true,
      message: `Entry for '${type}' created successfully.`,
      data: newEntry,
    });

  } catch (error) {
    console.error('--- [ERROR] Creating Income Entry:', error);
    res.status(500).json({ success: false, message: `Server error: ${error.message}` });
  }
};

export const getIncomeEntries = async (req, res) => {
  console.log('--- [START] Get Income Entries ---');
  try {
    const ctx = await messInventoryContext(req);
    
    // Find the IDs for the two specific types
    const incomeTypes = await IncomeType.findAll({
        where: { name: { [Op.in]: ['Sister Concern Bill', 'Cash Token'] } },
        attributes: ['id']
    });
    const typeIds = incomeTypes.map(t => t.id);

    const entries = await AdditionalIncome.findAll({
      where: {
        ...inventoryOwnedWhere(ctx),
        income_type_id: { [Op.in]: typeIds }
      },
      include: [
        { model: IncomeType, as: 'IncomeType' },
        { model: User, as: 'IncomeReceivedBy', attributes: ['userId', 'userName'] }
      ],
      order: [['received_date', 'DESC']],
      limit: 200,
    });

    console.log(`[LOG] Found ${entries.length} income entries.`);
    console.log('--- [END] Get Income Entries ---');
    res.json({ success: true, data: entries });

  } catch (error) {
    console.error('--- [ERROR] Fetching Income Entries:', error);
    res.status(500).json({ success: false, message: `Server error: ${error.message}` });
  }
};
// In messController.js

// ... (previous imports and functions)

export const generateMonthlyMessReport = async (req, res) => {
  try {
    const { month, year, college } = req.query;
    const ctx = await messInventoryContext(req);
    const hostelIds = req.query.hostel_id && req.user.hostel_id ? [Number(req.user.hostel_id)] : ctx.hostel_ids;
    if (hostelIds.length <= 1) {
      const hostelId = ctx.primary_hostel_id;
      const { calculation, ...report } = await loadMonthlyMessReport(hostelId, month, year, college);
      if (!calculation) return res.json(report);
      const ratesLocked = Boolean(calculation.finalized || calculation.legacyFinalized);
      const issuedBills = ratesLocked
        ? await MessBill.findAll({ where: { hostel_id: hostelId, month, year }, attributes: ['student_id'], raw: true })
        : [];
      const issuedIds = new Set(issuedBills.map(bill => String(bill.student_id)));
      const data = report.data.map(row => ({ ...row, issued: issuedIds.has(String(row.studentId)) }));
      const issuedCount = data.filter(row => row.issued).length;
      return res.json({ ...report, data, ratesLocked, issuedCount, finalized: data.length > 0 && issuedCount === data.length });
    }
    const workbook = await loadWorkbookMonthlyMessReport(hostelIds[0], month, year, { college, group: true });
    const reports = workbook ? [{ hostelId: hostelIds[0], report: workbook }] : await Promise.all(
      hostelIds.map(async hid => ({ hostelId: hid, report: await loadMonthlyMessReport(hid, month, year, college) }))
    );
    const allRows = reports.flatMap(({ hostelId: hid, report }) =>
      (report.data || []).map(row => ({ ...row, hostelId: row.hostelId ?? hid }))
    );
    const summaries = reports.map(entry => entry.report.summary || {});
    const dailyRates = [...new Set(summaries.map(summary => summary.dailyRate).filter(rate => rate != null))];
    const billingPolicy = ctx.inventory_id && await inventoryPolicy(ctx.inventory_id, `${year}-${String(month).padStart(2, '0')}-01`);
    const totals = ['totalMessAmount', 'totalAdditionalAmount', 'totalBedCharges', 'totalHinduIndianExpress', 'totalWaterCharges',
      ...(billingPolicy?.mode === 'shared' ? [] : ['foodExpenses', 'totalFoodIngredientCost', 'subTotal', 'totalExpenses', 'cashToken', 'creditToken', 'studentAdditionalCreditToken', 'studentGuestIncome'])];
    const ratesLocked = reports.some(entry => entry.report.calculation?.finalized || entry.report.calculation?.legacyFinalized);
    const issuedBills = ratesLocked
      ? await MessBill.findAll({ where: { hostel_id: { [Op.in]: hostelIds }, month, year }, attributes: ['hostel_id', 'student_id'], raw: true })
      : [];
    const issuedSet = new Set(issuedBills.map(bill => `${bill.hostel_id}:${bill.student_id}`));
    const data = allRows.map(row => ({ ...row, issued: issuedSet.has(`${row.hostelId}:${row.studentId}`) }));
    const issuedCount = data.filter(row => row.issued).length;
    const summary = {
      ...summaries[0],
      ...Object.fromEntries(totals.filter(key => summaries.some(summary => summary[key] != null))
        .map(key => [key, summaries.reduce((total, summary) => total + Number(summary[key] || 0), 0)])),
      totalStudents: data.length,
      messDays: data.reduce((sum, row) => sum + Number(row.messDays || 0), 0),
      totalManDays: data.reduce((sum, row) => sum + Number(row.messDays || 0), 0),
      totalMessCharges: data.reduce((sum, row) => sum + Number(row.messAmount || 0), 0),
      totalAdditionalCharges: data.reduce((sum, row) => sum + Number(row.additionalAmount || 0) + Number(row.bedCharges || 0) + Number(row.hinduIndianExpress || 0), 0),
      grandTotal: data.reduce((sum, row) => sum + Number(row.finalAmount || 0), 0),
      dailyRate: dailyRates.length === 1 ? dailyRates[0] : null,
    };
    res.json({
      success: true,
      ...reports[0]?.report,
      data,
      summary,
      ratesLocked,
      issuedCount,
      finalized: data.length > 0 && issuedCount === data.length,
    });
  } catch (error) { res.status(error.status || 500).json({ message: error.message }); }
};
export const createConcern = async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) throw new Error('Concern name is required.');
    const concern = await Concern.create({ name, description });
    res.status(201).json({ success: true, data: concern });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get all active concerns
export const getConcerns = async (req, res) => {
  try {
    const concerns = await Concern.findAll({ where: { is_active: true }, order: [['name', 'ASC']] });
    res.json({ success: true, data: concerns });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update a concern
export const updateConcern = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, is_active } = req.body;
    const concern = await Concern.findByPk(id);
    if (!concern) return res.status(404).json({ success: false, message: 'Concern not found.' });
    await concern.update({ name, description, is_active });
    res.json({ success: true, data: concern });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
export const deleteConcern = async (req, res) => {
  try {
    const { id } = req.params;
    const concern = await Concern.findByPk(id);
    if (!concern) return res.status(404).json({ success: false, message: 'Concern not found.' });
    await concern.destroy();
    res.json({ success: true, message: 'Concern deleted successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getDailyConsumptionDetails = async (req, res) => {
  try {
    const { month, year } = req.query;
    const ctx = await messInventoryContext(req);

    if (!month || !year) {
      return res.status(400).json({ success: false, message: 'Month and year are required.' });
    }

    const startDate = moment({ year, month: month - 1 }).startOf('month').format('YYYY-MM-DD');
    const endDate = moment({ year, month: month - 1 }).endOf('month').format('YYYY-MM-DD');

    // This query groups total cost by both date and category name
    const result = await DailyConsumption.findAll({
      where: {
        ...(await consumptionWhereForContext(ctx, startDate)),
        consumption_date: { [Op.between]: [startDate, endDate] },
      },
      attributes: [
        'consumption_date',
        [sequelize.col('tbl_item->tbl_itemcategory.name'), 'category_name'],
        [sequelize.fn('SUM', sequelize.col('DailyConsumption.total_cost')), 'daily_total_cost'],
      ],
      include: [
        {
          model: Item,
          as: 'tbl_Item',
          attributes: [],
          required: true,
          include: [
            {
              model: ItemCategory,
              as: 'tbl_ItemCategory',
              attributes: [],
              required: true,
            }
          ]
        },
      ],
      group: ['consumption_date', sequelize.col('tbl_item->tbl_itemcategory.name')],
      order: [['consumption_date', 'ASC']],
      raw: true,
    });

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching daily consumption details:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
// Add these to messController.js

// 1. Delete a single fee record
export const deleteStudentFee = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req, transaction);

    // 1. Find the fee first to check its type and student_id
    const fee = await StudentFee.findOne({ 
      where: { id, hostel_id: { [Op.in]: ctx.hostel_ids } },
      transaction 
    });

    if (!fee) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Fee record not found.' });
    }

    // 2. If it's a bed charge, increment the remaining dues
    if (fee.fee_type === 'bed_charge') {
      await Enrollment.increment('remaining_dues', {
        by: 1,
        where: { 
          student_id: fee.student_id, 
          hostel_id: fee.hostel_id,
          status: 'active' 
        },
        transaction
      });
      console.log(`[BedFee] Incremented dues for student ${fee.student_id} due to deletion.`);
    }

    // 3. Delete the fee record
    await fee.destroy({ transaction });

    await transaction.commit();
    res.json({ success: true, message: 'Fee record deleted and dues updated successfully.' });
  } catch (error) {
    await transaction.rollback();
    console.error('Delete fee error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
export const bulkDeleteStudentFees = async (req, res) => {
  let transaction;
  try {
    const ids = req.body?.ids;
    const validId = id => (typeof id === 'number' || typeof id === 'string')
      && /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id));
    if (!Array.isArray(ids) || !ids.length || !ids.every(validId)) {
      return res.status(400).json({ success: false, message: 'Invalid IDs provided.' });
    }
    const ctx = await messInventoryContext(req);

    transaction = await sequelize.transaction();

    // 1. Fetch all fees being deleted to identify bed charges
    const feesToDelete = await StudentFee.findAll({
      where: { id: { [Op.in]: ids }, hostel_id: { [Op.in]: ctx.hostel_ids } },
      transaction
    });

    const bedChargeFees = feesToDelete.filter(f => f.fee_type === 'bed_charge');

    // 2. If there are bed charges, increment dues for those students
    if (bedChargeFees.length > 0) {
      const studentIds = bedChargeFees.map(f => f.student_id);
      
      // Increment by 1 for all matching enrollments
      await Enrollment.increment('remaining_dues', {
        by: 1,
        where: { 
          student_id: { [Op.in]: studentIds }, 
          hostel_id: { [Op.in]: ctx.hostel_ids },
          status: 'active' 
        },
        transaction
      });
    }

    // 3. Perform bulk destruction
    const result = await StudentFee.destroy({
      where: {
        id: { [Op.in]: ids },
        hostel_id: { [Op.in]: ctx.hostel_ids }
      },
      transaction
    });

    await transaction.commit();
    res.json({ 
      success: true, 
      message: `Successfully reverted ${result} records and restored any applicable dues.` 
    });
  } catch (error) {
    if (transaction && !transaction.finished) await transaction.rollback();
    console.error('Bulk delete error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
export const exportStockToExcel = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);
    console.log(`[Export] User ${req.user.userId} from Inventory ${scope.inventory_id} is requesting stock export.`);

    // --- MODIFIED QUERY TO INCLUDE BACKTICKS AROUND ALIASES ---
    const query = `
      SELECT
        \`is\`.item_id,             -- Added backticks around alias 'is'
        \`is\`.current_stock,       -- Added backticks around alias 'is'
        \`is\`.minimum_stock,       -- Added backticks around alias 'is'
        \`i\`.name AS item_name,    -- Added backticks around alias 'i'
        \`uom\`.abbreviation AS unit_abbreviation, -- Added backticks around alias 'uom'
        \`i\`.unit_price AS item_base_unit_price,  -- Added backticks around alias 'i'
        (
          SELECT ib.unit_price
          FROM \`tbl_inventorybatch\` AS ib
          WHERE ib.item_id = \`is\`.item_id -- Reference outer alias with backticks
            AND ib.inventory_id = \`is\`.inventory_id -- Reference outer alias with backticks
            AND ib.status = 'active'
            AND ib.quantity_remaining > 0
          ORDER BY ib.purchase_date ASC, ib.id ASC
          LIMIT 1
        ) AS fifo_unit_price
      FROM \`tbl_itemstock\` AS \`is\` -- Added backticks around alias 'is'
      JOIN \`tbl_item\` AS \`i\` ON \`i\`.id = \`is\`.item_id -- Added backticks around alias 'i'
      LEFT JOIN \`tbl_uom\` AS \`uom\` ON \`uom\`.id = \`i\`.unit_id -- Added backticks around alias 'uom'
      WHERE \`is\`.inventory_id = :inventory_id -- Reference outer alias with backticks
      ORDER BY \`i\`.name ASC; -- Reference outer alias with backticks
    `;
    console.log("[Export] Executing SQL Query:", query);

    const stocks = await sequelize.query(query, {
      replacements: scope,
      type: sequelize.QueryTypes.SELECT
    });
    console.log(`[Export] Fetched ${stocks.length} stock items.`);
    // console.log("[Export] Raw stock data:", JSON.stringify(stocks, null, 2)); // Uncomment for full data dump if needed

    // Check if data is coming back correctly before processing
    if (!stocks || stocks.length === 0) {
      console.warn("[Export] No stock data found for export. Generating an empty report.");
      // The rest of the code will handle creating an Excel file even if no data.
    }

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Stock Report');

    // Header: College Name
    const reportInventory = await Inventory.findByPk(scope.inventory_id);
    worksheet.addRow([`NATIONAL ENGINEERING COLLEGE — ${reportInventory?.name || 'Inventory'}`]);
    worksheet.getCell('A1').font = { bold: true, size: 14 };
    worksheet.mergeCells('A1:F1');
    worksheet.getCell('A1').alignment = { horizontal: 'center' };

    // Header: Address
    worksheet.addRow(['K.R. NAGAR - 628 503']);
    worksheet.getCell('A2').font = { bold: true, size: 12 };
    worksheet.mergeCells('A2:F2');
    worksheet.getCell('A2').alignment = { horizontal: 'center' };

    // Header: Date
    worksheet.addRow([`Stock as on ${moment().format('DD.MM.YYYY')}`]);
    worksheet.getCell('A3').font = { bold: true, size: 12 };
    worksheet.mergeCells('A3:F3');
    worksheet.getCell('A3').alignment = { horizontal: 'center' };

    // Add a blank row
    worksheet.addRow([]);

    // Manually add column headers (row 5)
    const headerRow = worksheet.addRow(['Sl.No.', 'Name of the Items', 'Qty', 'Balance stock', 'U.Rate', 'Amount']);
    headerRow.font = { bold: true };
    headerRow.alignment = { horizontal: 'center' };
    headerRow.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
    });

    // Set column widths (manually since we're not using `worksheet.columns`)
    worksheet.getColumn(1).width = 8;
    worksheet.getColumn(2).width = 30;
    worksheet.getColumn(3).width = 10;
    worksheet.getColumn(4).width = 15;
    worksheet.getColumn(5).width = 15;
    worksheet.getColumn(6).width = 15;

    let totalAmount = 0;

    stocks.forEach((stock, index) => {
      // Log each stock item before processing its values
      console.log(`[Export] Processing stock item ${index + 1}:`, stock);

      const itemName = stock.item_name || 'Unknown Item';
      const unitAbbreviation = stock.unit_abbreviation || '';
      const balanceStock = parseFloat(stock.current_stock || 0); // Ensure fallback for null/undefined
      const unitRate = parseFloat(stock.fifo_unit_price || stock.item_base_unit_price || 0); // Ensure fallback
      const amount = balanceStock * unitRate;
      totalAmount += amount;

      const row = worksheet.addRow([
        index + 1,
        itemName,
        unitAbbreviation,
        balanceStock.toFixed(3),
        unitRate.toFixed(2), // Display the FIFO unit price or fallback
        amount.toFixed(2)
      ]);

      // Format cells
      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' }
        };
      });

      // Align cells
      row.getCell(3).alignment = { horizontal: 'center' }; // Qty
      row.getCell(4).alignment = { horizontal: 'right' };  // Balance stock
      row.getCell(5).alignment = { horizontal: 'right' };  // U.Rate
      row.getCell(6).alignment = { horizontal: 'right' };  // Amount
    });
    console.log(`[Export] Total calculated amount: ${totalAmount.toFixed(2)}`);

    // Total row
    const totalRow = worksheet.addRow(['', '', '', '', 'Total amount', totalAmount.toFixed(2)]);
    totalRow.getCell(5).font = { bold: true };
    totalRow.getCell(6).font = { bold: true };
    totalRow.getCell(6).alignment = { horizontal: 'right' };

    totalRow.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
    });

    // Amount in words
    worksheet.addRow([]);
    const amountInWordsRow = worksheet.addRow([`Amount in words: ${convertNumberToWords(totalAmount.toFixed(2))} only`]);
    amountInWordsRow.getCell('A').font = { italic: true };
    worksheet.mergeCells(`A${amountInWordsRow.number}:F${amountInWordsRow.number}`);

    // Signature row
    worksheet.addRow([]);
    worksheet.addRow([]);
    const signatureRow = worksheet.addRow(['ASSOCIATE WARDEN', 'WARDEN', '', '', '', 'DIRECTOR']);
    signatureRow.eachCell((cell) => {
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center' };
    });

    // Download Excel
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="StockReport_${moment().format('YYYYMMDD_HHmmss')}.xlsx"`);

    await workbook.xlsx.write(res);
    res.end();

  } catch (error) {
    console.error('Error exporting stock to Excel:', error);
    console.error('Error details:', {
      message: error.message,
      stack: error.stack,
      originalError: error.original ? {
        message: error.original.message,
        code: error.original.code,
        sqlState: error.original.sqlState, // Added SQL state for more detail
        sql: error.original.sql // Added SQL query that caused the error
      } : 'No original error'
    });
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
// Helper function to convert numbers to words (Indian format)
function convertNumberToWords(num) {
  const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertChunk(n) {
    if (n === 0) return '';
    if (n < 10) return units[n];
    if (n < 20) return teens[n - 10];
    const digit = n % 10;
    return tens[Math.floor(n / 10)] + (digit ? ' ' + units[digit] : '');
  }

  function convert(num) {
    if (num === 0) return 'Zero';
    let words = '';
    const parts = String(num).split('.');
    let integerPart = parseInt(parts[0], 10);
    let fractionalPart = parts[1] ? parseInt(parts[1], 10) : 0;

    if (integerPart >= 10000000) {
      words += convertChunk(Math.floor(integerPart / 10000000)) + ' Crore ';
      integerPart %= 10000000;
    }
    if (integerPart >= 100000) {
      words += convertChunk(Math.floor(integerPart / 100000)) + ' Lakh ';
      integerPart %= 100000;
    }
    if (integerPart >= 1000) {
      words += convertChunk(Math.floor(integerPart / 1000)) + ' Thousand ';
      integerPart %= 1000;
    }
    if (integerPart >= 100) {
      words += convertChunk(Math.floor(integerPart / 100)) + ' Hundred ';
      integerPart %= 100;
    }
    if (integerPart > 0) {
      words += convertChunk(integerPart);
    }

    words = words.trim();

    if (fractionalPart > 0) {
      words += ' Paise ' + convertChunk(fractionalPart);
    }

    return words || 'Zero';
  }

  const [whole, paise] = num.toString().split('.');
  let result = convert(parseInt(whole, 10));
  if (paise && parseInt(paise, 10) > 0) {
    result += ' ,paise ' + convertChunk(parseInt(paise, 10));
  }

  return result;
}
// In messController.js
export const saveDailyRate = async (req, res) => {
  try {
    const { month, year } = req.body;
    const period = billingMonth(month, year);
    const result = await sequelize.transaction(async transaction => {
      const ctx = await messInventoryContext(req, transaction);
      const policy = ctx.inventory_id ? await inventoryPolicy(ctx.inventory_id, period.start, transaction) : null;
      const hostelIds = policy ? ctx.hostel_ids.filter(id => policy.hostel_ids.includes(id)) : ctx.hostel_ids;
      const saved = [];
      for (const hid of hostelIds) {
        if (await getHistoricalBilling(hid, month, year)) throw Object.assign(new Error('This historical rate is protected.'), { status: 409 });
        await Hostel.findByPk(hid, {transaction, lock: transaction.LOCK.UPDATE});
        if (await MessBill.count({where: {hostel_id: hid, month, year}, transaction})) throw Object.assign(new Error('Bills already exist. This rate cannot be changed.'), {status:409});
        const c = await getMessCalculation(hid, month, year, transaction);
        assertBillingDetails(c, 'This historical monthly rate is report-only. Reconcile student charges before saving a billing rate.');
        if (!c.totalManDays) continue;
        const values = { gross_expenses: c.subTotal - c.waterTotal, total_deductions: c.totalDeductions,
          total_man_days: c.totalManDays, daily_rate: c.dailyRate, saved_by: req.user.userId };
        const [row, created] = await DailyRateLog.findOrCreate({where: {hostel_id: hid, month, year}, defaults: values, transaction});
        if (!created) await row.update(values, {transaction});
        saved.push(row);
      }
      if (!saved.length) throw Object.assign(new Error('There are no billable mess days.'), {status:400});
      return saved.length === 1 ? saved[0] : saved;
    });
    res.json({success:true, data: result, message:'Food daily rate saved using approved reduction days.'});
  } catch (error) { res.status(error.status || 500).json({ message:error.message }); }
};
// controllers/messController.js

export const getLatestDailyRate = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);

    // Find the most recent entry from the DailyRateLog table
    const latestRate = await DailyRateLog.findOne({
      where: { hostel_id: { [Op.in]: ctx.hostel_ids } },
      order: [
        ['year', 'DESC'],
        ['month', 'DESC']
      ]
    });

    // If no record exists yet (new system), return success:true but data:null
    res.json({ 
      success: true, 
      data: latestRate || null 
    });
  } catch (error) {
    console.error('Error fetching latest daily rate:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// In messController.js
export const exportUnitRateCalculation = async (req, res) => {
  try {
    const { month, year } = req.query; // Expecting month (1-12) and year
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    if (!month || !year) {
      return res.status(400).json({ success: false, message: 'Month and year are required query parameters.' });
    }

    // Moment.js months are 0-indexed, so subtract 1 for correct date creation
    const startOfMonthMoment = moment({ year, month: month - 1 }).startOf('month');
    const endOfMonthMoment = moment({ year, month: month - 1 }).endOf('month');
    const previousMonthEndMoment = startOfMonthMoment.clone().subtract(1, 'second'); // End of the day before the report month starts

    const startOfMonth = startOfMonthMoment.format('YYYY-MM-DD HH:mm:ss');
    const endOfMonth = endOfMonthMoment.format('YYYY-MM-DD HH:mm:ss');
    const previousMonthEnd = previousMonthEndMoment.format('YYYY-MM-DD HH:mm:ss');

    console.log(`[UnitRateExport] Generating report for Inventory ${scope.inventory_id}, Month: ${month}/${year}`);
    console.log(`[UnitRateExport] Report Month: ${startOfMonthMoment.format('MMMM YYYY')}`);
    console.log(`[UnitRateExport] Date Range for Purchases/Consumption: ${startOfMonth} to ${endOfMonth}`);
    console.log(`[UnitRateExport] Cut-off for Opening Stock: up to ${previousMonthEnd}`);

    // --- Step 1: Main Query to get aggregated data (Opening, Purchase, Last Unit Price) ---
    const mainReportQuery = `
      WITH AllItems AS (
          SELECT id, name, unit_id, unit_price FROM \`tbl_item\`
      ),
      ItemUOMs AS (
          SELECT id, abbreviation FROM \`tbl_uom\`
      ),
      -- Calculate effective opening stock quantity and its weighted average value
      OpeningBalances AS (
          SELECT
              ib.item_id,
              SUM(ib.quantity_remaining) AS opening_quantity,
              -- Calculate weighted average unit price for opening balance
              CASE 
                WHEN SUM(ib.quantity_remaining) > 0 THEN SUM(ib.quantity_remaining * ib.unit_price) / SUM(ib.quantity_remaining)
                ELSE 0 
              END AS opening_unit_rate
          FROM \`tbl_inventorybatch\` AS ib
          WHERE ib.inventory_id = :inventory_id
            AND ib.purchase_date <= :previousMonthEnd
            AND ib.status = 'active'
            AND ib.quantity_remaining > 0
          GROUP BY ib.item_id
      ),
      PurchaseBatches AS (
          SELECT ib.*
          FROM \`tbl_inventorybatch\` AS ib
          WHERE ib.inventory_id = :inventory_id AND ib.quantity_purchased > 0
            AND NOT EXISTS (
              SELECT 1 FROM \`tbl_inventorytransaction\` AS movement
              WHERE movement.inventory_id = ib.inventory_id
                AND movement.item_id = ib.item_id
                AND movement.transaction_type = 'opening_balance'
                AND movement.transaction_date = ib.purchase_date
                AND movement.quantity = ib.quantity_purchased
                AND movement.unit_price = ib.unit_price
            )
      ),
      -- Aggregate purchases for the current month
      MonthlyPurchases AS (
          SELECT
              ib.item_id,
              SUM(ib.quantity_purchased) AS purchase_qty,
              SUM(ib.quantity_purchased * ib.unit_price) AS purchase_amount
          FROM PurchaseBatches AS ib
          WHERE ib.inventory_id = :inventory_id
            AND ib.purchase_date BETWEEN :startOfMonth AND :endOfMonth
            AND ib.quantity_purchased > 0 -- Only consider actual purchases
          GROUP BY ib.item_id
      ),
      -- Get last purchase unit price (most recent overall)
      LastPurchaseUnitPrice AS (
          SELECT 
              ib.item_id,
              ib.unit_price AS last_unit_price
          FROM PurchaseBatches ib
          INNER JOIN (
              SELECT item_id, MAX(purchase_date) max_date
              FROM PurchaseBatches
              WHERE inventory_id = :inventory_id
              GROUP BY item_id
          ) latest ON ib.item_id = latest.item_id AND ib.purchase_date = latest.max_date
          WHERE ib.inventory_id = :inventory_id
      )
      -- Main SELECT to bring it all together for each item
      SELECT
          ai.id AS item_id,
          ai.name AS item_name,
          iu.abbreviation AS unit_abbreviation,
          
          -- Opening Balance
          COALESCE(ob.opening_quantity, 0) AS opening_qty,
          -- Fallback to item's base unit_price if no batches contribute to opening balance
          COALESCE(ob.opening_unit_rate, ai.unit_price, 0) AS old_unit_rate,
          
          -- Purchases during the month
          COALESCE(mp.purchase_qty, 0) AS purchase_qty,
          COALESCE(mp.purchase_amount, 0) AS purchase_amount,
          
          -- Last unit price
          COALESCE(lpu.last_unit_price, ai.unit_price, 0) AS last_unit_price
          
      FROM AllItems AS ai
      LEFT JOIN ItemUOMs AS iu ON ai.unit_id = iu.id
      LEFT JOIN OpeningBalances AS ob ON ai.id = ob.item_id
      LEFT JOIN MonthlyPurchases AS mp ON ai.id = mp.item_id
      LEFT JOIN LastPurchaseUnitPrice AS lpu ON ai.id = lpu.item_id
      ORDER BY ai.name ASC;
    `;

    const historicalRows = await loadHistoricalUnitRateRows(scope.inventory_id, month, year);
    const reportData = historicalRows ?? await sequelize.query(mainReportQuery, {
      replacements: { ...scope, startOfMonth, endOfMonth, previousMonthEnd },
      type: sequelize.QueryTypes.SELECT,
    });
    console.log(`[UnitRateExport] Fetched ${reportData.length} aggregated item data rows.`);

    const inventory = await Inventory.findByPk(scope.inventory_id);
    const monthName = startOfMonthMoment.format('MMMM YYYY').toUpperCase();
    const workbook = buildUnitRateWorkbook(reportData, {
      inventoryName: inventory?.name || 'Inventory',
      monthName,
      monthAbbreviation: startOfMonthMoment.format('MMM'),
      openingBasis: historicalRows ? 'Opening balances and purchases from the imported monthly UNITRATE sheet.'
        : 'Opening estimate based on the remaining quantities in batches dated before the selected month.'
    });

    // Finalize and send
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="UnitRateCalculation_${monthName}.xlsx"`);

    await workbook.xlsx.write(res);
    res.end();

  } catch (error) {
    console.error('[UnitRateExport] Error exporting unit rate calculation:', error);
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
};
export const createCreditToken = async (req, res) => {
  console.log('--- [START] Create Credit Token ---');
  const { concern_id, amount, date } = req.body;
  const recorded_by = req.user.userId || req.user.id;

  try {
    const ctx = await messInventoryContext(req);
    console.log('[LOG] Received payload for CREATE:', req.body);
    if (!concern_id || !amount || !date) {
      throw new Error('Concern, amount, and date are required.');
    }
    if (parseFloat(amount) <= 0) {
      throw new Error('Amount must be a positive number.');
    }

    const newEntry = await CreditToken.create({
      inventory_id: ctx.inventory_id || null,
      hostel_id: ctx.hostel_ids.length > 1 ? null : ctx.primary_hostel_id,
      concern_id,
      amount: parseFloat(amount),
      date,
      recorded_by,
    });

    console.log('[LOG] Successfully created new CreditToken entry:', newEntry.toJSON());
    console.log('--- [END] Create Credit Token ---');

    res.status(201).json({
      success: true,
      message: `Credit Token entry created successfully.`,
      data: newEntry,
    });
  } catch (error) {
    console.error('--- [ERROR] Creating Credit Token:', error);
    res.status(500).json({ success: false, message: `Server error: ${error.message}` });
  }
};

// READ all Credit Token entries
export const getCreditTokens = async (req, res) => {
  console.log('--- [START] Get Credit Tokens ---');
  try {
    const ctx = await messInventoryContext(req);
    const entries = await CreditToken.findAll({
      where: inventoryOwnedWhere(ctx),
      include: [
        { model: Concern, as: 'Concern' },
        { model: User, as: 'RecordedBy', attributes: ['userId', 'userName'] }
      ],
      order: [['date', 'DESC']],
      limit: 200, // Increased limit to show more recent history
    });
    console.log(`[LOG] Found ${entries.length} CreditToken entries.`);
    console.log('--- [END] Get Credit Tokens ---');
    res.json({ success: true, data: entries });
  } catch (error) {
    console.error('--- [ERROR] Fetching Credit Tokens:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// UPDATE an existing Credit Token entry
export const updateCreditToken = async (req, res) => {
    console.log('--- [START] Update Credit Token ---');
    const { id } = req.params;
    const { concern_id, amount, date } = req.body;

    try {
        const ctx = await messInventoryContext(req);
        console.log(`[LOG] Received payload for UPDATE (ID: ${id}):`, req.body);
        const entry = await CreditToken.findOne({ where: { id, ...inventoryOwnedWhere(ctx) } });

        if (!entry) {
            return res.status(404).json({ success: false, message: 'Entry not found.' });
        }

        await entry.update({
            concern_id,
            amount: parseFloat(amount),
            date,
        });
        
        console.log('[LOG] Successfully updated entry.');
        console.log('--- [END] Update Credit Token ---');
        res.json({ success: true, message: 'Credit Token entry updated successfully.', data: entry });

    } catch (error) {
        console.error('--- [ERROR] Updating Credit Token:', error);
        res.status(500).json({ success: false, message: `Server error: ${error.message}` });
    }
};

// DELETE a Credit Token entry
export const deleteCreditToken = async (req, res) => {
    console.log('--- [START] Delete Credit Token ---');
    const { id } = req.params;

    try {
        const ctx = await messInventoryContext(req);
        console.log(`[LOG] Request to DELETE entry with ID: ${id}`);
        const result = await CreditToken.destroy({ where: { id, ...inventoryOwnedWhere(ctx) } });

        if (result === 0) {
            return res.status(404).json({ success: false, message: 'Entry not found.' });
        }

        console.log('[LOG] Successfully deleted entry.');
        console.log('--- [END] Delete Credit Token ---');
        res.json({ success: true, message: 'Credit Token entry deleted successfully.' });

    } catch (error) {
        console.error('--- [ERROR] Deleting Credit Token:', error);
        res.status(500).json({ success: false, message: `Server error: ${error.message}` });
    }
};
export { generateDailyRateReport } from './dailyRateReportController.js';
export { recordStaffRecordedSpecialFoodConsumption } from './specialMealController.js';

// NEW: Generate and store consolidated MessBill records for a month
// Ensure these imports are at the top of your messController.js
// import { sendMessBillToStudent } from '../utils/emailUtils.js';
// import moment from 'moment';

/**
 * Generate and store consolidated MessBill records for a month and notify students
 */
export const generateMessBills = async (req, res) => {
  const transaction = await sequelize.transaction({ isolationLevel: 'REPEATABLE READ' });
  try {
    const { month, year, college } = req.body; // Using body for POST request
    const { start: billingDate } = billingMonth(month, year);
    const ctx = await messInventoryContext(req, transaction);
    // Acquire the pool before the first transactional snapshot read. Every
    // group member's rate and student days then come from the same snapshot.
    const preliminaryPolicy = ctx.inventory_id
      ? await inventoryPolicy(ctx.inventory_id, billingDate)
      : await hostelPolicy(ctx.primary_hostel_id, billingDate);
    let policy = preliminaryPolicy;
    if (preliminaryPolicy.inventory_id) {
      await Inventory.findByPk(preliminaryPolicy.inventory_id, { transaction, lock: transaction.LOCK.UPDATE });
      policy = ctx.inventory_id
        ? await inventoryPolicy(ctx.inventory_id, billingDate, transaction)
        : await hostelPolicy(ctx.primary_hostel_id, billingDate, transaction);
      if (policy.inventory_id !== preliminaryPolicy.inventory_id || policy.mode !== preliminaryPolicy.mode) throw Object.assign(new Error('The billing policy changed. Refresh before finalizing bills.'), { status: 409 });
    }
    const hostelIds = ctx.hostel_ids.filter(id => policy.hostel_ids.includes(id));
    if (!hostelIds.length) throw Object.assign(new Error('No member hostel is available for the billing period.'), { status: 409 });
    for (const hid of hostelIds) {
      const historical = await getHistoricalBilling(hid, month, year);
      if (historical) {
        await transaction.rollback();
        return res.json({ success: true, historicalImport: true,
          message: 'August 2026 historical bills are already imported. No bills changed and no emails sent.',
          summary: { total: historical.rows.length, dailyRate: historical.daily.dailyRate.toFixed(2) } });
      }
    }

    const startDate = moment({ year: parseInt(year), month: parseInt(month) - 1 }).startOf('month').toDate();
    const endDate = moment({ year: parseInt(year), month: parseInt(month) - 1 }).endOf('month').toDate();
    const dueDate = moment(endDate).add(7, 'days').toDate();

    await freezeSharedBilling(hostelIds[0], month, year, transaction);
    const billsForEmail = [];
    let dailyRate = 0;
    let totalReportRows = 0;
    for (const hid of hostelIds) {
      await Hostel.findByPk(hid, {transaction, lock:transaction.LOCK.UPDATE});
      const existingSnapshot = await MessBillingSnapshot.findOne({where:{hostel_id: hid,month,year},transaction});
      if (!existingSnapshot && await MessBill.count({where:{hostel_id: hid,month,year},transaction})) throw Object.assign(new Error('Legacy bills already exist. Use a controlled adjustment instead of regenerating.'),{status:409});
      const allReport = await buildMonthlyMessReport(hid, month, year, null, transaction);
      if (!allReport.data.length) continue;
      totalReportRows += allReport.data.length;
      if (!existingSnapshot) await MessBillingSnapshot.create({hostel_id: hid,month,year,payload:{data:allReport.data,summary:allReport.summary,
        calculation:{...allReport.calculation,billing:{...allReport.calculation.billing,byStudent:[...allReport.calculation.billing.byStudent]}}}}, {transaction});
      const report = {...allReport,data:allReport.data.filter(row=>!college||college==='all'||row.college===college)};
      dailyRate = report.calculation.dailyRate;
      for (const row of report.data) {
        if (await MessBill.count({where:{hostel_id: hid,month,year,student_id:row.studentId},transaction})) continue;
        await MessBill.create({student_id:row.studentId,hostel_id: hid,month,year,amount:row.finalAmount,
          status:'pending',due_date:dueDate,billing_breakdown:{...row,workflow_version:2}}, {transaction});
        billsForEmail.push({userMail:row.email,name:row.name,roll:row.regNo,finalAmount:row.finalAmount,
          monthName:moment(startDate).format('MMMM'),year,
          breakdown:{messDays:row.messDays,messAmount:row.messAmount.toFixed(2),additionalAmount:row.additionalAmount.toFixed(2),
            bedCharges:row.bedCharges.toFixed(2),newspaperAmount:row.hinduIndianExpress.toFixed(2)}});
      }
    }
    if (!totalReportRows) throw Object.assign(new Error('No enrolled students found for this billing period.'),{status:400});
    if (!billsForEmail.length) throw Object.assign(new Error('Bills already exist for the selected students. Existing amounts were preserved.'),{status:409});
    await transaction.commit();

    // 5. BACKGROUND EMAIL DISPATCH WITH THROTTLING
    (async () => {
      console.log(`[Billing] Starting Background Dispatch for ${billsForEmail.length} students...`);
      let count = 0;
      for (let i = 0; i < billsForEmail.length; i++) {
        const data = billsForEmail[i];
        if (!data.userMail) continue;

        const result = await sendMessBillToStudent({
          studentEmail: data.userMail, studentName: data.name, rollNumber: data.roll,
          month: data.monthName, year: data.year, amount: data.finalAmount, breakdown: data.breakdown
        });

        if (result.success) count++;

        // WAIT 1 SECOND between every email to prevent Google throttling
        await new Promise(res => setTimeout(res, 1000));

        // COOL DOWN every 25 emails
        if ((i + 1) % 25 === 0) {
          console.log(`[Billing] Sent ${i + 1} emails. Cool-down 10s...`);
          await new Promise(res => setTimeout(res, 10000));
        }
      }
      console.log(`[Billing] Finished. Sent ${count}/${billsForEmail.length} successfully.`);
    })();

    return res.json({
      success: true,
      message: `Bills generated. Dispatching ${billsForEmail.length} emails in the background.`,
      summary: { total: billsForEmail.length, dailyRate: dailyRate.toFixed(2) }
    });

  } catch (error) {
    if (transaction) await transaction.rollback();
    console.error(error);
    res.status(error.status || 500).json({ success: false, message: 'Generation failed: ' + error.message });
  }
};
export const createBedFee = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { student_id, amount, month, year, description } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const issued_by = req.user.userId || req.user.id;

    // Validate input
    if (!student_id || !amount || !month || !year) {
      await transaction.rollback();
      return res.status(400).json({
        success: false, 
        message: 'Student ID, amount, month, and year are required'
      });
    }

    // Check if student requires a bed
    const enrollment = await Enrollment.findOne({
      where: { 
        student_id, 
        hostel_id: { [Op.in]: ctx.hostel_ids },
        status: 'active',
        requires_bed: true 
      },
      transaction
    });

    if (!enrollment) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Student is not enrolled or does not require a bed'
      });
    }
    const hostel_id = Number(enrollment.hostel_id);

    // Check if fee already exists for this month/year
    const existingFee = await StudentFee.findOne({
      where: { 
        student_id, 
        hostel_id,
        fee_type: 'bed_charge',
        month,
        year
      },
      transaction
    });

    if (existingFee) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Bed fee already exists for this student in the selected month/year'
      });
    }

    // Create the fee
    const fee = await StudentFee.create({
      student_id,
      hostel_id,
      fee_type: 'bed_charge',
      amount,
      description: description || `Bed fee for ${month}/${year}`,
      month,
      year,
      issued_by
    }, { transaction });

    await transaction.commit();

    res.status(201).json({
      success: true,
      data: fee,
      message: 'Bed fee created successfully'
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Error creating bed fee:', error);
    res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

// Get bed fees for a student
export const getStudentBedFees = async (req, res) => {
  try {
    const { student_id } = req.params;
    const ctx = await messInventoryContext(req);

    const bedFees = await StudentFee.findAll({
      where: {
        student_id,
        hostel_id: { [Op.in]: ctx.hostel_ids },
        fee_type: 'bed_charge'
      },
      include: [
        {
          model: User,
          as: 'Student',
          attributes: ['userId', 'userName', 'userMail']
        },
        {
          model: User,
          as: 'IssuedBy',
          attributes: ['userId', 'userName']
        }
      ],
      order: [['year', 'DESC'], ['month', 'DESC']]
    });

    res.json({
      success: true,
      data: bedFees
    });
  } catch (error) {
    console.error('Error fetching bed fees:', error);
    res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

// Bulk create bed fees for all eligible students
export const createBulkBedFees = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { amount, month, year, session_id } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const issued_by = req.user.userId || req.user.id;

    if (!amount || !month || !year || !session_id) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Amount, month, year, and session ID are required'
      });
    }

    // Find all active students with bed requirement
    const eligibleEnrollments = await Enrollment.findAll({
      where: {
        hostel_id: { [Op.in]: ctx.hostel_ids },
        session_id,
        status: 'active',
        requires_bed: true
      },
      attributes: ['student_id', 'hostel_id'],
      transaction
    });

    if (eligibleEnrollments.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'No eligible students found for bed fees'
      });
    }

    const studentIds = eligibleEnrollments.map(e => e.student_id);
    const enrollmentHostelMap = new Map(eligibleEnrollments.map(e => [Number(e.student_id), Number(e.hostel_id)]));

    // Check for existing bed fees for these students in the given month/year
    const existingFees = await StudentFee.findAll({
      where: {
        student_id: { [Op.in]: studentIds },
        hostel_id: { [Op.in]: ctx.hostel_ids },
        fee_type: 'bed_charge',
        month,
        year
      },
      attributes: ['student_id'],
      transaction
    });

    const existingFeeStudentIds = existingFees.map(fee => fee.student_id);
    const eligibleStudentIds = studentIds.filter(id => !existingFeeStudentIds.includes(id));

    if (eligibleStudentIds.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'All eligible students already have bed fees for this month/year'
      });
    }

    // Create bed fees for eligible students
    const feesToCreate = eligibleStudentIds.map(student_id => ({
      student_id,
      hostel_id: enrollmentHostelMap.get(Number(student_id)) || ctx.primary_hostel_id,
      fee_type: 'bed_charge',
      amount,
      description: `Bed fee for ${month}/${year}`,
      month,
      year,
      issued_by
    }));

    const createdFees = await StudentFee.bulkCreate(feesToCreate, { transaction });
    await transaction.commit();

    res.status(201).json({
      success: true,
      message: `Successfully created bed fees for ${createdFees.length} students`,
      data: {
        total_students: studentIds.length,
        fees_created: createdFees.length,
        already_had_fees: existingFeeStudentIds.length
      }
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Error creating bulk bed fees:', error);
    res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

// Get all bed fees with filtering options
export const getAllBedFees = async (req, res) => {
  try {
    const { month, year, session_id } = req.query;
    const ctx = await messInventoryContext(req);
    const hostelIds = ctx.hostel_ids.length ? ctx.hostel_ids : [0];

    // Build complex query
    let query = `
      SELECT 
        sf.id, sf.student_id, sf.amount, sf.month, sf.year, sf.description, sf.createdAt,
        u.userName as student_name, u.userMail as student_email, u.roll_number,
        e.college, e.requires_bed,
        s.name as session_name,
        ib.userName as issued_by_name
      FROM tbl_studentfee sf
      JOIN tbl_user u ON sf.student_id = u.id
      LEFT JOIN tbl_enrollment e ON sf.student_id = e.student_id AND e.status = 'active'
      LEFT JOIN tbl_session s ON e.session_id = s.id
      LEFT JOIN tbl_user ib ON sf.issued_by = ib.id
      WHERE sf.hostel_id IN (:hostel_ids) AND sf.fee_type = 'bed_charge'
    `;

    const replacements = { hostel_ids: hostelIds };

    if (month) {
      query += ` AND sf.month = :month`;
      replacements.month = month;
    }

    if (year) {
      query += ` AND sf.year = :year`;
      replacements.year = year;
    }

    if (session_id) {
      query += ` AND e.session_id = :session_id`;
      replacements.session_id = session_id;
    }

    query += ` ORDER BY sf.year DESC, sf.month DESC, u.userName ASC`;

    const bedFees = await sequelize.query(query, {
      replacements,
      type: sequelize.QueryTypes.SELECT
    });

    res.json({
      success: true,
      data: bedFees
    });
  } catch (error) {
    console.error('Error fetching all bed fees:', error);
    res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

// Delete a bed fee
export const deleteBedFee = async (req, res) => {
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req);

    const fee = await StudentFee.findOne({
      where: {
        id,
        hostel_id: { [Op.in]: ctx.hostel_ids },
        fee_type: 'bed_charge'
      }
    });

    if (!fee) {
      return res.status(404).json({
        success: false,
        message: 'Bed fee not found'
      });
    }

    await fee.destroy();

    res.json({
      success: true,
      message: 'Bed fee deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting bed fee:', error);
    res.status(500).json({
      success: false,
      message: 'Server error: ' + error.message
    });
  }
};

export const getPurchaseOrders = async (req, res) => {
  try {
    const { month, year, includeCleared = 'false' } = req.query;
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    const targetMoment = month && year
      ? moment({ year: Number(year), month: Number(month) - 1 })
      : moment();

    const monthVal = targetMoment.month() + 1;
    const yearVal = targetMoment.year();

    const plans = await RestockPlan.findAll({
      where: {
        ...scope,
        month: monthVal,
        year: yearVal,
        ...(includeCleared === 'true' ? {} : { is_cleared: false })
      },
      include: [
        {
          model: Item,
          include: [{ model: UOM, as: 'UOM', attributes: ['abbreviation'] }]
        }
      ],
      order: [[sequelize.col('Item.name'), 'ASC']]
    });

    const itemIds = plans.map(p => p.item_id);
    const stockRows = await ItemStock.findAll({
      where: { ...scope, item_id: { [Op.in]: itemIds } }
    });
    const stockMap = new Map(stockRows.map(row => [row.item_id, parseFloat(row.current_stock)]));

    const data = plans.map(plan => {
      const item = plan.Item;
      const currentStock = parseFloat(stockMap.get(plan.item_id) || 0);
      const maxQty = item.maximum_quantity != null ? parseFloat(item.maximum_quantity) : null;

      let quantityNeeded = parseFloat(plan.quantity_needed || 0);
      let recommended = quantityNeeded;
      if (maxQty !== null) {
        recommended = Math.max(0, maxQty - currentStock);
      }

      return {
        id: plan.id,
        item_id: plan.item_id,
        item_name: item.name,
        unit: item.UOM ? item.UOM.abbreviation : 'unit',
        month: plan.month,
        year: plan.year,
        quantity_needed: Number(quantityNeeded.toFixed(2)),
        maximum_quantity: maxQty,
        current_stock: Number(currentStock.toFixed(2)),
        recommended_purchase: Number(recommended.toFixed(2)),
        last_consumed_at: plan.last_consumed_at,
        is_cleared: plan.is_cleared,
        cleared_at: plan.cleared_at
      };
    });

    res.json({ success: true, data });
  } catch (error) {
    console.error('Purchase order fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

export const clearPurchaseOrders = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { ids } = req.body;
    const ctx = await messInventoryContext(req, transaction);
    const scope = await stockScopeFromContext(ctx, transaction);
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Array of IDs is required.' });
    }

    await RestockPlan.update(
      { is_cleared: true, cleared_at: new Date() },
      { where: { id: { [Op.in]: ids }, ...scope }, transaction }
    );

    await transaction.commit();
    res.json({ success: true, message: 'Purchase suggestions marked as cleared.' });
  } catch (error) {
    await transaction.rollback();
    console.error('Purchase order clear error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
// messController.js

export const createRecipe = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { name, description, items } = req.body;
    const ctx = await messInventoryContext(req, transaction);

    const recipe = await Recipe.create({
      hostel_id: ctx.primary_hostel_id,
      inventory_id: ctx.inventory_id || null,
      name,
      description
    }, { transaction });

    if (items && items.length > 0) {
      const recipeItems = items.map(item => ({
        recipe_id: recipe.id,
        item_id: item.item_id,
        quantity_per_serving: item.quantity_per_serving,
        unit_id: item.unit_id
      }));
      await RecipeItem.bulkCreate(recipeItems, { transaction });
    }

    await transaction.commit();
    res.status(201).json({ success: true, message: 'Recipe created successfully' });
  } catch (error) {
    await transaction.rollback();
    res.status(500).json({ success: false, message: error.message });
  }
};
export const getRecipes = async (req, res) => {
  try {
    const ctx = await messInventoryContext(req);
    const scope = await stockScopeFromContext(ctx);

    const recipes = await Recipe.findAll({
      where: inventoryOwnedWhere(ctx),
      include: [{
        model: RecipeItem,
        as: 'Ingredients',
        include: [
          { 
            model: Item, 
            as: 'ItemDetail', 
            attributes: ['id', 'name'],
            include: [{
              model: ItemStock,
              where: scope,
              required: false, // required: false prevents excluding items that have 0 stock records
              attributes: ['current_stock']
            }]
          },
          { 
            model: UOM, 
            as: 'UOMDetail', 
            attributes: ['abbreviation'] 
          }
        ]
      }]
    });

    res.json({ success: true, data: recipes });
  } catch (error) {
    console.error('Fetch recipes error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
export const updateRecipe = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const { name, description, items } = req.body;
    const ctx = await messInventoryContext(req, transaction);

    const recipe = await Recipe.findOne({ where: { id, ...inventoryOwnedWhere(ctx) }, transaction });
    if (!recipe) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Recipe not found' });
    }

    // Update main recipe details
    await recipe.update({ name, description }, { transaction });

    // Handle ingredients: Delete existing and recreate (simplest way to sync)
    if (items && Array.isArray(items)) {
      await RecipeItem.destroy({ where: { recipe_id: id }, transaction });
      
      const recipeItems = items.map(item => ({
        recipe_id: id,
        item_id: item.item_id,
        quantity_per_serving: item.quantity_per_serving,
        unit_id: item.unit_id
      }));
      await RecipeItem.bulkCreate(recipeItems, { transaction });
    }

    await transaction.commit();
    res.json({ success: true, message: 'Recipe updated successfully' });
  } catch (error) {
    await transaction.rollback();
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteRecipe = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const ctx = await messInventoryContext(req, transaction);

    const recipe = await Recipe.findOne({ where: { id, ...inventoryOwnedWhere(ctx) }, transaction });
    if (!recipe) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Recipe not found' });
    }

    // Delete associated ingredients first
    await RecipeItem.destroy({ where: { recipe_id: id }, transaction });
    await recipe.destroy({ transaction });

    await transaction.commit();
    res.json({ success: true, message: 'Recipe deleted successfully' });
  } catch (error) {
    await transaction.rollback();
    res.status(500).json({ success: false, message: error.message });
  }
};


