import { useEffect } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { AppAlert } from '../utils/appAlert';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import axios from 'axios';
import appConfig from '../../app.json';
import { API_BASE_URL } from '../api/api';
import { getAvailableAndroidUpdate } from '../utils/androidUpdate.mjs';

export function useAndroidUpdateNotice() {
  useEffect(() => {
    if (Platform.OS !== 'android' || __DEV__ || !API_BASE_URL.startsWith('https://')) return;
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return;

    let nativeBuildVersion;
    try {
      const Application = require('expo-application');
      if (Application.applicationId !== appConfig.expo.android.package) return;
      nativeBuildVersion = Application.nativeBuildVersion;
    } catch {
      // A missing native module should only disable the update check.
      return;
    }

    const releaseBaseUrl = `${API_BASE_URL}/android-updates`;
    const controller = new AbortController();
    let checking = false;
    let lastPromptedVersion = 0;

    async function checkForUpdate() {
      if (checking) return;
      checking = true;

      try {
        const { data } = await axios.get(`${releaseBaseUrl}/latest.json`, {
          timeout: 5000,
          signal: controller.signal,
        });
        const update = getAvailableAndroidUpdate(data, nativeBuildVersion);
        if (controller.signal.aborted || AppState.currentState === 'background'
          || AppState.currentState === 'inactive') return;
        if (!update || update.versionCode <= lastPromptedVersion) return;

        lastPromptedVersion = update.versionCode;
        AppAlert.alert('Update available', `NEC Hostel ${update.versionName} is ready to download.`, [
          { text: 'Later', style: 'cancel' },
          {
            text: 'Download update',
            onPress: () => {
              Linking.openURL(`${releaseBaseUrl}/${update.apkUrl}`).catch(() => {
                AppAlert.alert('Download unavailable', 'Close and reopen the app to try again.');
              });
            },
          },
        ]);
      } catch {
        // Offline or unavailable update checks must leave sign-in and normal app use uninterrupted.
      } finally {
        checking = false;
      }
    }

    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') checkForUpdate();
    });
    if (AppState.currentState == null || AppState.currentState === 'active') checkForUpdate();

    return () => {
      subscription.remove();
      controller.abort();
    };
  }, []);
}
