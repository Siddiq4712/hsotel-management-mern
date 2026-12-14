import React, { createContext, useCallback, useContext, useState, useEffect } from 'react';
import { authAPI } from '../services/api';
import { registerWebPushToken, unregisterWebPushToken } from '../services/fcm';
import { normalizeRole } from '../../../shared/roles.js';
import { signInRequestMessage } from '../../../shared/signInMessages.js';

const AuthContext = createContext();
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

      return { success: true };
    } catch (error) {
      return {
        success: false,
        message: signInRequestMessage(error)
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
