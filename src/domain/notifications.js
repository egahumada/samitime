import { expandActivitiesForDates } from './activities.js';
import { addDays, formatDateShort, toLocalDateString } from './shifts.js';
import { formatVisitDateRange, formatVisitTimeWindow, resolveVisitEndDate } from './visits.js';

export const NOTIFICATION_CATEGORIES = [
  {
    id: 'new_proposal',
    label: 'Nuevas propuestas de visita',
    desc: 'Cuando la otra persona envía una nueva propuesta de visita.',
  },
  {
    id: 'proposal_response',
    label: 'Respuestas a propuestas',
    desc: 'Cuando responden o rechazan una propuesta enviada.',
  },
  {
    id: 'change_request',
    label: 'Solicitudes de cambio',
    desc: 'Cuando proponen cambiar horario, fecha o lugar de una visita.',
  },
  {
    id: 'visit_confirmed',
    label: 'Confirmaciones de visita',
    desc: 'Cuando una visita queda confirmada digitalmente o por acuerdo externo.',
  },
  {
    id: 'visit_cancelled',
    label: 'Cancelaciones de visita',
    desc: 'Cuando se cancela una visita programada.',
  },
  {
    id: 'upcoming_visit',
    label: 'Próxima visita confirmada',
    desc: 'Recordatorio de visitas confirmadas para hoy o mañana.',
  },
  {
    id: 'relevant_activity',
    label: 'Actividades escolares o deportivas relevantes',
    desc: 'Partidos próximos, retiros escolares o advertencias de cruce de horario.',
  },
];

export const DEFAULT_NOTIFICATION_PREFERENCES = {
  new_proposal: true,
  proposal_response: true,
  change_request: true,
  visit_confirmed: true,
  visit_cancelled: true,
  upcoming_visit: true,
  relevant_activity: true,
  browser_notifications_enabled: false,
};

export function normalizeNotificationPreferences(raw = null) {
  const out = { ...DEFAULT_NOTIFICATION_PREFERENCES };
  if (!raw || typeof raw !== 'object') return out;
  for (const cat of NOTIFICATION_CATEGORIES) {
    if (typeof raw[cat.id] === 'boolean') {
      out[cat.id] = raw[cat.id];
    }
  }
  if (typeof raw.browser_notifications_enabled === 'boolean') {
    out.browser_notifications_enabled = raw.browser_notifications_enabled;
  }
  return out;
}

export function getNotificationCategoryLabel(category) {
  return NOTIFICATION_CATEGORIES.find((c) => c.id === category)?.label || 'Aviso SamiTime';
}

export function deduplicateNotifications(list = []) {
  const byDedupe = new Map();
  for (const item of list || []) {
    if (!item) continue;
    const key = item.dedupe_key || item.id;
    if (!key) continue;
    if (!byDedupe.has(key)) {
      byDedupe.set(key, item);
    }
  }
  return [...byDedupe.values()].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );
}

/**
 * Construye recordatorios locales/derivados sin duplicados ni información privada de turnos.
 */
export function buildUpcomingNotifications({
  userId,
  householdId = null,
  visits = [],
  school = null,
  pickups = [],
  sportsActivities = [],
  activityExceptions = [],
  preferences = DEFAULT_NOTIFICATION_PREFERENCES,
  todayStr = toLocalDateString(),
  existingDedupeKeys = new Set(),
} = {}) {
  if (!userId) return [];
  const prefs = normalizeNotificationPreferences(preferences);
  const tomorrowStr = addDays(todayStr, 1);
  const targetDates = [todayStr, tomorrowStr];
  const created = [];

  if (prefs.upcoming_visit) {
    for (const v of visits || []) {
      if (v?.status !== 'confirmed') continue;
      const endDate = resolveVisitEndDate(v);
      const hitsToday = v.visit_date <= todayStr && endDate >= todayStr;
      const hitsTomorrow = v.visit_date <= tomorrowStr && endDate >= tomorrowStr;
      if (!hitsToday && !hitsTomorrow) continue;
      const dedupeKey = `upcoming_visit:${v.id}:${v.visit_date}`;
      if (existingDedupeKeys.has(dedupeKey)) continue;

      const isToday = hitsToday;
      const timeWindow = formatVisitTimeWindow(v.start_time, v.end_time, v.visit_date, endDate);
      created.push({
        user_id: userId,
        household_id: v.household_id || householdId,
        category: 'upcoming_visit',
        title: isToday ? 'Visita confirmada hoy' : 'Próxima visita confirmada mañana',
        body: `${formatVisitDateRange(v.visit_date, endDate, formatDateShort)} (${timeWindow}) · Retiro: ${v.pickup_place} (${v.pickup_by}).`,
        event_date: v.visit_date,
        event_time: timeWindow,
        target_route: 'visitas',
        entity_type: 'visit',
        entity_id: v.id,
        dedupe_key: dedupeKey,
        metadata: { visit_id: v.id },
      });
    }
  }

  if (prefs.relevant_activity) {
    const expanded = expandActivitiesForDates({
      dates: targetDates,
      school,
      pickups,
      sportsActivities,
      activityExceptions,
      visits,
    });

    for (const act of expanded) {
      const isRelevant =
        act.activity_type === 'match' ||
        act.activity_type === 'special' ||
        act.activity_type === 'school_pickup' ||
        act.activity_type === 'school_work' ||
        act.activity_type === 'parent_meeting' ||
        act.activity_type === 'study' ||
        act.activity_type === 'school_event' ||
        Boolean(act.conflictWarning);

      if (!isRelevant) continue;
      const dedupeKey = `relevant_activity:${act.id}${act.conflictWarning ? ':conflict' : ''}`;
      if (existingDedupeKeys.has(dedupeKey)) continue;

      const isToday = act.activity_date === todayStr;
      const whenLabel = isToday ? 'hoy' : 'mañana';
      const timeText =
        act.start_time && act.end_time && act.start_time !== act.end_time
          ? `${act.start_time}–${act.end_time}`
          : act.start_time || '';

      created.push({
        user_id: userId,
        household_id: householdId,
        category: 'relevant_activity',
        title: act.conflictWarning
          ? `Conflicto detectado: ${act.title}`
          : `${act.title} (${whenLabel})`,
        body: act.conflictWarning
          ? `${formatDateShort(act.activity_date)} · ${act.conflictWarning}`
          : `${formatDateShort(act.activity_date)}${timeText ? ` · ${timeText}` : ''}${
              act.location ? ` · ${act.location}` : ''
            }`,
        event_date: act.activity_date,
        event_time: timeText,
        target_route: act.conflictWarning ? 'calendario' : 'actividades',
        entity_type: act.targetKind || 'activity',
        entity_id: act.sourceEntityId || null,
        dedupe_key: dedupeKey,
        metadata: { activity_type: act.activity_type },
      });
    }
  }

  return created;
}

export function detectBrowserNotificationSupport({
  windowObj = typeof window !== 'undefined' ? window : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  const ua = navigatorObj?.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isStandalone = Boolean(
    windowObj?.matchMedia?.('(display-mode: standalone)')?.matches ||
      navigatorObj?.standalone === true
  );

  const hasNotificationApi = Boolean(windowObj && 'Notification' in windowObj);
  const permission = hasNotificationApi ? windowObj.Notification.permission : 'unsupported';

  let availabilityText =
    'Las notificaciones internas dentro de SamiTime están activas en todos los dispositivos.';
  if (!hasNotificationApi && isIOS && !isStandalone) {
    availabilityText =
      'En iPhone Safari web no existen notificaciones del navegador; usa las notificaciones internas de SamiTime o instala la PWA en Pantalla de inicio (iOS 16.4+).';
  } else if (!hasNotificationApi) {
    availabilityText =
      'Este navegador no admite avisos nativos; recibirás todas las alertas dentro de SamiTime.';
  } else if (permission === 'denied') {
    availabilityText =
      'Los avisos del navegador están bloqueados en este dispositivo. Puedes seguir viendo todos los avisos en la bandeja interna de SamiTime.';
  }

  return {
    hasNotificationApi,
    permission,
    isIOS,
    isAndroid,
    isStandalone,
    webPushConfigured: false,
    availabilityText,
  };
}
