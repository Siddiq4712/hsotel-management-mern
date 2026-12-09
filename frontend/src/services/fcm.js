import { getApp, getApps, initializeApp } from 'firebase/app';
import { deleteToken, getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { notificationAPI } from './api';

const STORAGE_KEY = 'fcm_web_token';
export const FCM_NOTIFICATION_EVENT = 'fcm:notification';

let unsubscribeMessage = null;
let lastSyncedToken = null;

function getWebFirebaseConfig() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const messagingSenderId = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!apiKey || !projectId || !messagingSenderId || !appId || !vapidKey) return null;
  return {
    config: {
      apiKey,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
      projectId,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
      messagingSenderId,
      appId,
    },
    vapidKey,
  };
}

export function isWebPushConfigured() {
  return Boolean(
    typeof window !== 'undefined'
    && 'Notification' in window
    && 'serviceWorker' in navigator
    && getWebFirebaseConfig()
  );
}

export function getNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

function getFirebaseMessagingInstance(config) {
  const app = getApps().length ? getApp() : initializeApp(config);
  return getMessaging(app);
}

export async function registerWebPushToken({ promptUser = false } = {}) {
  try {
    if (!isWebPushConfigured()) return { enabled: false, reason: 'not-configured' };
    if (!(await isSupported())) return { enabled: false, reason: 'unsupported' };

    let permission = Notification.permission;
    if (permission === 'default' && promptUser) {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return { enabled: false, reason: permission };
    }

    const { config, vapidKey } = getWebFirebaseConfig();
    const swUrl = new URL(`./firebase-messaging-sw.js?cfg=${encodeURIComponent(JSON.stringify(config))}`, window.location.href);
    const registration = await navigator.serviceWorker.register(swUrl.href);
    const messaging = getFirebaseMessagingInstance(config);

    if (!unsubscribeMessage) {
      unsubscribeMessage = onMessage(messaging, (payload) => {
        window.dispatchEvent(new CustomEvent(FCM_NOTIFICATION_EVENT, { detail: payload }));
      });
    }

    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
    if (!token) return { enabled: false, reason: 'no-token' };

    if (lastSyncedToken !== token) {
      await notificationAPI.registerDeviceToken({ token, platform: 'web' });
      lastSyncedToken = token;
      localStorage.setItem(STORAGE_KEY, token);
    }

    return { enabled: true, token };
  } catch (error) {
    console.warn('[FCM Web] Unable to register push token:', error?.message || error);
    return { enabled: false, error: error?.message };
  }
}

export async function unregisterWebPushToken() {
  try {
    const token = lastSyncedToken || localStorage.getItem(STORAGE_KEY);
    lastSyncedToken = null;
    if (unsubscribeMessage) {
      unsubscribeMessage();
      unsubscribeMessage = null;
    }
    if (!token) return;
    localStorage.removeItem(STORAGE_KEY);

    const authToken = localStorage.getItem('token');
    if (authToken) {
      await notificationAPI.removeDeviceToken(
        { token },
        { headers: { Authorization: `Bearer ${authToken}` } }
      ).catch(() => {});
    }

    const webCfg = getWebFirebaseConfig();
    if (webCfg && typeof window !== 'undefined' && (await isSupported().catch(() => false))) {
      const messaging = getFirebaseMessagingInstance(webCfg.config);
      await deleteToken(messaging).catch(() => {});
    }
  } catch (error) {
    console.warn('[FCM Web] Cleanup warning:', error?.message || error);
  }
}
