import { getSupabaseConfig } from '../config.js';
import { addDays, toLocalDateString, validateTimePair } from '../domain/shifts.js';
import { normalizeWeeklySchedule } from '../domain/activities.js';
import { logAuditEvent } from './supabase-db.js';

async function activitiesRestRequest(
  path,
  { method = 'GET', body = null, headers = {}, session, config = null, fetchImpl = fetch }
) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Supabase no está configurado.');
  }
  if (!session?.access_token) {
    throw new Error('Debes iniciar sesión para acceder a Colegio y Fútbol.');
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

export async function getActivitiesWorkspaceData(session, { householdId = null, ...options } = {}) {
  const userId = session?.user?.id;
  if (!userId) {
    return { school: null, pickups: [], sportsActivities: [], activityExceptions: [] };
  }

  const hhFilter = householdId ? `household_id=eq.${encodeURIComponent(householdId)}&` : '';
  const [schools, pickups, sportsActivities, activityExceptions] = await Promise.all([
    activitiesRestRequest(`/schools?${hhFilter}select=*&limit=1`, { method: 'GET', session, ...options }),
    activitiesRestRequest(`/school_pickups?${hhFilter}select=*&order=pickup_date.asc`, {
      method: 'GET',
      session,
      ...options,
    }),
    activitiesRestRequest(`/sports_activities?${hhFilter}select=*&order=activity_date.asc,start_time.asc`, {
      method: 'GET',
      session,
      ...options,
    }),
    activitiesRestRequest(`/activity_exceptions?${hhFilter}select=*&order=exception_date.asc`, {
      method: 'GET',
      session,
      ...options,
    }),
  ]);

  return {
    school: Array.isArray(schools) ? schools[0] || null : null,
    pickups: Array.isArray(pickups) ? pickups : [],
    sportsActivities: Array.isArray(sportsActivities) ? sportsActivities : [],
    activityExceptions: Array.isArray(activityExceptions) ? activityExceptions : [],
  };
}

export async function saveSchoolConfig(
  session,
  { householdId, name, address = '', notes = '', weeklySchedule },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !householdId) throw new Error('Falta sesión u hogar activo.');
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Ingresa el nombre del colegio.');

  const cleanSchedule = normalizeWeeklySchedule(weeklySchedule);

  const rows = await activitiesRestRequest('/schools?on_conflict=household_id', {
    method: 'POST',
    body: {
      household_id: householdId,
      created_by: userId,
      name: cleanName,
      address: String(address || '').trim(),
      notes: String(notes || '').trim(),
      weekly_schedule: cleanSchedule,
    },
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    session,
    ...options,
  });

  const saved = Array.isArray(rows) ? rows[0] : rows;
  await logAuditEvent(
    session,
    {
      householdId,
      action: 'school.saved',
      entityType: 'school',
      entityId: saved?.id || null,
    },
    options
  ).catch(() => {});

  return saved;
}

export async function saveSchoolPickup(
  session,
  {
    id = null,
    householdId,
    pickupDate,
    isRecurring = false,
    recurrenceWeekday = null,
    pickupTime,
    pickupBy,
    pickupPlace = 'Colegio',
    destination = '',
    linkedVisitId = null,
    notes = '',
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !householdId) throw new Error('Falta sesión u hogar activo.');
  if (!pickupDate) throw new Error('Selecciona la fecha del retiro.');
  if (!pickupTime) throw new Error('Selecciona la hora de retiro.');
  const cleanBy = String(pickupBy || '').trim();
  if (!cleanBy) throw new Error('Indica quién retira a Samuel.');

  const payload = {
    household_id: householdId,
    pickup_date: pickupDate,
    is_recurring: Boolean(isRecurring),
    recurrence_weekday: isRecurring ? Number(recurrenceWeekday) : null,
    pickup_time: pickupTime,
    pickup_by: cleanBy,
    pickup_place: String(pickupPlace || 'Colegio').trim(),
    destination: String(destination || '').trim(),
    linked_visit_id: linkedVisitId || null,
    coordination_status: linkedVisitId ? 'linked_to_visit' : 'pending_coordination',
    notes: String(notes || '').trim(),
  };

  let saved;
  if (id) {
    const rows = await activitiesRestRequest(`/school_pickups?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    saved = Array.isArray(rows) ? rows[0] : rows;
  } else {
    const rows = await activitiesRestRequest('/school_pickups', {
      method: 'POST',
      body: { ...payload, created_by: userId },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    saved = Array.isArray(rows) ? rows[0] : rows;
  }

  return saved;
}

export async function suspendSchoolPickup(
  session,
  { pickup, cutoffDate = toLocalDateString() },
  options = {}
) {
  if (!pickup?.id) throw new Error('Retiro inválido.');
  const untilDate = addDays(cutoffDate, -1);
  const rows = await activitiesRestRequest(`/school_pickups?id=eq.${encodeURIComponent(pickup.id)}`, {
    method: 'PATCH',
    body: {
      coordination_status: 'suspended',
      recurrence_until: pickup.is_recurring ? untilDate : pickup.recurrence_until || untilDate,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || pickup : pickup;
}

export async function saveSportsActivity(
  session,
  {
    existing = null,
    householdId,
    activityType = 'training',
    title,
    activityDate,
    startTime,
    endTime,
    location = '',
    teamCategory = '',
    notes = '',
    isRecurring = false,
    recurrenceWeekday = null,
    effectiveFrom = toLocalDateString(),
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !householdId) throw new Error('Falta sesión u hogar activo.');
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Ingresa un título para la actividad.');
  if (!activityDate) throw new Error('Selecciona una fecha.');
  const check = validateTimePair(startTime, endTime);
  if (!check.valid) throw new Error(check.reason);

  // Si se modifica un entrenamiento recurrente desde una fecha de corte, preservar el historial pasado
  if (existing?.id && existing.is_recurring && existing.activity_date < effectiveFrom) {
    const untilYesterday = addDays(effectiveFrom, -1);
    await activitiesRestRequest(`/sports_activities?id=eq.${encodeURIComponent(existing.id)}`, {
      method: 'PATCH',
      body: {
        recurrence_status: 'ended',
        effective_until: untilYesterday,
      },
      headers: { Prefer: 'return=minimal' },
      session,
      ...options,
    });

    const rows = await activitiesRestRequest('/sports_activities', {
      method: 'POST',
      body: {
        household_id: householdId,
        created_by: userId,
        activity_type: activityType,
        title: cleanTitle,
        activity_date: effectiveFrom,
        start_time: startTime,
        end_time: endTime,
        location: String(location || '').trim(),
        team_category: String(teamCategory || '').trim(),
        notes: String(notes || '').trim(),
        is_recurring: Boolean(isRecurring),
        recurrence_weekday: isRecurring ? Number(recurrenceWeekday) : null,
        recurrence_status: 'active',
        parent_rule_id: existing.id,
      },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    return Array.isArray(rows) ? rows[0] : rows;
  }

  const payload = {
    household_id: householdId,
    activity_type: activityType,
    title: cleanTitle,
    activity_date: activityDate,
    start_time: startTime,
    end_time: endTime,
    location: String(location || '').trim(),
    team_category: String(teamCategory || '').trim(),
    notes: String(notes || '').trim(),
    is_recurring: Boolean(isRecurring),
    recurrence_weekday: isRecurring ? Number(recurrenceWeekday) : null,
    recurrence_status: 'active',
  };

  if (existing?.id) {
    const rows = await activitiesRestRequest(`/sports_activities?id=eq.${encodeURIComponent(existing.id)}`, {
      method: 'PATCH',
      body: payload,
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    return Array.isArray(rows) ? rows[0] : rows;
  }

  const rows = await activitiesRestRequest('/sports_activities', {
    method: 'POST',
    body: { ...payload, created_by: userId },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] : rows;
}

export async function suspendSportsActivity(
  session,
  { activity, cutoffDate = toLocalDateString() },
  options = {}
) {
  if (!activity?.id) throw new Error('Actividad inválida.');
  const untilYesterday = addDays(cutoffDate, -1);
  const rows = await activitiesRestRequest(`/sports_activities?id=eq.${encodeURIComponent(activity.id)}`, {
    method: 'PATCH',
    body: {
      recurrence_status: 'suspended',
      effective_until: activity.is_recurring ? untilYesterday : untilYesterday,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || activity : activity;
}

export async function upsertActivityException(
  session,
  {
    householdId,
    targetKind,
    targetId,
    exceptionDate,
    action = 'modified',
    overrideStartTime = null,
    overrideEndTime = null,
    overrideLocation = null,
    overridePickupBy = null,
    notes = '',
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !householdId || !targetId) throw new Error('Datos incompletos para excepción.');
  if (!exceptionDate) throw new Error('Selecciona la fecha de la excepción.');

  const rows = await activitiesRestRequest(
    '/activity_exceptions?on_conflict=target_kind,target_id,exception_date',
    {
      method: 'POST',
      body: {
        household_id: householdId,
        created_by: userId,
        target_kind: targetKind,
        target_id: targetId,
        exception_date: exceptionDate,
        action,
        override_start_time: action === 'cancelled' ? null : overrideStartTime || null,
        override_end_time: action === 'cancelled' ? null : overrideEndTime || null,
        override_location: action === 'cancelled' ? null : overrideLocation || null,
        override_pickup_by: action === 'cancelled' ? null : overridePickupBy || null,
        notes: String(notes || '').trim(),
      },
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      session,
      ...options,
    }
  );
  return Array.isArray(rows) ? rows[0] : rows;
}

export async function deleteActivityException(
  session,
  { targetKind, targetId, exceptionDate },
  options = {}
) {
  await activitiesRestRequest(
    `/activity_exceptions?target_kind=eq.${encodeURIComponent(targetKind)}&target_id=eq.${encodeURIComponent(targetId)}&exception_date=eq.${encodeURIComponent(exceptionDate)}`,
    {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
      session,
      ...options,
    }
  );
  return true;
}
