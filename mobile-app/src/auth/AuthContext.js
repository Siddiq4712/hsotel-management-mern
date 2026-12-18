import { resumeCampus, stopCampus } from '../services/campusMonitor';
import React, { createContext, useState, useEffect } from 'react';
import { DeviceEventEmitter } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authAPI, setAuthToken } from '../api/api';
import { normalizeRole } from '../utils/role';
import { registerMobilePushToken, unregisterMobilePushToken } from '../services/fcm';
import { signInRequestMessage } from '../../../shared/signInMessages.js';

export const AuthContext = createContext();
const supportsPush = user => !['staff', 'guest'].includes(user?.role);

const normalizeUser = (rawUser) => {
  if (!rawUser) return rawUser;
  // Prefer explicit role text from backend; numeric role IDs can vary between deployments.
  const roleSource =
    rawUser.roleName ??
    rawUser?.role?.roleName ??
    rawUser.role ??
    rawUser.roleId;

  return {
    ...rawUser,
    role: normalizeRole(roleSource),
  };
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(()=>{
    if(loading)return;
    (user?.role==='student'?resumeCampus():stopCampus()).catch(()=>{});
  },[loading,user]);

  // Load user data on startup
  useEffect(() => {
    const loadUser = async () => {
      try {
        const token = await AsyncStorage.getItem('token');
        const savedUser = await AsyncStorage.getItem('user');

        if (token && savedUser) {
          setAuthToken(token);
          const restoredUser = normalizeUser(JSON.parse(savedUser));
          setUser(restoredUser);
          if (supportsPush(restoredUser)) registerMobilePushToken();
        }
      } catch (error) {
        console.error('Failed to load user from storage:', error);
      } finally {
        setLoading(false);
      }
    };

    loadUser();
  }, []);

  useEffect(() => {
    const expired = DeviceEventEmitter.addListener('auth-expired', () => {
      setUser(current => (current ? null : current));
    });
    return () => expired.remove();
  }, []);

  // Standard Login (userName/Password)
  // Do not toggle the app-wide `loading` flag here: AppNavigator unmounts the
  // navigator while it is set, which would reset LoginScreen's local state
  // (e.g. the first-login activationToken). LoginScreen shows its own spinner.
  const login = async (credentials) => {
    try {
      const response = await authAPI.login(credentials);
      const { token, user: userData, activationToken } = response.data;
      if (activationToken) return { success: true, activationToken };
      const normalizedUser = normalizeUser(userData);

      await AsyncStorage.setItem('token', token);
      await AsyncStorage.setItem('user', JSON.stringify(normalizedUser));
      setAuthToken(token);
      setUser(normalizedUser);
      if (supportsPush(normalizedUser)) registerMobilePushToken();

      return { success: true, user: normalizedUser };
    } catch (error) {
      console.error('Login error:', error.response?.data || error.message);
      return {
        success: false,
        message: signInRequestMessage(error)
      };
    }
  };

  // Google Login Completion (Hand-off from LoginScreen)
  const completeExternalLogin = async (token, userData) => {
    try {
      const normalizedUser = normalizeUser(userData);
      await AsyncStorage.setItem('token', token);
      await AsyncStorage.setItem('user', JSON.stringify(normalizedUser));
      setAuthToken(token);
      setUser(normalizedUser);
      if (supportsPush(normalizedUser)) registerMobilePushToken();
      return { success: true };
    } catch (error) {
      console.error('External login storage error:', error);
      return { success: false };
    }
  };

  const logout = async () => {
    try {
      if (supportsPush(user)) await unregisterMobilePushToken();
      await AsyncStorage.removeItem('token');
      await AsyncStorage.removeItem('user');
      setAuthToken(null);
      setUser(null);
    } catch (error) {
      console.error('Failed to logout:', error);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, completeExternalLogin }}>
      {children}
    </AuthContext.Provider>
  );
};
