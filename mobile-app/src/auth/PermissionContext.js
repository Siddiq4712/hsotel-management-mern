import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, DeviceEventEmitter, StyleSheet, View } from 'react-native';
import TouchableOpacity from '../components/common/Touchable';
import { Text } from '../components/common/ReferenceDesign';
import api from '../api/api';
import { useAuth } from '../hooks/useAuth';
import useConfirmSignOut from '../hooks/useConfirmSignOut';
import colors from '../theme/colors';
import { typography } from '../theme/typography';
import { can as allowed } from '../../shared-permissions';

const PermissionContext = createContext(null);
export const ScreenPermissionContext = createContext(null);
export function PermissionProvider({ children }) {
  const { user } = useAuth();
  const [policy, setPolicy] = useState(null), [error, setError] = useState('');
  const generation = useRef(0);
  const policySignature = useRef('null');
  const refresh = useCallback(async () => {
    if (!user) return;
    const sequence = ++generation.current;
    if (policySignature.current === 'null') setError('');
    try {
      const response = await api.get('/permissions/mine');
      if (sequence === generation.current) {
        const nextPolicy = response.data.data ?? null;
        const nextSignature = JSON.stringify(nextPolicy);
        if (nextSignature !== policySignature.current) {
          policySignature.current = nextSignature;
          setPolicy(nextPolicy);
        }
        setError('');
      }
    } catch (e) {
      if (sequence === generation.current) {
        if (policySignature.current !== 'null') {
          policySignature.current = 'null';
          setPolicy(null);
        }
        setError(e.message);
      }
    }
  }, [user?.userId, user?.role]);
  useEffect(() => {
    policySignature.current = 'null';
    setPolicy(null);
    setError('');
    refresh();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const denied = DeviceEventEmitter.addListener('permissions-changed', refresh);
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 60000);
    return () => { ++generation.current; listener.remove(); denied.remove(); clearInterval(timer); };
  }, [refresh]);
  const can = useCallback((id, action = 'view') => user?.role === 'admin' || allowed(policy?.grants, policy?.role || user?.role, id, action), [policy, user?.role]);
  const value = useMemo(() => ({
    can,
    tutorEmail: Boolean(policy?.tutorEmail),
    ready: Boolean(policy) || user?.role === 'admin',
    error,
    refresh,
  }), [can, policy, user?.role, error, refresh]);
  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
}
export const usePermissions = () => useContext(PermissionContext) || { can: () => true, ready: true, refresh: () => {}, error: '' };
export function PermissionTouchable({ permissionAction, permissionScreen, disabled, ...props }) {
  const current = useContext(ScreenPermissionContext);
  const { can } = usePermissions();
  const blocked = permissionAction && (permissionScreen || current) && !can(permissionScreen || current, permissionAction);
  return <TouchableOpacity {...props} disabled={disabled || blocked} accessibilityState={{ ...props.accessibilityState, disabled: Boolean(disabled || blocked) }} />;
}
export function ScreenPermission({ screen, children }) {
  const { can, ready, error, refresh } = usePermissions();
  const confirmSignOut = useConfirmSignOut();
  if (!ready && !error) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Loading workspace...</Text>
      </View>
    );
  }
  if (!ready || error || !can(screen)) {
    return (
      <View style={styles.fallbackContainer}>
        <View style={styles.fallbackCard}>
          <Text style={styles.fallbackTitle}>{error ? 'Unable to verify access' : 'Screen unavailable'}</Text>
          <Text style={styles.fallbackMessage}>{error || 'Your role does not have access to this screen.'}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={refresh} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Refresh permissions</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" onPress={confirmSignOut} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
  return <ScreenPermissionContext.Provider value={screen}>{children}</ScreenPermissionContext.Provider>;
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: colors.mutedText,
    textAlign: 'center',
  },
  fallbackContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  fallbackCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    gap: 12,
  },
  fallbackTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  fallbackMessage: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.mutedText,
    textAlign: 'center',
    marginBottom: 4,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: colors.buttonBackground,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  primaryButtonText: {
    color: colors.buttonText,
    fontSize: typography.button,
    fontWeight: '600',
    textAlign: 'center',
  },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  secondaryButtonText: {
    color: colors.primary,
    fontSize: typography.button,
    fontWeight: '600',
    textAlign: 'center',
  },
});
export function withScreenPermission(Component, screen) {
  function GuardedScreen(props) {
    const { user } = useAuth();
    const id = typeof screen === 'function' ? screen(props, user?.role) : screen;
    return <ScreenPermission screen={id}><Component {...props} /></ScreenPermission>;
  }
  GuardedScreen.displayName = `Permission(${Component.displayName || Component.name || 'Screen'})`;
  return GuardedScreen;
}
export function mobileRouteScreens(role, name) {
  if(name==='BillDetail')return ['my-fees'];
  if(name==='OrderDetail')return ['my-food'];
  if(name==='MovementQueue')return [role==='warden'?'outpass-approvals':'gate-scan'];
  if(name==='ComplaintDetail')return [role==='guest'?'guest-complaints':'my-complaints'];
  const common = { Dashboard: ['dashboard'], ParentDashboard: ['parent-portal'], ParentAttendance: ['parent-portal'], ParentRequests: ['parent-portal'], ParentAlerts: ['notifications'],
    SecurityDashboard: ['gate-activity'], SecurityActivity: ['gate-activity'], Scan: ['gate-scan'], ChangePassword: null };
  if (Object.prototype.hasOwnProperty.call(common, name)) return common[name];
  if (role === 'guest') return ({ GuestAttendance: ['guest-attendance'], GuestComplaints: ['guest-complaints'] })[name] || null;
  if (role === 'warden') return ({ Attendance: ['attendance', 'gps-attendance', 'outpass-approvals'], Requests: ['exit-approvals', 'complaint-management', 'room-requests'],
    More: ['students', 'warden-rooms', 'room-allotment', 'room-requests', 'mess-fees', 'holidays', 'suspensions', 'complaint-management', 'attendance'],
    Students: ['students'], EnrollStudent: ['students'], Rooms: ['room-allotment'], CreateRoom: ['warden-rooms'], RoomRequests: ['room-requests'],
    ViewLayout: ['warden-rooms'], Bills: ['mess-fees'], Holidays: ['holidays'], Suspensions: ['suspensions'], Complaints: ['complaint-management'] })[name] || null;
  return ({ Attendance: ['gps-attendance', 'my-exit-requests', 'my-complaints'], MessCharges: ['my-fees', 'my-food', 'my-transactions'],
    Profile: ['my-profile'], FoodOrder: ['my-food'], MyFoodOrders: ['my-food'], Transactions: ['my-transactions'], Rooms: ['my-rooms'], Complaints: ['my-complaints'] })[name] || null;
}
