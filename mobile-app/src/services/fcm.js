import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { DeviceEventEmitter, Platform } from 'react-native';
import { notificationAPI } from '../api/api';

const TOKEN_STORAGE_KEY = 'fcm_mobile_token';
export const FCM_NOTIFICATION_EVENT = 'fcm:notification';

let initialized = false;
let receivedSub = null;
let responseSub = null;
let tokenSub = null;
let lastSyncedToken = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

async function ensureAndroidChannels() {
  if (Platform.OS !== 'android') return;
  const channels = [
    { id: 'hostel_default', name: 'General Notifications', importance: Notifications.AndroidImportance.DEFAULT },
    { id: 'hostel_outpass', name: 'Outpass & Gate Alerts', importance: Notifications.AndroidImportance.HIGH },
    { id: 'hostel_urgent', name: 'Urgent Hostel Alerts', importance: Notifications.AndroidImportance.MAX },
    { id: 'hostel_attendance', name: 'Attendance Alerts', importance: Notifications.AndroidImportance.HIGH },
    { id: 'hostel_requests', name: 'Requests & Approvals', importance: Notifications.AndroidImportance.HIGH },
    { id: 'hostel_fees', name: 'Fees & Mess Bills', importance: Notifications.AndroidImportance.HIGH },
    { id: 'hostel_mess', name: 'Mess Orders & Stock', importance: Notifications.AndroidImportance.HIGH },
    { id: 'hostel_notices', name: 'Hostel Notices', importance: Notifications.AndroidImportance.HIGH },
  ];
  await Promise.all(
    channels.map((channel) =>
      Notifications.setNotificationChannelAsync(channel.id, {
        name: channel.name,
        importance: channel.importance,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
      }).catch(() => {})
    )
  );
}

async function syncTokenWithBackend(token) {
  if (!token || lastSyncedToken === token) return;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const deviceId = Device.modelId || Device.modelName || null;
  await notificationAPI.registerDeviceToken({ token, platform, deviceId });
  lastSyncedToken = token;
  await AsyncStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function attachNotificationListeners() {
  if (initialized) return;
  initialized = true;

  receivedSub = Notifications.addNotificationReceivedListener((notification) => {
    DeviceEventEmitter.emit(FCM_NOTIFICATION_EVENT, {
      action: 'received',
      data: notification?.request?.content?.data || {},
    });
  });

  responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
    DeviceEventEmitter.emit(FCM_NOTIFICATION_EVENT, {
      action: 'opened',
      data: response?.notification?.request?.content?.data || {},
    });
  });

  tokenSub = Notifications.addPushTokenListener(async (pushToken) => {
    try {
      const authToken = await AsyncStorage.getItem('token');
      if (authToken && pushToken?.data) {
        await syncTokenWithBackend(pushToken.data);
      }
    } catch (error) {
      console.warn('[FCM Mobile] Token refresh sync failed:', error?.message || error);
    }
  });

  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (response) {
        DeviceEventEmitter.emit(FCM_NOTIFICATION_EVENT, {
          action: 'opened',
          data: response?.notification?.request?.content?.data || {},
        });
      }
    })
    .catch(() => {});
}

export async function registerMobilePushToken() {
  try {
    attachNotificationListeners();
    await ensureAndroidChannels();

    if (!Device.isDevice) {
      return { enabled: false, reason: 'simulator' };
    }

    const existingPerm = await Notifications.getPermissionsAsync();
    let finalStatus = existingPerm.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      return { enabled: false, reason: finalStatus };
    }

    const tokenResult = await Notifications.getDevicePushTokenAsync();
    const token = tokenResult?.data;
    if (!token) return { enabled: false, reason: 'no-token' };

    await syncTokenWithBackend(token);
    return { enabled: true, token };
  } catch (error) {
    console.warn('[FCM Mobile] Push registration skipped:', error?.message || error);
    return { enabled: false, error: error?.message };
  }
}

export async function unregisterMobilePushToken() {
  try {
    const token = lastSyncedToken || (await AsyncStorage.getItem(TOKEN_STORAGE_KEY));
    lastSyncedToken = null;
    if (token) {
      await notificationAPI.removeDeviceToken({ token }).catch(() => {});
      await AsyncStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch (error) {
    console.warn('[FCM Mobile] Push cleanup warning:', error?.message || error);
  }
}

export function detachNotificationListeners() {
  receivedSub?.remove();
  responseSub?.remove();
  tokenSub?.remove();
  receivedSub = null;
  responseSub = null;
  tokenSub = null;
  initialized = false;
}
