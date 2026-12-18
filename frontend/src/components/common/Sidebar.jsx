import { usePermissions } from '../../context/PermissionContext';
import { HOSTEL_INFORMATION, screenForView } from '../../../../shared/permissions.js';
import React, { useState, useMemo, useEffect } from 'react';
import { Button, Drawer, Empty, Input, Menu } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { OVERSIGHT_ROLES } from '../../../../shared/roles.js';
import { useAuth } from '../../context/AuthContext';
import {
  Home, Building, Users, UserPlus, Bed, Calendar, FileText, Settings, Ruler,
  ChefHat, Receipt, DollarSign, CreditCard, Truck,
  ClipboardCheck, MessageCircle, AlertCircle, UserX, CalendarDays,
  Package, Database, Coffee, ShoppingBag, BarChart2, Zap,
  Clipboard, Cake, Search, LogOut, Activity, Building2, LayoutGrid, Shield, Smartphone, PanelLeftClose, PanelLeftOpen, DoorOpen
} from 'lucide-react';

const oversightReports = [
  { id: 'academics-overview', label: 'Academics Overview', icon: BarChart2 },
  { id: 'mess-overview', label: 'Mess Overview', icon: ChefHat },
  { id: 'students-and-reports', label: 'Students', icon: Users },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'room-occupancy', label: 'Room Occupancy Overview', icon: Bed },
];
const principalMenu = [{ title: 'Workspace', items: [
  { id: 'dashboard', label: 'Hostel Overview', icon: Building2 }, ...oversightReports,
  { id: 'workflow-settings', label: 'Workflow Settings', icon: Settings },
  { id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen },
] }];
const associateWardenMenu = [{ title: 'Workspace', items: [
  { id: 'dashboard', label: 'Hostel Overview', icon: Building2 },
  { id: 'today', label: 'Today', icon: CalendarDays },
  { id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen }, ...oversightReports,
  { id: 'workflow-settings', label: 'Workflow Settings', icon: Settings },
] }];

const MENU_STRUCTURE = {
  principal: principalMenu,
  associate_warden: associateWardenMenu,
  parent: [
    { title: 'Workspace', items: [{ id: 'dashboard', label: 'Overview', icon: LayoutGrid }, { id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen }] },
  ],
  tutor: [
    { title: 'Workspace', items: [{ id: 'dashboard', label: 'Tutor Approvals', icon: ClipboardCheck }, { id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen }] },
  ],
  security: [
    { title: 'Main', items: [{ id: 'dashboard', label: 'Gate Console', icon: Home }, { id:'exit-movement', label:'College Gate Pass Verification', icon:DoorOpen }] },
  ],
  admin: [
    { title: 'Workspace', items: [{ id: 'dashboard', label: 'Overview', icon: LayoutGrid }] },
    {
      title: 'Hostel Operations',
      items: [
        { id: 'hostels', label: 'Manage Hostels', icon: Building2 },
        { id: 'students', label: 'Manage Residents', icon: Users },
        { id: 'manage-inventories', label: 'Manage Inventories', icon: Database },
        { id: 'room-management', label: 'Manage Rooms', icon: Bed },
        { id: 'room-occupancy', label: 'Room Occupancy Overview', icon: Bed },
        { id: 'sessions', label: 'Manage Batches', icon: Calendar },
        { id: 'monthly-attendance-import', label: 'Monthly Attendance Import', icon: ClipboardCheck },
      ]
    },
    {
      title: 'Requests',
      items: [
        { id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen },
        { id: 'days-reduc', label: 'Mess Reductions', icon: FileText },
        { id: 'outpass-logs', label: 'Gate Pass Logs', icon: Clipboard },
      ]
    },
    {
      title: 'Reports',
      items: [
        { id: 'reports', label: 'Reports', icon: FileText, searchLabels: [
          'Student Report', 'Mess Expense Report', 'Attendance Report', 'Monthly Mess Bill', 'Inventory & Purchase',
        ] },
      ]
    },
    {
      title: 'Administration',
      items: [
        { id: 'create-user', label: 'Manage Users', icon: Users },
        { id: 'screen-permissions', label: 'Screen Permissions', icon: Shield },
        { id: 'activity-logs', label: 'Activity Logs', icon: Activity },
      ]
    },
    {
      title: 'Configuration',
      items: [
        { id: 'workflow-settings', label: 'Workflow Settings', icon: Settings },
        { id: 'income-types', label: 'Income Types', icon: DollarSign },
        { id: 'expense-types', label: 'Expense Types', icon: CreditCard },
        { id: 'uoms', label: 'Units of Measure', icon: Ruler },
      ]
    },
  ],

  warden: [
    { title: 'Main', items: [{ id: 'dashboard', label: 'Dashboard', icon: Home }] },
  /*  { title: 'Menu Management', items: [
      { id: 'menus', label: "Today's Menu", icon: ChefHat },
      { id: 'weekly-menu', label: 'Weekly Plan', icon: Calendar },
      { id: 'menu-settings', label: 'Menu Settings', icon: Settings },
    ] }*/
    {
      title: 'Student Management',
      items: [
        { id: 'students', label: 'Manage Residents', icon: Users },
        { id: 'enroll-student', label: 'Enroll Resident', icon: UserPlus },
        { id: 'batch-transfer-vacate', label: 'Transfer & Vacate', icon: DoorOpen },
        { id: 'attendance', label: 'Attendance', icon: ClipboardCheck },
        { id: 'suspensions', label: 'Suspensions', icon: UserX },
      ]
    },
    {
      title: 'Rooms',
      items: [
        { id: 'room-allotment', label: 'Room Allotment', icon: Bed },
        { id: 'create-room', label: 'Manage Rooms', icon: Bed },
      //  { id: 'view-layout', label: 'View Layout', icon: Building },
      ]
    },
    {
      title: 'Miscellaneous',
      items: [
        { id: 'holidays', label: 'Holidays', icon: CalendarDays },
        { id: 'legacy-gate-pass-requests', label: 'Legacy Gate Pass Requests', icon: Clipboard },
        { id: 'exit-movement', label: 'Hostel Checkout and Check-in', icon: DoorOpen },
        { id: 'workflow-settings', label: 'Workflow Settings', icon: Settings },
        { id: 'rebate', label: 'Legacy Rebates', icon: CreditCard },
      ]
    },
    {
      title: 'Requests',
      items: [
        { id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen, searchLabels: ['Gate Pass Requests', 'Checkout approvals'] },
        { id: 'warden-day-red', label: 'Mess Reductions', icon: FileText },
        { id: 'approve-room-requests', label: 'Room Requests', icon: Building },
        { id: 'complaints', label: 'Complaints', icon: MessageCircle },
      ]
    },
  ],

  student: [
    { title: 'Main', items: [{ id: 'dashboard', label: 'Dashboard', icon: Home }, { id: 'profile', label: 'My Profile', icon: Users }] },
    {
      title: 'Finance & Mess',
      items: [
        // { id: 'transactions', label: 'Transactions', icon: CreditCard },
        { id: 'hfee', label: 'Fees', icon: DollarSign }, 
        // { id: 'mess-charges', label: 'Mess Charges', icon: DollarSign },
        // { id: 'hostel-fees', label: 'Hostel Fees', icon: Building },
      ]
    },
    {
      title: 'Additional Food',
      items: [
        { id: 'food-order', label: 'Additional Food', icon: Coffee },
        { id: 'my-food-orders', label: 'My Additional Food', icon: ShoppingBag },
      ]
    },
    {
      title: 'Requests',
      items: [
        { id: 'exit-requests', label: 'Hostel Exit Requests', icon: DoorOpen },
        { id: 'day-reduction', label: 'Mess Reductions', icon: FileText },
        { id: 'outpass', label: 'Gate Pass', icon: Clipboard },
        { id: 'view-rooms', label: 'Rooms & Requests', icon: Building },
        { id: 'my-complaints', label: 'My Complaints', icon: AlertCircle },
      ]
    },
  ],

  mess: [
    { title: 'Main', items: [{ id: 'dashboard', label: 'Dashboard', icon: Home }, { id:'exit-strength', label:'Verified Mess Strength', icon:Users }] },
    {
      title: 'Menu Management',
      items: [
        { id: 'menus', label: "Today's Menu", icon: ChefHat },
        { id: 'weekly-menu', label: 'Weekly Plan', icon: Calendar },
        { id: 'recipe', label: 'Recipes', icon: Cake },
        { id: 'menu-settings', label: 'Menu Settings', icon: Settings },
      ]
    },
    {
      title: 'Inventory & Stock',
      items: [
        { id: 'single-page-daily-entry', label: 'Consumption Entry', icon: Zap },
        { id: 'inventory', label: 'Inventory Management', icon: Package },
        { id: 'uoms', label: 'Units of Measure', icon: Settings },
        { id: 'record-consumption', label: 'Record Consumption', icon: Clipboard },
      ]
    },
    {
      title: 'Store Management',
      items: [
        { id: 'stores', label: 'Manage Stores', icon: Building },
        { id: 'purchase-orders', label: 'Purchases', icon: Truck, screens: ['purchase-orders', 'inventory'],
          searchLabels: ['Purchase Orders', 'Purchase by Store'] },
        // Item-store mapping is disabled; purchases use the item and store masters.
        // { id: 'item-store-mapping', label: 'Item-Store Mapping', icon: List },
      ]
    },
    {
      title: 'Additional Food Orders',
      items: [
        { id: 'special-food-items', label: 'Additional Food Items', icon: Coffee },
        { id: 'consumption', label: 'Record Additional Consumption', icon: ClipboardCheck },
        { id: 'food-orders-dashboard', label: 'Orders Dashboard', icon: ShoppingBag },
      ]
    },
    {
      title: 'Reports & Analytics',
      items: [
        { id: 'inventory-reports', label: 'Hostel / Inventory Reports', icon: BarChart2 },
        { id: 'consumption-report', label: 'Consumption Report', icon: BarChart2 },
        { id: 'Daily-expenses', label: 'Daily Expenses', icon: Receipt },
        { id: 'daily-rate-report', label: 'Daily Rate Calculation', icon: CreditCard },
      ]
    },
    {
      title: 'Fee & Billing',
      items: [
        { id: 'mess-fee', label: 'Mess Fee Summary', icon: FileText },
        { id: 'bed-fee-management', label: 'Bed Fee Management', icon: Bed },
        { id: 'paper-bill-generator', label: 'Paper Bill Generator', icon: FileText },
        { id: 'income-deduction-entry', label: 'Income Entry', icon: DollarSign },
      ]
    }
  ]
};


const Sidebar = ({ currentView, setCurrentView, isOpen, setIsOpen, isCollapsed, workspace, onCollapse }) => {
  const { user, logout } = useAuth();
  const { can, policy } = usePermissions();
  const navigate = useNavigate();
  const { search: currentSearch } = useLocation();
  const [searchQuery, setSearchQuery] = useState('');
  const role = user?.role === 'admin' ? workspace || 'admin' : user?.role;

  useEffect(() => { setSearchQuery(''); setIsOpen(false); }, [role, setIsOpen]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = event => { if (event.matches) setIsOpen(false); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, [setIsOpen]);

  const filteredMenu = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const sections = role === 'tutor' && policy?.tutorEmail
      ? [{ title: 'Workspace', items: [{ id: 'exit-approvals', label: 'Exit Approvals', icon: DoorOpen }] }]
      : MENU_STRUCTURE[role] || [];
    const notices = {title:'Communication',items:[{
      id:'exit-notices',label:'Notices',icon:MessageCircle,
      screens:['notifications','oversight-hostel'],
    }]};
    const information = { title: 'Hostel information', items: Object.entries(HOSTEL_INFORMATION)
      .filter(([, { roles }]) => roles.includes(role) && user?.role !== 'admin')
      .map(([id, { label }]) => ({ id, label, icon: id === 'published-menu' ? ChefHat : CalendarDays })) };
    return [...sections, information, notices].map(section => ({
      ...section,
      items: section.items.filter(item => (!item.adminOnly || user?.role === 'admin')
        && (item.screens || [screenForView(item.id, role)]).some(screen => can(screen))
        && (!query || [item.label, ...(item.searchLabels || [])].some(label => label.toLowerCase().includes(query)))),
    })).filter(section => section.items.length);
  }, [role, searchQuery, user?.role, can, policy?.tutorEmail]);

  const items = filteredMenu.map(section => ({
    key: section.title, type: 'group', label: section.title,
    children: section.items.map(({ id, label, icon: Icon }) => ({
      key: id, label, title: label, icon: <Icon size={18} aria-hidden="true" />,
    })),
  }));

  const selectItem = ({ key }) => {
    setCurrentView(key);
    const scope = new URLSearchParams();
    if (user?.role === 'admin') scope.set('workspace', workspace || 'admin');
    if (OVERSIGHT_ROLES.includes(user?.role)) {
      const current = new URLSearchParams(currentSearch);
      for (const field of ['college', 'hostel']) if (current.has(field)) scope.set(field, current.get(field));
    }
    navigate(`/${key}${scope.size ? '?' + scope : ''}`);
    setIsOpen(false);
  };

  const selectedView = {
    'hostel-overview': 'dashboard',
    'create-hostel': 'hostels',
    items: 'inventory',
    'outpass-approval': 'legacy-gate-pass-requests',
    stock: 'inventory',
    'inventory-transactions': 'inventory',
    'purchase-by-store': 'purchase-orders',
    'admin-reports': 'reports',
    'admin-reports/daily-rate': 'reports',
    'admin-reports/expenses': 'reports',
    'admin-reports/additional': 'reports',
  }[currentView] || currentView;

  const navigation = (collapsed, mobile = false) => <>
    <div className="workspace-nav-controls">
      {!collapsed && <Input className="workspace-nav-search" allowClear prefix={<Search size={16} aria-hidden="true" />}
        placeholder="Find a page…" aria-label="Search navigation" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} />}
      {!mobile && <Button type="text" className="workspace-desktop-toggle" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
        aria-expanded={!collapsed} aria-controls="workspace-desktop-navigation"
        icon={collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />} onClick={onCollapse} />}
    </div>
    <nav aria-label={mobile ? 'Mobile workspace navigation' : 'Workspace navigation'} className="workspace-nav-scroll">
      {items.length ? <Menu theme="light" mode="inline" inlineCollapsed={collapsed} inlineIndent={12}
        selectedKeys={[selectedView]} items={items} onClick={selectItem} /> :
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching pages" />}
    </nav>
    <div className="workspace-sidebar-footer">
      {role !== 'admin' && <Button type="text" block icon={<Smartphone size={18} />} aria-label="Download Mobile App"
        href={role === 'parent' ? '/download-mobile-app' : undefined}
        aria-current={currentView === 'download-mobile-app' ? 'page' : undefined}
        title={collapsed ? 'Download Mobile App' : undefined}
        onClick={event => {
          if (role === 'parent') {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
          }
          selectItem({ key: 'download-mobile-app' });
        }}>
        {!collapsed && 'Download Mobile App'}
      </Button>}
      <Button type="text" block icon={<LogOut size={18} />} onClick={logout} aria-label="Sign out">{!collapsed && 'Sign out'}</Button>
    </div>
  </>;

  return <>
    <aside id="workspace-desktop-navigation" className={`workspace-sidebar ${isCollapsed ? 'is-collapsed' : ''}`}>
      {navigation(isCollapsed)}
    </aside>
    <Drawer title="Hostel Management" placement="left" size={304} open={isOpen} onClose={() => setIsOpen(false)} rootClassName="workspace-navigation-drawer" styles={{ body: { padding: 0, background: '#ffffff', display: 'flex', flexDirection: 'column' } }}>
      <div id="workspace-mobile-navigation" className="workspace-mobile-navigation">{navigation(false, true)}</div>
    </Drawer>
  </>;
};

export default Sidebar;
