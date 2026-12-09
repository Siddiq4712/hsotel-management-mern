import express from 'express';
import { auth, authorize } from '../middleware/auth.js';
import { requireMessWorkspaceInventory } from '../middleware/workspaceScope.js';
import { listInventories, saveInventory, deleteInventory } from '../controllers/inventoryController.js';
import { reportPolicy, inventoryReport } from '../controllers/inventoryReportController.js';

const router = express.Router();
router.use(auth, requireMessWorkspaceInventory);

function requireInventoryManagement(req, res, next) {
  if (req.staffWorkspace) return res.status(403).json({ message: 'Open Manage Inventories in the Admin workspace.' });
  return next();
}

router.get('/', authorize(['admin', 'mess', 'warden']), listInventories);
router.get('/:id/policy', authorize(['admin', 'mess', 'warden']), reportPolicy);
router.get('/:id/reports', authorize(['admin', 'mess']), inventoryReport);
router.post('/', authorize(['admin']), requireInventoryManagement, saveInventory);
router.put('/:id', authorize(['admin']), requireInventoryManagement, saveInventory);
router.delete('/:id', authorize(['admin']), requireInventoryManagement, deleteInventory);
export default router;
