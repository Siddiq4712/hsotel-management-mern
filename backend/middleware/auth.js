import { resolveAdminWorkspace, resolveStaffWorkspace } from '../services/staffWorkspace.js';
import { normalizeRole } from '../../shared/roles.js';
import { enforceScreenPermissions } from './screenPermissions.js';
import jwt from 'jsonwebtoken';
import { User, Role } from '../models/index.js'; // Ensure the .js extension
import { canAccessRole } from '../utils/workspacePermissions.js';
import { withActivityRequest } from '../services/activityContext.js';
import { withNotificationRequest } from '../services/notificationContext.js';
import { matchesCredentialBinding } from '../services/sessionTokens.js';
import { allowedMobileAccountPath, getActiveGuestStay, isBrowserRequest, isMobileOnlyRole } from '../services/mobileAccess.js';


export const auth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');

    console.log('Auth middleware - Token:', token ? 'Present' : 'Missing');

    if (!token) {
      return res.status(401).json({ message: 'No token, authorization denied' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (decoded.purpose || !Number.isSafeInteger(decoded.userId) || decoded.userId <= 0) {
      return res.status(401).json({ message: 'Token is not valid' });
    }

    const user = await User.findByPk(decoded.userId, {
      include: [{ model: Role, as: 'role', attributes: ['roleName'] }]
    });

    console.log('Auth middleware - User found:', user ? user.userName : 'Not found');

    if (!user) {
      return res.status(401).json({ message: 'Token is not valid' });
    }
    if (user.status === false) {
      return res.status(401).json({ code: 'ACCOUNT_INACTIVE', message: 'This account is inactive' });
    }
    if (user.must_change_password || !matchesCredentialBinding(user, decoded.credential)) {
      return res.status(401).json({ code: 'SESSION_EXPIRED', message: 'Session expired. Sign in again.' });
    }

    const roleFromToken = normalizeRole(decoded.role);
    const roleFromUser = normalizeRole(user.role?.roleName || user.roleName);

    // Trust DB role over token role; reject if token role is stale/tampered.
    if (roleFromToken && roleFromUser && roleFromToken !== roleFromUser) {
      return res.status(401).json({ message: 'Token role mismatch. Please login again.' });
    }

    const resolvedRole = roleFromUser || roleFromToken;
    req.mobileSession = decoded.mobile === true;
    if (isMobileOnlyRole(resolvedRole)) {
      if (!req.mobileSession || isBrowserRequest(req) || !allowedMobileAccountPath(resolvedRole, req.originalUrl)) {
        return res.status(403).json({ message: 'This action is unavailable for your mobile account.' });
      }
      if (resolvedRole === 'guest' && !await getActiveGuestStay(user.userId, user.hostel_id)) {
        return res.status(401).json({ code: 'GUEST_STAY_ENDED', message: 'Your guest stay is no longer active.' });
      }
    }

    const { password: _password, ...publicUser } = user.toJSON();
    req.user = {
      ...publicUser,
      role: resolvedRole,
      hostel_id: user.hostel_id ?? null
    };

    const staffId = req.get?.('X-Staff-Workspace-Id');
    if (staffId) {
      if (resolvedRole !== 'admin') return res.status(403).json({ message: 'Only administrators can open a staff workspace.' });
      const staff = await resolveStaffWorkspace(staffId);
      if (!staff || staff.role !== req.get('X-Workspace')) {
        return res.status(409).json({ code: 'STAFF_WORKSPACE_UNAVAILABLE', message: 'This staff workspace is unavailable. Refresh the workspace list.' });
      }
      const expectedScope = req.get('X-Staff-Workspace-Scope');
      if (expectedScope && expectedScope !== `${staff.hostel.id}:${staff.inventory?.id ?? ''}`) {
        return res.status(409).json({ code: 'STAFF_WORKSPACE_UNAVAILABLE', message: 'This assignment changed. Refresh the workspace before retrying.' });
      }
      req.staffWorkspace = staff;
    }

    const workspaceHostel = req.get?.('X-Admin-Workspace-Hostel');
    const workspaceInventory = req.get?.('X-Admin-Workspace-Inventory');
    if (workspaceHostel || workspaceInventory) {
      if (resolvedRole !== 'admin' || staffId) return res.status(403).json({ message: 'Only administrators can select an administrative workspace scope.' });
      req.adminWorkspaceSelection = true;
      req.staffWorkspace = await resolveAdminWorkspace(req.get('X-Workspace'), workspaceHostel, workspaceInventory);
      if (!req.staffWorkspace) return res.status(409).json({
        code: 'STAFF_WORKSPACE_UNAVAILABLE', message: 'This hostel or inventory assignment changed. Refresh the workspace before retrying.',
      });
    }

    return withNotificationRequest(req, () => withActivityRequest(req, res, () => enforceScreenPermissions(req, res, next)));
  } catch (error) {
    console.error('Auth middleware error:', error.message);
    res.status(401).json({ message: 'Token is not valid' });
  }
};

export const authorize = (roles) => {
  return (req, res, next) => {
    console.log('Authorize middleware - Required roles:', roles);
    console.log('Authorize middleware - User role:', req.user?.role);

    if (!req.user || !canAccessRole(req.user.role, roles)) {
      return res.status(403).json({
        message: 'Access denied',
        required: roles,
        current: req.user?.role || 'none'
      });
    }
    next();
  };
};
