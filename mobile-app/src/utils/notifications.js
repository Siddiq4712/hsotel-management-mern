import moment from 'moment';

export const NOTIFICATION_CACHE_PREFIX = '@hostel/notifications:';
export const MAX_CACHED_NOTIFICATIONS = 50;

const CATEGORY_MAP = {
  fee: { category: 'Billing', icon: 'receipt' },
  rebate: { category: 'Billing', icon: 'receipt' },
  food_order: { category: 'Dining', icon: 'utensils' },
  day_reduction: { category: 'Dining', icon: 'utensils' },
  stock: { category: 'Inventory', icon: 'package' },
  notice: { category: 'Campus', icon: 'bell' },
  welcome: { category: 'Campus', icon: 'bell' },
  complaint: { category: 'Services', icon: 'wrench' },
  room: { category: 'Housing', icon: 'bed' },
  outpass: { category: 'Outpass', icon: 'door' },
  attendance: { category: 'Attendance', icon: 'calendar' },
  suspension: { category: 'Alert', icon: 'alert' },
};

export function getNotificationMeta(type) {
  const key = String(type || '').trim().toLowerCase();
  if (CATEGORY_MAP[key]) return CATEGORY_MAP[key];
  if (!key) return { category: 'General', icon: 'bell' };
  const label = key
    .split('_')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return { category: label || 'General', icon: 'bell' };
}

export function formatNotificationTime(dateInput, nowInput = new Date(), { detailed = false } = {}) {
  if (!dateInput) return '';
  const target = moment(dateInput);
  if (!target.isValid()) return '';
  const now = moment(nowInput);
  const targetDay = target.clone().startOf('day');
  const today = now.clone().startOf('day');
  const diffDays = today.diff(targetDay, 'days');

  if (diffDays === 0) return target.format('h:mm A');
  if (diffDays === 1) return detailed ? `Yesterday · ${target.format('h:mm A')}` : 'Yesterday';
  if (!detailed && diffDays > 1 && diffDays < 7) return `${diffDays} days ago`;
  if (detailed) return target.format('DD MMM YYYY · h:mm A');
  return target.year() === now.year() ? target.format('DD MMM') : target.format('DD MMM YYYY');
}

export function groupNotificationsByDay(items = [], nowInput = new Date()) {
  const todayStart = moment(nowInput).startOf('day');
  const today = [];
  const earlier = [];

  for (const item of items) {
    const created = item?.createdAt ? moment(item.createdAt) : null;
    if (created && created.isValid() && created.isSame(todayStart, 'day')) {
      today.push(item);
    } else {
      earlier.push(item);
    }
  }

  const sections = [];
  if (today.length) {
    sections.push({
      key: 'today',
      title: 'Today',
      unreadCount: today.filter(item => item.status === 'unread').length,
      items: today,
    });
  }
  if (earlier.length) {
    sections.push({
      key: 'earlier',
      title: 'Earlier',
      unreadCount: earlier.filter(item => item.status === 'unread').length,
      items: earlier,
    });
  }
  return sections;
}

export function isNetworkFailure(error) {
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes('cannot reach the server') ||
    message.includes('network error') ||
    message.includes('network request failed') ||
    message.includes('timeout') ||
    message.includes('econn') ||
    message.includes('enotfound') ||
    error?.code === 'ERR_NETWORK' ||
    error?.code === 'ECONNABORTED'
  );
}

export function notificationCacheKey(userId) {
  return `${NOTIFICATION_CACHE_PREFIX}${String(userId)}`;
}

export async function readNotificationCache(storage, userId) {
  if (!storage || !userId) return null;
  try {
    const raw = await storage.getItem(notificationCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.items)) return null;
    const removed = parsed.items.filter(item => item?.type === 'leave');
    const items = parsed.items.filter(item => item?.type !== 'leave');
    const result = {
      items,
      unreadCount: Math.max(0, (Number(parsed.unreadCount) || 0) - removed.filter(item => item.status === 'unread').length),
      total: Math.max(0, (Number(parsed.total) || parsed.items.length) - removed.length),
      latestId: Number(parsed.latestId) || 0,
    };
    if (removed.length) await writeNotificationCache(storage, userId, result);
    return result;
  } catch {
    return null;
  }
}

export async function writeNotificationCache(storage, userId, payload) {
  if (!storage || !userId) return;
  try {
    const items = Array.isArray(payload?.items) ? payload.items.slice(0, MAX_CACHED_NOTIFICATIONS) : [];
    await storage.setItem(
      notificationCacheKey(userId),
      JSON.stringify({
        items,
        unreadCount: Number(payload?.unreadCount) || 0,
        total: Number(payload?.total) || items.length,
        latestId: Number(payload?.latestId) || 0,
        savedAt: Date.now(),
      })
    );
  } catch {
    // Ignore storage write errors so notification browsing stays responsive.
  }
}
