import { getSupabaseConfig } from '../config.js';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  buildUpcomingNotifications,
  deduplicateNotifications,
  detectBrowserNotificationSupport,
  normalizeNotificationPreferences,
} from '../domain/notifications.js';

const SHOWN_BROWSER_NOTIFS_KEY = 'samitime.browser_notifs_shown';

async function notificationsRestRequest(
  path,
  { method = 'GET', body = null, headers = {}, session, config = null, fetchImpl = fetch }
) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Supabase no está configurado.');
  }
  if (!session?.access_token) {
    throw new Error('Debes iniciar sesión para gestionar notificaciones.');
  }

  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1${path}`, {
    method,
    headers: {
      apikey: cfg.supabaseAnonKey,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const msg =
      (data && (data.message || data.hint || data.details || data.error)) ||
      `Error Supabase (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  return data;
}

export async function getNotificationPreferences(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return { ...DEFAULT_NOTIFICATION_PREFERENCES };

  const rows = await notificationsRestRequest(
    `/notification_preferences?user_id=eq.${encodeURIComponent(userId)}&select=*`,
    { method: 'GET', session, ...options }
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  return normalizeNotificationPreferences(row);
}

export async function saveNotificationPreferences(session, patch, options = {}) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión requerida.');

  const payload = {
    user_id: userId,
    ...normalizeNotificationPreferences(patch),
  };

  const rows = await notificationsRestRequest('/notification_preferences?on_conflict=user_id', {
    method: 'POST',
    body: payload,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    session,
    ...options,
  });

  const saved = Array.isArray(rows) ? rows[0] || payload : payload;
  return normalizeNotificationPreferences(saved);
}

export async function getMyNotifications(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return [];
  const rows = await notificationsRestRequest(
    `/notifications?user_id=eq.${encodeURIComponent(userId)}&select=*&order=created_at.desc&limit=60`,
    { method: 'GET', session, ...options }
  );
  return deduplicateNotifications(Array.isArray(rows) ? rows : []);
}

export async function insertSelfNotifications(session, items = [], options = {}) {
  const userId = session?.user?.id;
  if (!userId || !Array.isArray(items) || items.length === 0) return [];

  const sanitized = items.map((item) => ({
    ...item,
    user_id: userId,
  }));

  const rows = await notificationsRestRequest('/notifications?on_conflict=user_id,dedupe_key', {
    method: 'POST',
    body: sanitized,
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    session,
    ...options,
  });

  return Array.isArray(rows) ? rows : [];
}

export async function markNotificationRead(session, notificationId, options = {}) {
  const userId = session?.user?.id;
  if (!userId || !notificationId) return null;
  const nowIso = new Date().toISOString();

  const rows = await notificationsRestRequest(
    `/notifications?id=eq.${encodeURIComponent(notificationId)}&user_id=eq.${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: { read_at: nowIso },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    }
  );
  return Array.isArray(rows) ? rows[0] || null : rows;
}

export async function markAllNotificationsRead(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return [];
  const nowIso = new Date().toISOString();

  const rows = await notificationsRestRequest(
    `/notifications?user_id=eq.${encodeURIComponent(userId)}&read_at=is.null`,
    {
      method: 'PATCH',
      body: { read_at: nowIso },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    }
  );
  return Array.isArray(rows) ? rows : [];
}

export async function syncNotificationsWorkspace(
  session,
  {
    householdId = null,
    visits = [],
    school = null,
    pickups = [],
    sportsActivities = [],
    activityExceptions = [],
    todayStr,
  } = {},
  options = {}
) {
  if (!session?.access_token || !session?.user?.id) {
    return {
      items: [],
      preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES },
    };
  }

  const [preferences, existingItems] = await Promise.all([
    getNotificationPreferences(session, options).catch(() => ({ ...DEFAULT_NOTIFICATION_PREFERENCES })),
    getMyNotifications(session, options).catch(() => []),
  ]);

  const existingKeys = new Set(existingItems.map((n) => n.dedupe_key).filter(Boolean));
  const derived = buildUpcomingNotifications({
    userId: session.user.id,
    householdId,
    visits,
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    preferences,
    todayStr,
    existingDedupeKeys: existingKeys,
  });

  let merged = existingItems;
  if (derived.length > 0) {
    const inserted = await insertSelfNotifications(session, derived, options).catch(() => []);
    merged = deduplicateNotifications([...inserted, ...existingItems]);
  }

  return {
    items: merged,
    preferences,
  };
}

function getShownDedupeSet() {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(SHOWN_BROWSER_NOTIFS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.slice(-100) : []);
  } catch {
    return new Set();
  }
}

function markBrowserNotifShown(dedupeKey) {
  if (typeof localStorage === 'undefined' || !dedupeKey) return;
  try {
    const set = getShownDedupeSet();
    set.add(dedupeKey);
    localStorage.setItem(SHOWN_BROWSER_NOTIFS_KEY, JSON.stringify([...set].slice(-100)));
  } catch {
    // Ignore storage error
  }
}

export async function requestBrowserNotificationPermission() {
  const support = detectBrowserNotificationSupport();
  if (!support.hasNotificationApi) {
    return { granted: false, permission: 'unsupported', reason: support.availabilityText };
  }
  const result = await window.Notification.requestPermission();
  return {
    granted: result === 'granted',
    permission: result,
    reason:
      result === 'granted'
        ? 'Avisos del navegador activados para sesiones abiertas.'
        : 'Permiso no concedido. Seguirás recibiendo todas las notificaciones dentro de SamiTime.',
  };
}

export async function dispatchLocalBrowserNotification(notification, preferences) {
  if (!notification || notification.read_at) return false;
  if (!preferences?.browser_notifications_enabled) return false;
  const support = detectBrowserNotificationSupport();
  if (!support.hasNotificationApi || support.permission !== 'granted') return false;

  const dedupeKey = notification.dedupe_key || notification.id;
  const shown = getShownDedupeSet();
  if (shown.has(dedupeKey)) return false;

  markBrowserNotifShown(dedupeKey);

  const title = `SamiTime · ${notification.title}`;
  const opts = {
    body: notification.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: dedupeKey,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, opts);
        return true;
      }
    }
    // Fallback to Notification constructor
    // eslint-disable-next-line no-new
    new window.Notification(title, opts);
    return true;
  } catch {
    return false;
  }
}
