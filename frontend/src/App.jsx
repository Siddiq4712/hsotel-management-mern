import LeaveRequests from './components/warden/LeaveRequests';
import MyLeaves from './components/student/MyLeaves';
import ApplyLeave from './components/student/ApplyLeave';
import ScreenPermissions from './components/admin/ScreenPermissions';
import { PermissionProvider, ScreenPermission, usePermissions } from './context/PermissionContext';
import { screenForView } from '../../shared/permissions.js';
import SecurityDashboard from './components/security/SecurityDashboard';
import React, { useState, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { adminAPI, inventoryAPI } from './services/api';
import { resolveWorkspace } from './utils/adminWorkspace';
import { StaffWorkspaceContext, StaffWorkspaceGuardContext } from './context/StaffWorkspaceContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StockProvider } from './context/StockContext';
import { App as AntdApp, Button, Skeleton } from 'antd';
import Alert from './components/common/WorkspaceAlert';
import Layout from './components/common/Layout';
import ButtonWave from './components/common/ButtonWave';
import WeeklyMenuWorkspace from './components/mess/WeeklyMenuWorkspace';
import EntryHostelDialog from './components/common/EntryHostelDialog';
import ManageInventories from './components/admin/ManageInventories';
import InventoryWorkspace from './components/mess/InventoryWorkspace';
import WorkspaceScope from './components/common/WorkspaceScope';
import WardenWorkspace from './components/warden/WardenWorkspace';
import ReportFormatDialog from './components/common/ReportFormatDialog';
import InventoryReports from './components/mess/InventoryReports';
import { ChatbotProvider } from './providers/ChatbotProvider';
import ChatWidget from './components/chatbot/ChatWidget';
import Login from './components/auth/Login';
import OAuthCallback from './components/auth/OAuthCallback';
import MobileAppDownload from './pages/MobileAppDownload';

// Admin Components
import AdminDashboard from './components/admin/AdminDashboard';
import AdminMessReports from './components/admin/AdminMessReports';
import CreateHostel from './components/admin/CreateHostel';
import CreateUser from './components/admin/CreateUser';
import ManageHostels from './components/admin/ManageHostels';
import ManageSessions from './components/admin/ManageSessions';
import ManageFacilityTypes from './components/admin/ManageFacilityTypes';
import ManageFacilities from './components/admin/ManageFacilities';
import ManageMaintenance from './components/admin/ManageMaintenance';
import ManageIncomeTypes from './components/admin/ManageIncomeTypes';
import ManageExpenseTypes from './components/admin/ManageExpenseTypes';
import DayReductionRequestsAdmin from './components/admin/DayReductionRequests';
import MonthlyAttendanceImport from './components/admin/MonthlyAttendanceImport';
import ActivityLogs from './components/admin/ActivityLogs';

// ✅ NEW IMPORT (Room Tabs)
import RoomManagementTabs from './components/admin/RoomManagementTabs';

// Warden Components
import WardenDashboard from './components/warden/WardenDashboard';
import EnrollStudent from './components/warden/EnrollStudent';
import ManageStudents from './components/warden/ManageStudents';
import BatchTransferVacate from './components/warden/BatchTransferVacate';
import RoomAllotment from './components/warden/RoomAllotment';
import AttendanceManagement from './components/warden/AttendanceManagement';
import ComplaintManagement from './components/warden/ComplaintManagement';
import SuspensionManagement from './components/warden/SuspensionManagement';
import HolidayManagement from './components/warden/HolidayManagement';
import MessBillManagement from './components/warden/MessBillManagement';
import ViewLayout from './components/warden/ViewLayout';
import RoomRequests from './components/warden/RoomRequests';
import ManageRebates from './components/warden/ManageRebates';
import DayReductionRequestsWarden from './components/warden/DayReductionRequests';

// Student Components
import ExitMessStrength from './components/mess/ExitMessStrength';
import ExitMovement from './components/workflow/ExitMovement';
import ExitNotices from './components/workflow/ExitNotices';
import ApprovalDashboard from './components/workflow/ApprovalPreview';
import StudentExitRequests from './components/student/StudentExitRequests';
import StudentDashboard from './components/student/StudentDashboard';
import SubmitComplaint from './components/student/SubmitComplaint';
import MyComplaints from './components/student/MyComplaints';
import MyMessCharges from './components/student/MyMessCharges';
import FacilityUsage from './components/student/FacilityUsage';
import TransactionHistory from './components/student/TransactionHistory';
import FoodOrderForm from './components/student/StudentFoodMenu';
import MyFoodOrders from './components/student/MyFoodOrders';
import StudentProfile from './components/student/StudentProfile';
import ViewRooms from './components/student/ViewRooms';
import StudentRebates from './components/student/StudentRebates';
import StudentMessHistory from './components/student/StudentMessHistory';
import ApplyDayReduction from './components/student/ApplyDayReduction';
import StudentFeeTabs from './components/student/StudentFeeTabs';

// Mess Components
import MessDashboard from './components/mess/MessDashboard';
import EnhancedMenuManagement from './components/mess/EnhancedMenuManagement';
import InventoryHub from './components/mess/InventoryHub';
import InventoryTransactions from './components/mess/InventoryTransactions';
import MenuScheduleManagement from './components/mess/MenuScheduleManagement';
import DailyOperations from './components/mess/DailyOperations';
import UOMManagement from './components/mess/UOMManagement';
import StoreManagement from './components/mess/StoreManagement';
import MessOrderDashboard from './components/mess/MessOrderDashboard';
import SpecialFoodItemsManagement from './components/mess/SpecialFoodItemsManagement';
import FoodOrdersManagement from './components/mess/FoodOrdersManagement';
// import ItemStoreMapping from './components/mess/ItemStoreMapping';
import ConsumptionReport from './components/mess/ConsumptionReport';
import MenuPlanner from './components/mess/MenuPlanner';
import CreateMenu from './components/mess/CreateMenu';
import MessExpenses from './components/mess/MessExpenses';
import RecordAdhocConsumption from './components/mess/RecordAdhocConsumption';
import CalculateDailyCharges from './components/mess/CalculateDailyCharges';
import HostelAdditionalIncome from './components/mess/HostelAdditionalIncome';
import MessFee from './components/mess/MessFeeManagement';
import PaperBillGenerator from './components/mess/PaperBillGenerator';
import SisterBillConcern from './components/mess/CreditTokenManager';
import IncomeEntryManager from './components/mess/IncomeEntryManager';
import DailyRateReport from './components/mess/DailyRateReport';
import BedFeeManagement from './components/mess/BedFeeManagement';
import Purchases from './components/mess/PurchaseOrder';
import RecipeManagement from './components/mess/RecipeManagement';
import RecordStudentSpecialMeal from './components/mess/RecordStudentSpecialMeal';
import ConsumptionEntry from './components/mess/ConsumptionEntry';
import MyHostelFee from './components/student/MyHostelFee';

// Outpass & Parent Modules
import OutpassLogs from './components/admin/OutpassLogs';
import LiveWorkflowSettings from './components/workflow/LiveWorkflowSettings';
import OutpassApproval from './components/warden/OutpassApproval';
import ParentDashboard from './components/parent/ParentDashboard';
import TutorDashboard from './components/tutor/TutorDashboard';
import ManagementReports from './components/common/ManagementReports';
import ManagementRoomOccupancy from './components/common/ManagementRoomOccupancy';
import OversightWorkspace from './components/oversight/OversightWorkspace';
import HostelInformation from './components/common/HostelInformation';
import { HOSTEL_INFORMATION } from '../../shared/permissions.js';
import StudentOutpass from './components/student/StudentOutpass';

// Lazy load CreateRoom
const LazyCreateRoom = React.lazy(() => import('./components/warden/CreateRoom'));
const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return children;
};

const DashboardRouter = () => {
  const { user } = useAuth();
  const { can, policy } = usePermissions();
  const location = useLocation();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';
  const userId = user?.userId ?? user?.id;
  const [hostels, setHostels] = useState([]);
  const [messInventories, setMessInventories] = useState([]);
  const [selection, setSelection] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('adminMessInventory'));
      if (isAdmin && userId != null && saved?.userId === userId) return { mess: saved.inventoryId };
    } catch {
      // Start with an empty selection if the stored value is invalid.
    }
    return {};
  });
  const [scopeLoading, setScopeLoading] = useState(isAdmin);
  const [scopeError, setScopeError] = useState(false);
  const [scopeRevision, setScopeRevision] = useState(0);
  const retryScope = () => {
    setScopeLoading(true);
    setScopeRevision(value => value + 1);
  };
  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setScopeLoading(true);
    setScopeError(false);
    Promise.all([adminAPI.getHostels(), inventoryAPI.list({ workspaceCatalogue: true })])
      .then(([hostelResponse, inventoryResponse]) => {
        if (!active) return;
        const activeHostels = [...(hostelResponse.data.data || [])].sort((a, b) => a.id - b.id);
        const activeIds = new Set(activeHostels.map(hostel => Number(hostel.id)));
        setHostels(activeHostels);
        setMessInventories((inventoryResponse.data.data || [])
          .map(inventory => ({
            ...inventory,
            hostels: (inventory.hostels || []).filter(hostel => activeIds.has(Number(hostel.id))),
          }))
          .filter(inventory => inventory.hostels.length));
      })
      .catch(() => { if (active) setScopeError(true); })
      .finally(() => { if (active) setScopeLoading(false); });
    return () => { active = false; };
  }, [isAdmin, userId, scopeRevision]);
  useEffect(() => {
    window.addEventListener('staff-workspaces-changed', retryScope);
    return () => window.removeEventListener('staff-workspaces-changed', retryScope);
  }, []);

  const requested = new URLSearchParams(location.search).get('workspace');
  const workspace = resolveWorkspace(user?.role, requested);
  const needsScope = isAdmin && ['warden', 'mess'].includes(workspace);
  const scopeChoices = workspace === 'warden' ? hostels : messInventories;
  const selectedWardenHostel = hostels.find(hostel => hostel.id === selection.warden) || null;
  const selectedInventory = messInventories.find(inventory => Number(inventory.id) === Number(selection.mess)) || null;
  useEffect(() => {
    if (!isAdmin || scopeLoading || scopeError || selection.mess == null || selectedInventory) return;
    sessionStorage.removeItem('adminMessInventory');
    setSelection(previous => ({ ...previous, mess: undefined }));
  }, [isAdmin, scopeLoading, scopeError, selection.mess, selectedInventory]);
  const staff = useMemo(() => {
    if (!needsScope || scopeLoading || scopeError) return null;
    if (workspace === 'warden') {
      return selectedWardenHostel
        ? { id: selectedWardenHostel.id, headerScope: true, role: 'warden', hostel: selectedWardenHostel, inventory: null }
        : null;
    }
    if (workspace === 'mess') {
      if (!selectedInventory) return null;
      return {
        id: selectedInventory.id, headerScope: true, role: 'mess',
        inventory: selectedInventory, hostels: selectedInventory.hostels,
      };
    }
    return null;
  }, [needsScope, scopeLoading, scopeError, workspace, selectedWardenHostel, selectedInventory]);
  useLayoutEffect(() => {
    if (isAdmin) sessionStorage.setItem('adminWorkspace', workspace);
    else sessionStorage.removeItem('adminWorkspace');
    sessionStorage.removeItem('activeAdminStaffId');
    sessionStorage.removeItem('activeAdminStaffScope');
    if (staff) {
      sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({
        hostel: staff.hostel && { id: staff.hostel.id, name: staff.hostel.name },
        hostels: staff.hostels,
        inventory: staff.inventory && { id: staff.inventory.id, name: staff.inventory.name },
      }));
    } else {
      sessionStorage.removeItem('adminWorkspaceScope');
    }
  }, [isAdmin, workspace, staff]);

  const workspaceGuard = useRef(null);
  const guardedChange = apply => {
    if (workspaceGuard.current) workspaceGuard.current(apply);
    else apply();
  };
  const changeWorkspace = next => guardedChange(() => {
    const nextWorkspace = typeof next === 'string' ? next : next.workspace;
    const nextScopeId = typeof next === 'string' ? undefined : nextWorkspace === 'mess' ? next.inventoryId : next.hostelId;
    if (workspace === 'admin' && nextWorkspace !== 'admin') retryScope();
    if (nextScopeId !== undefined && ['warden', 'mess'].includes(nextWorkspace)) {
      setSelection(previous => ({ ...previous, [nextWorkspace]: nextScopeId }));
      if (nextWorkspace === 'mess') {
        sessionStorage.setItem('adminMessInventory', JSON.stringify({ userId, inventoryId: nextScopeId }));
      }
    }
    if (workspace === 'mess' && nextWorkspace === 'mess') {
      if (Number(nextScopeId) !== Number(selectedInventory?.id)) {
        const params = new URLSearchParams(location.search);
        params.delete('hostel_id');
        navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
      }
      return;
    }
    setCurrentView('dashboard');
    navigate(`/dashboard?workspace=${nextWorkspace}`);
  });
  const [currentView, setCurrentView] = useState(() => {
    const path = location.pathname.replace(/^\/+/, '').replace(/^(outpass-approval|legacy-gate-pass-requests)\/\d+\/?$/, '$1');
    return path || 'dashboard';
  });

  useEffect(() => {
    const path = location.pathname.replace(/^\/+/, '').replace(/^(outpass-approval|legacy-gate-pass-requests)\/\d+\/?$/, '$1');
    setCurrentView(path || 'dashboard');
  }, [location.pathname]);

  const openMessPage = view => navigate(`/${view}${isAdmin ? '?workspace=mess' : ''}`);
  const informationView = Object.hasOwn(HOSTEL_INFORMATION, currentView);
  const useExitApprovals = workspace === 'warden' && currentView === 'outpass-approval' && can('exit-approvals') &&
    /^\/outpass-approval\/?$/.test(location.pathname) && !new URLSearchParams(location.search).has('review');

  const renderComponent = () => {
    if (informationView) return <HostelInformation key={currentView} screen={currentView} />;
    if (currentView === 'reports') return <ManagementReports />;
    if (currentView === 'room-occupancy') return <ManagementRoomOccupancy role={workspace} />;
    if (currentView === 'exit-notices') return <ExitNotices composer={['admin','warden','associate_warden'].includes(workspace)}/>;
    if (currentView === 'exit-strength' && workspace === 'mess') return <ExitMessStrength/>;
    if (currentView === 'exit-movement' && ['warden','security'].includes(workspace)) return <ExitMovement/>;
    if (currentView === 'exit-approvals' && ['associate_warden','warden','parent','tutor','admin','principal'].includes(workspace)) return <ApprovalDashboard live />;
    if (currentView === 'manage-inventories' && user?.role === 'admin') return <ManageInventories />;
    switch (workspace) {
      case 'principal':
      case 'associate_warden':
        if (currentView === 'workflow-settings') return <LiveWorkflowSettings />;
        return <OversightWorkspace role={workspace} />;

      // ================= ADMIN =================
      case 'admin':
        switch (currentView) {
          case 'dashboard':
            return <AdminDashboard />;
          case 'hostels':
            return <ManageHostels />;
          case 'students':
            return <ManageStudents />;
          case 'create-hostel':
            return <CreateHostel initialTab="create" />;

          // ✅ UPDATED ROOM MANAGEMENT
          case 'room-management':
            return <RoomManagementTabs />;

          case 'create-user':
            return <CreateUser />;
          case 'screen-permissions':
            return <ScreenPermissions />;
          case 'staff-access':
            return <Navigate to="/create-user?workspace=admin" replace />;
          case 'sessions':
            return <ManageSessions />;
          case 'monthly-attendance-import':
            return <MonthlyAttendanceImport />;
          case 'admin-reports':
            return <AdminMessReports />;
          case 'admin-reports/daily-rate':
            return <AdminMessReports initialKind="daily-rate" />;
          case 'admin-reports/expenses':
            return <AdminMessReports initialKind="mess-expenses" />;
          case 'admin-reports/additional':
            return <AdminMessReports initialKind="additional-food" />;
          case 'activity-logs':
            return <ActivityLogs />;
          case 'consumption':
            return <Navigate to="/consumption?workspace=mess" replace />;
          case 'facility-types':
            return <ManageFacilityTypes />;
          case 'facilities':
            return <ManageFacilities />;
          case 'days-reduc':
            return <DayReductionRequestsAdmin />;
          case 'maintenance':
            return <ManageMaintenance />;
          case 'income-types':
            return <ManageIncomeTypes />;
          case 'expense-types':
            return <ManageExpenseTypes />;
          case 'uoms':
            return <UOMManagement />;
          case 'outpass-logs':
            return <OutpassLogs />;
          case 'workflow-settings':
            return <LiveWorkflowSettings admin />;
          default:
            return <AdminDashboard />;
        }

      // ================= WARDEN =================
      case 'warden':
        switch (currentView) {
          case 'workflow-settings':
            return <LiveWorkflowSettings />;
          case 'menus':
            return <WeeklyMenuWorkspace />;
          case 'weekly-menu':
            return <WeeklyMenuWorkspace initialTab="plans" />;
          case 'menu-settings':
            return <WeeklyMenuWorkspace initialTab="settings" />;
          case 'dashboard':
            return <WardenDashboard />;
          case 'students':
            return <ManageStudents />;
          case 'enroll-student':
            return <EnrollStudent />;
          case 'batch-transfer-vacate':
            return <BatchTransferVacate />;
          case 'create-room':
            return (
              <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading Manage Rooms...</div>}>
                <LazyCreateRoom hostelId={staff?.hostel?.id ?? user?.hostel_id} />
              </Suspense>
            );
          case 'room-allotment':
            return <RoomAllotment />;
          case 'attendance':
            return <AttendanceManagement />;
          case 'leave-requests':
            return <LeaveRequests />;
          case 'complaints':
            return <ComplaintManagement />;
          case 'warden-day-red':
            return <DayReductionRequestsWarden />;
          case 'suspensions':
            return <SuspensionManagement />;
          case 'holidays':
            return <HolidayManagement />;
          case 'rebate':
            return <ManageRebates />;
          case 'mess-bills':
            return <MessBillManagement />;
          case 'approve-room-requests':
            return <RoomRequests hostelId={staff?.hostel?.id ?? user?.hostel_id} />;
          case 'view-layout':
            return <ViewLayout hostelId={staff?.hostel?.id ?? user?.hostel_id} />;
          case 'outpass-approval': {
            if (!useExitApprovals) return <OutpassApproval />;
            const params = new URLSearchParams(location.search);
            for (const key of ['q', 'status', 'page']) params.delete(key);
            return <Navigate to={{ pathname: '/exit-approvals', search: params.toString() }} replace />;
          }
          case 'legacy-gate-pass-requests':
            return <OutpassApproval />;
          default:
            return <WardenDashboard />;
        }

      // ================= STUDENT =================
      case 'student':
      case 'lapc':
        switch (currentView) {
          case 'dashboard':
            return <StudentDashboard />;
          case 'view-rooms':
            return <ViewRooms hostelId={user?.hostel_id} />;
          case 'apply-leave':
            return <ApplyLeave />;
          case 'day-reduction':
            return <ApplyDayReduction />;
          case 'exit-requests':
            return <StudentExitRequests />;
          case 'my-leaves':
            return <MyLeaves />;
          case 'submit-complaint':
            return <SubmitComplaint />;
          case 'my-complaints':
            return <MyComplaints />;
          case 'facilities':
            return <FacilityUsage />;
          case 'transactions':
            return <TransactionHistory />;
          case 'mess-charges':
            return <MyMessCharges />;
          case 'hostel-fees':
            return <MyHostelFee />;
          // Inside case 'student' / 'lapc'
          case 'hfee':
            return <StudentFeeTabs />;
          case 'food-order':
            return <FoodOrderForm />;
          case 'my-food-orders':
            return <MyFoodOrders />;
          case 'my-rebates':
            return <StudentRebates />;
          case 'mess-history':
            return <StudentMessHistory />;
          case 'profile':
            return <StudentProfile />;
          case 'outpass':
            return <StudentOutpass />;
          default:
            return <StudentDashboard />;
        }

      // ================= MESS =================
      case 'mess':
        switch (currentView) {
          case 'dashboard':
            return <MessDashboard setCurrentView={openMessPage} />;
          case 'menus':
            return <WeeklyMenuWorkspace />;
          case 'weekly-menu':
            return <WeeklyMenuWorkspace initialTab="plans" />;
          case 'menu-settings':
            return <WeeklyMenuWorkspace initialTab="settings" />;
          case 'menu-templates':
            return <EnhancedMenuManagement />;
          case 'recipe':
            return <RecipeManagement />;
          case 'items':
            return <InventoryHub initialTab="items" />;
          case 'menu-schedule':
            return <MenuScheduleManagement />;
          case 'menu-planner':
            return <MenuPlanner />;
          case 'stock':
            return <InventoryHub initialTab="stock" />;
          case 'purchase-orders':
          case 'purchase-by-store':
            return <Purchases />;
          case 'consumption':
            return <RecordStudentSpecialMeal />;
          case 'daily-operations':
            return <DailyOperations />;
          case 'consumption-report':
            return <InventoryReports initialKind="consumption" />;
          case 'inventory-reports':
            return <InventoryReports />;
          case 'create-menu':
            return <CreateMenu />;
          case 'uoms':
            return <UOMManagement />;
          case 'food-orders-dashboard':
            return <MessOrderDashboard />;
          case 'single-page-daily-entry':
            return <ConsumptionEntry />;
          case 'record-consumption':
            return <RecordAdhocConsumption />;
          case 'inventory':
            return <InventoryHub />;
          case 'inventory-transactions':
            return <InventoryTransactions />;
          // Mapping is disabled. Existing links open the store master instead.
          case 'item-store-mapping':
            return <StoreManagement />;
          case 'stores':
            return <StoreManagement />;
          case 'calculate-daily-charges':
            return <CalculateDailyCharges />;
          case 'special-food-items':
            return <SpecialFoodItemsManagement />;
          case 'food-orders':
            return <FoodOrdersManagement />;
          case 'sister-bill-concern':
            return <SisterBillConcern />;
          case 'Daily-expenses':
            return <MessExpenses />;
          case 'hostel-additional-income':
            return <HostelAdditionalIncome />;
          case 'mess-fee':
            return <MessFee />;
          case 'paper-bill-generator':
            return <PaperBillGenerator />;
          case 'income-deduction-entry':
            return <IncomeEntryManager />;
          case 'daily-rate-report':
            return <InventoryReports initialKind="rate" />;
          case 'bed-fee-management':
            return <BedFeeManagement />;
          default:
            return <MessDashboard setCurrentView={openMessPage} />;
        }

      case 'security':
        return <SecurityDashboard onOpenGatePass={() => navigate({ pathname:'/exit-movement', search:location.search })} />;

      // ================= PARENT =================
      case 'parent':
        return <ParentDashboard />;

      // ================= TUTOR =================
      case 'tutor':
        return policy?.tutorEmail ? <Navigate replace to="/exit-approvals" /> : <TutorDashboard />;

      default:
        return <div>Unknown role</div>;
    }
  };

  const inventoryPage = workspace === 'mess' && ['stock', 'inventory', 'inventory-transactions', 'items',
    'purchase-by-store', 'purchase-orders', 'inventory-reports', 'consumption-report', 'daily-rate-report',
    'Daily-expenses', 'single-page-daily-entry', 'record-consumption', 'daily-consumption'].includes(currentView);
  const purchasesPage = workspace === 'mess' && ['purchase-orders', 'purchase-by-store'].includes(currentView);
  const permissionScreen = purchasesPage
    ? (can('purchase-orders', 'create') || (!can('inventory', 'create') && can('purchase-orders')) ? 'purchase-orders' : 'inventory')
    : screenForView(workspace === 'security' && !informationView ? 'dashboard' :
        (useExitApprovals ? 'exit-approvals' : ({'leave-requests':'exit-approvals','my-leaves':'exit-requests','apply-leave':'exit-requests'})[currentView] || currentView), workspace);
  let page;
  if (isAdmin && workspace !== 'admin' && currentView === 'manage-inventories') {
    page = <Navigate to="/manage-inventories?workspace=admin" replace />;
  } else if (currentView === 'download-mobile-app') {
    page = <MobileAppDownload />;
  } else if (needsScope && !staff) {
    page = scopeLoading ? <Skeleton active /> : <Alert
      type={scopeError ? 'error' : 'info'} showIcon
      title={scopeError
        ? 'Could not load workspace options'
        : scopeChoices.length === 0
          ? (workspace === 'warden' ? 'No active hostels are available' : 'No inventories have active hostels')
          : workspace === 'warden' ? 'Select a hostel to continue' : 'Select an inventory to continue'}
      description={!scopeError && scopeChoices.length > 0
        ? `Open Workspace in the header and choose ${workspace === 'warden' ? 'a hostel' : 'an inventory'}.`
        : undefined}
      action={scopeError ? <Button onClick={retryScope}>Retry</Button> : undefined}
    />;
  } else {
    const content = renderComponent();
    page = (
      <ScreenPermission key={`${workspace}:${staff?.id ?? ""}:${staff?.hostel?.id ?? ""}`} screen={permissionScreen}>
        {inventoryPage ? (
          <InventoryWorkspace pageName={currentView === 'Daily-expenses' ? 'daily expenses' : currentView.includes('report') ? 'this report' : 'inventory records'}>
            {content}
          </InventoryWorkspace>
        ) : staff?.inventory ? (
          <WorkspaceScope scope={{ kind: 'inventory', id: staff.inventory.id, name: staff.inventory.name, headerScope: true }} label="Inventory" showBar={false}>
            {content}
          </WorkspaceScope>
        ) : staff?.role === 'warden' ? (
          <WardenWorkspace showHostelCard={false}>
            {content}
          </WardenWorkspace>
        ) : content}
      </ScreenPermission>
    );
  }

  return (
    <Layout currentView={currentView} setCurrentView={setCurrentView} workspace={workspace} onWorkspaceChange={changeWorkspace}
      workspaceSelection={workspace} workspaceLoading={scopeLoading} workspaceError={scopeError} onWorkspaceRetry={retryScope}
      workspaceHostelOptions={hostels}
      workspaceMessInventoryOptions={messInventories}
      workspaceScope={staff?.inventory || staff?.hostel || null}>
      <StaffWorkspaceContext.Provider value={staff}>
        <StaffWorkspaceGuardContext.Provider value={staff ? workspaceGuard : null}>
          {page}
        </StaffWorkspaceGuardContext.Provider>
      </StaffWorkspaceContext.Provider>
    </Layout>
  );
};

const ApprovalPreview = import.meta.env.DEV ? React.lazy(() => import('./components/workflow/ApprovalPreview')) : null;
const ExitPreview = import.meta.env.DEV ? React.lazy(() => import('./components/student/ExitPreview')) : null;
const WorkflowPreview = import.meta.env.DEV
  ? React.lazy(() => import('./components/workflow/WorkflowPreview'))
  : null;
const DevUiKit = import.meta.env.DEV
  ? React.lazy(() => import('./components/ui/UiKitPage'))
  : null;

function App() {
  if (ApprovalPreview && /^\/approval-preview\/?$/.test(window.location.pathname)) {
    return <React.Suspense fallback="Loading…"><ApprovalPreview /></React.Suspense>;
  }
  if (ExitPreview && window.location.pathname === '/exit-request-preview') {
    return <React.Suspense fallback="Loading…"><ExitPreview /></React.Suspense>;
  }
  if (WorkflowPreview && /^\/workflow-preview\/?$/.test(window.location.pathname)) {
    return <React.Suspense fallback={<main>Loading workflow preview…</main>}><WorkflowPreview /></React.Suspense>;
  }
  if (DevUiKit && /^\/ui-kit\/?$/.test(window.location.pathname)) {
    return <Router>
      <React.Suspense fallback={<main>Loading UI kit…</main>}>
        <DevUiKit />
      </React.Suspense>
    </Router>;
  }
  return (
    <AuthProvider>
      <PermissionProvider>
      <StockProvider>
        <AntdApp>
          <ButtonWave />
          <Router>
            <ChatbotProvider>
              <div className="App">
                <Routes>
                  <Route path="/login" element={<Login />} />
                  <Route path="/auth/callback" element={<OAuthCallback />} />
                  <Route
                    path="/*"
                    element={
                      <ProtectedRoute>
                        <DashboardRouter />
                      </ProtectedRoute>
                    }
                  />
                </Routes>
                <ChatWidget />
                <EntryHostelDialog />
                <ReportFormatDialog />
              </div>
            </ChatbotProvider>
          </Router>
        </AntdApp>
      </StockProvider>
    </PermissionProvider>
    </AuthProvider>
  );
}

export default App;
