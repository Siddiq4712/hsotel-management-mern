/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-compat.js');

function readFirebaseConfig() {
  try {
    const params = new URL(self.location.href).searchParams;
    const raw = params.get('cfg');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const firebaseConfig = readFirebaseConfig();
if (firebaseConfig && firebaseConfig.apiKey && firebaseConfig.projectId) {
  firebase.initializeApp(firebaseConfig);
  const messaging = firebase.messaging();

  // Only manually display when the payload has no top-level notification block;
  // otherwise the browser FCM handler already renders it automatically.
  messaging.onBackgroundMessage((payload) => {
    if (payload?.notification) return;
    const title = payload?.data?.title || 'Hostel Notification';
    const body = payload?.data?.body || '';
    const tag = payload?.data?.notificationId
      ? `hostel-notif-${payload.data.notificationId}`
      : `hostel-${payload?.data?.type || 'general'}`;
    self.registration.showNotification(title, {
      body,
      icon: './nec-logo.png',
      tag,
      data: payload?.data || {},
    });
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.FCM_MSG?.notification?.click_action || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return null;
    })
  );
});
