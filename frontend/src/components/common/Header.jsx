import React from 'react';
import { Avatar, Button, Dropdown } from 'antd';
import { ChevronDown, LogOut, Menu, User } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import WorkspaceSwitcher from './WorkspaceSwitcher';
import NotificationBell from './NotificationBell';
import { ROLE_LABELS } from '../../../../shared/permissions.js';

const Header = ({
  onMenuClick,
  sidebarOpen,
  workspace,
  workspaceHostelOptions,
  workspaceMessInventoryOptions,
  workspaceScope,
  workspaceSelection,
  workspaceLoading,
  workspaceError,
  onWorkspaceRetry,
  onWorkspaceChange,
}) => {
  const { user, logout } = useAuth();
  const name = user?.userName || user?.username || 'My account';
  const staffResident = user?.role === 'student' && user?.resident_type === 'staff';
  const roleKey = workspace || user?.role;
  const role = staffResident ? 'Staff resident' : ROLE_LABELS[roleKey] || roleKey || 'Hostel';
  const identityLabel = staffResident ? 'Staff resident' : ROLE_LABELS[user?.role] || user?.role || 'Account';
  return (
    <header className="workspace-header">
      <div className="workspace-brand">
        <Button type="text" className="workspace-mobile-toggle" aria-label="Open navigation" aria-expanded={!!sidebarOpen}
          aria-controls="workspace-mobile-navigation" icon={<Menu size={21} />} onClick={onMenuClick} />
        <img className="workspace-brand-mark" src="/nec-logo.png" alt="National Engineering College logo" />
        <div className="workspace-brand-copy">
          <span className="workspace-college">National Engineering College</span>
          <span className="workspace-product">Hostel Management <span className="workspace-portal">{role} portal</span></span>
        </div>
      </div>
      <div className="workspace-header-actions">
        {user?.role === 'admin' && (
          <WorkspaceSwitcher
            selected={workspaceSelection}
            hostelOptions={workspaceHostelOptions}
            inventoryOptions={workspaceMessInventoryOptions}
            selectedScope={workspaceScope}
            loading={workspaceLoading}
            error={workspaceError}
            onRetry={onWorkspaceRetry}
            onChange={onWorkspaceChange}
            onLogout={logout}
          />
        )}
        <NotificationBell key={user?.userId || user?.id} />
        {user?.role !== 'admin' && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [
          { key: 'identity', disabled: true, label: `${name} · ${identityLabel}` },
          { type: 'divider' },
          { key: 'logout', label: 'Sign out', icon: <LogOut size={16} />, onClick: logout },
        ] }}>
          <button type="button" className="workspace-profile" aria-label="Account menu" aria-haspopup="menu">
            <Avatar shape="square" size={36} src={user?.profileImage} icon={<User size={18} />} />
            <span className="workspace-profile-copy"><strong>{name}</strong><span>{identityLabel}</span></span>
            <ChevronDown size={14} className="workspace-profile-chevron" />
          </button>
        </Dropdown>}
      </div>
    </header>
  );
};
export default Header;
