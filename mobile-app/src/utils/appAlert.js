import { Alert } from 'react-native';

import { NOTIFICATION_DURATION_MS } from '../../../shared/notificationPolicy';

export const FEEDBACK_DURATION_MS = NOTIFICATION_DURATION_MS;

const listeners = new Set();
let current = null;
let timeout;

function publish(notice) {
  current = notice;
  listeners.forEach(listener => listener());
}

export function dismissNotice() {
  clearTimeout(timeout);
  if (current) publish(null);
}

export function subscribeToNotice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getNotice() {
  return current;
}

export function showNotice(title, message, action) {
  clearTimeout(timeout);
  timeout = setTimeout(dismissNotice, FEEDBACK_DURATION_MS);
  publish({ title, message, action });
}

export const AppAlert = {
  alert(title, message, buttons, options) {
    if (buttons?.length || options) {
      dismissNotice();
      return Alert.alert(title, message, buttons, options);
    }

    showNotice(title, message);
  },
};
