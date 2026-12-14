import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { Op } from 'sequelize';
import { UserDeviceToken } from '../models/notifications.js';

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

const CHANNEL_MAP = {
  outpass: 'hostel_outpass',
  suspension: 'hostel_urgent',
  attendance: 'hostel_attendance',
  leave: 'hostel_requests',
  fee: 'hostel_fees',
  food_order: 'hostel_mess',
  stock: 'hostel_mess',
  notice: 'hostel_notices',
  room: 'hostel_requests',
  complaint: 'hostel_requests',
  day_reduction: 'hostel_requests',
  rebate: 'hostel_requests',
};

const TTL_MS_MAP = {
  food_order: 4 * 60 * 60 * 1000,
  outpass: 24 * 60 * 60 * 1000,
  stock: 24 * 60 * 60 * 1000,
  attendance: 48 * 60 * 60 * 1000,
};
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CHUNK_SIZE = 500;

let initialized = false;
let warnedMissingConfig = false;
let messagingOverride = null;

export const hashDeviceToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function parseServiceAccount() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const decoded = rawJson.startsWith('{') ? rawJson : Buffer.from(rawJson, 'base64').toString('utf8');
    return JSON.parse(decoded);
  }
  const filePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
  if (filePath) {
    const resolved = path.resolve(filePath);
    if (fs.existsSync(resolved)) return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  }
  return null;
}

export function getFirebaseMessaging() {
  if (messagingOverride) return messagingOverride;

  try {
    const app = getApps().find(candidate => candidate.name === '[DEFAULT]');
    if (app) return getMessaging(app);
    if (initialized) return null;
    initialized = true;

    const serviceAccount = parseServiceAccount();
    if (serviceAccount) {
      return getMessaging(initializeApp({ credential: cert(serviceAccount) }));
    }
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      return getMessaging(initializeApp({ credential: applicationDefault() }));
    }
    if (!warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn('[FCM] Firebase credentials not configured (set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVICE_ACCOUNT_PATH). Offline push dispatch is disabled.');
    }
    return null;
  } catch (error) {
    console.error('[FCM] Failed to initialize Firebase Admin SDK:', error.message);
    return null;
  }
}

export const isFcmEnabled = () => Boolean(getFirebaseMessaging());

/** Test helper for injecting a mock messaging client without touching Firebase globals. */
export function setFcmMessagingForTest(mockMessaging) {
  messagingOverride = mockMessaging || null;
}

export async function registerDeviceToken({ userId, token, platform = 'android', deviceId = null }) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || cleanToken.length > 512) {
    throw Object.assign(new Error('Invalid device notification token.'), { status: 400 });
  }
  const normalizedPlatform = ['android', 'ios', 'web'].includes(platform) ? platform : 'android';
  const tokenHash = hashDeviceToken(cleanToken);
  const now = new Date();
  const cleanDeviceId = deviceId ? String(deviceId).slice(0, 128) : null;

  const values = {
    user_id: userId,
    token: cleanToken,
    platform: normalizedPlatform,
    device_id: cleanDeviceId,
    last_seen_at: now,
  };
  const [record, created] = await UserDeviceToken.findOrCreate({
    where: { token_hash: tokenHash },
    defaults: values,
  });
  return created ? record : record.update(values);
}

export async function unregisterDeviceToken({ userId, token }) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return 0;
  const where = { token_hash: hashDeviceToken(cleanToken) };
  if (userId) where.user_id = userId;
  return UserDeviceToken.destroy({ where });
}

function buildFcmMessage(tokenRow, item) {
  const type = String(item.type || 'general');
  const title = String(item.title || 'Hostel Notification');
  const body = String(item.message || '');
  const ttlMs = TTL_MS_MAP[type] || DEFAULT_TTL_MS;
  const ttlSeconds = Math.floor(ttlMs / 1000);
  const channelId = CHANNEL_MAP[type] || 'hostel_default';
  const notificationId = item.notificationId ? String(item.notificationId) : '';

  const stringData = {
    notificationId,
    type,
    title,
    body,
  };
  if (item.link_type && item.link_id) {
    stringData.link_type=String(item.link_type);
    stringData.link_id=String(item.link_id);
  }
  if (item.data && typeof item.data === 'object') {
    for (const [k, v] of Object.entries(item.data)) {
      if (v !== undefined && v !== null) stringData[k] = String(v);
    }
  }

  return {
    token: tokenRow.token,
    notification: { title, body },
    data: stringData,
    android: {
      priority: 'high',
      ttl: ttlMs,
      notification: {
        channelId,
        sound: 'default',
      },
    },
    apns: {
      headers: {
        'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSeconds),
      },
      payload: {
        aps: {
          sound: 'default',
        },
      },
    },
    webpush: {
      headers: {
        TTL: String(ttlSeconds),
        Urgency: 'high',
      },
      notification: {
        title,
        body,
        icon: '/nec-logo.png',
        tag: notificationId ? `hostel-notif-${notificationId}` : `hostel-${type}`,
      },
      fcmOptions: {
        link: '/',
      },
    },
  };
}

export async function sendPushToUsers(items, deps = {}) {
  if (!Array.isArray(items) || !items.length) return { sent: 0, failed: 0, removed: 0 };
  const messaging = deps.messaging || getFirebaseMessaging();
  if (!messaging) return { sent: 0, failed: 0, removed: 0, skipped: true };

  const TokenModel = deps.TokenModel || UserDeviceToken;
  const userIds = [...new Set(items.map((item) => item.userId).filter(Boolean))];
  if (!userIds.length) return { sent: 0, failed: 0, removed: 0 };

  const tokens = await TokenModel.findAll({
    where: { user_id: { [Op.in]: userIds } },
    attributes: ['user_id', 'token', 'token_hash', 'platform'],
    raw: true,
  });
  if (!tokens.length) return { sent: 0, failed: 0, removed: 0 };

  const tokensByUser = new Map();
  for (const row of tokens) {
    if (!tokensByUser.has(row.user_id)) tokensByUser.set(row.user_id, []);
    tokensByUser.get(row.user_id).push(row);
  }

  const envelopes = [];
  for (const item of items) {
    const userTokens = tokensByUser.get(item.userId);
    if (!userTokens?.length) continue;
    for (const tokenRow of userTokens) {
      envelopes.push({ tokenHash: tokenRow.token_hash, payload: buildFcmMessage(tokenRow, item) });
    }
  }
  if (!envelopes.length) return { sent: 0, failed: 0, removed: 0 };

  let sent = 0;
  let failed = 0;
  const invalidHashes = new Set();

  for (let i = 0; i < envelopes.length; i += CHUNK_SIZE) {
    const chunk = envelopes.slice(i, i + CHUNK_SIZE);
    try {
      const response = await messaging.sendEach(chunk.map((entry) => entry.payload));
      response.responses.forEach((result, idx) => {
        if (result.success) {
          sent += 1;
        } else {
          failed += 1;
          const code = result.error?.code;
          if (INVALID_TOKEN_CODES.has(code)) {
            invalidHashes.add(chunk[idx].tokenHash);
          }
        }
      });
    } catch (error) {
      failed += chunk.length;
      console.error('[FCM] Batch push failed:', error.message);
    }
  }

  let removed = 0;
  if (invalidHashes.size > 0) {
    removed = await TokenModel.destroy({ where: { token_hash: { [Op.in]: [...invalidHashes] } } });
  }

  return { sent, failed, removed };
}
