import React, { createContext, useCallback, useContext, useState, useEffect } from 'react';
import { authAPI } from '../services/api';
import { registerWebPushToken, unregisterWebPushToken } from '../services/fcm';

const AuthContext = createContext();
const normalizeRole = (role) => {
  if (role === null || role === undefined) return null;

  let roleStr = '';
  if (typeof role === 'object') {
    roleStr = role.roleName || role.name || role.role || '';
  } else {
    roleStr = String(role);
  }

  const normalized = roleStr.trim().toLowerCase();
  const roleMap = {
    admin: 'admin',
    administrator: 'admin',
    warden: 'warden',
    student: 'student',
    lapc: 'student', // Map lapc to student for dashboard
    mess: 'mess',
    messstaff: 'mess',
    'mess staff': 'mess',
    parent: 'parent',
    security: 'security'
  };

  return roleMap[normalized] || normalized;
};

const normalizeUser = (rawUser) => {
  if (!rawUser) return null;
  const normalizedRole = normalizeRole(rawUser.role ?? rawUser.roleName ?? rawUser?.role?.roleName);
  return {
    ...rawUser,
    role: normalizedRole
  };
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token');
    const savedUser = localStorage.getItem('user');

    if (token && savedUser) {
      const parsedUser = normalizeUser(JSON.parse(savedUser));
      localStorage.setItem('user', JSON.stringify(parsedUser));
      setUser(parsedUser);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (user?.userId || user?.id) {
      registerWebPushToken({ promptUser: false });
    }
  }, [user?.userId, user?.id]);

  const completeLogin = useCallback((token, user) => {
    const normalizedUser = normalizeUser(user);
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(normalizedUser));
    setUser(normalizedUser);
  }, []);

  const login = async (credentials) => {
    try {
      const response = await authAPI.login(credentials);
      const { token, user, activationToken } = response.data;
      if (activationToken) return { success: true, activationToken };
      completeLogin(token, user);
      registerWebPushToken({ promptUser: false });

      return { success: true };
    } catch (error) {
      return {
        success: false,
        message: error.response?.data?.message || 'Login failed'
      };
    }
  };

  const logout = () => {
    unregisterWebPushToken();
    sessionStorage.removeItem('rememberedAdminStaffId');
    sessionStorage.removeItem('activeAdminStaffId');
    sessionStorage.removeItem('activeAdminStaffScope');
    sessionStorage.removeItem('adminWorkspace');
    sessionStorage.removeItem('adminWorkspaceScope');
    sessionStorage.removeItem('adminMessInventory');
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
  };

  const value = {
    user,
    login,
    completeLogin,
    logout,
    loading
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
