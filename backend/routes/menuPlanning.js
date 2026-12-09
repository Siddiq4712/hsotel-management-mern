import express from 'express';
import { auth, authorize } from '../middleware/auth.js';
import { requireMessWorkspaceInventory } from '../middleware/workspaceScope.js';
import { Hostel } from '../models/index.js';
import { messInventoryContext } from '../services/inventoryScope.js';
import { planningContext, planningMetadata, publishWeeklyPlan, resolvedMeals, savePlanningSettings, overrideDailyMeal, consumeDailyMeal } from '../services/weeklyMenuPlanning.js';

const router = express.Router();
router.use(auth, requireMessWorkspaceInventory, authorize(['mess', 'warden', 'admin']));
const endpoint = handler => async (req, res) => {
  try { res.json({ success: true, data: await handler(req) }); }
  catch (error) {
    if (!error.status) console.error('[menu-planning]', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to save or load menu planning. Please retry.',
      ...(error.code === 'HOSTEL_REQUIRED' ? { code: error.code, hostels: error.hostels } : {}),
    });
  }
};
router.get('/hostels', endpoint(async req => {
  if (req.staffWorkspace?.role === 'mess' || (!req.staffWorkspace && req.user.role === 'mess')) {
    const context = await messInventoryContext(req);
    if (context.inventory && context.primary_hostel_id) {
      return [{
        id: context.primary_hostel_id,
        name: context.inventory.name,
        inventory_id: context.inventory.id,
        hostel_ids: context.hostel_ids,
      }];
    }
  }
  return Hostel.findAll({
    ...(req.staffWorkspace?.hostel ? { where: { id: req.staffWorkspace.hostel.id } } : req.user.role === 'admin' ? {} : { where: { id: req.user.hostel_id || 0 } }),
    attributes: ['id', 'name'], order: [['name', 'ASC']]
  });
}));
router.get('/metadata', endpoint(planningMetadata));
router.put('/settings', endpoint(savePlanningSettings));
router.post('/plans', endpoint(publishWeeklyPlan));
router.get('/day/:date', endpoint(async req => resolvedMeals(await planningContext(req), req.params.date)));
router.put('/day/:date/:slot', endpoint(overrideDailyMeal));
router.post('/day/:date/:slot/consumption', endpoint(consumeDailyMeal));
export default router;
