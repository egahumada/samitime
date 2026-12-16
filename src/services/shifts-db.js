import { getSupabaseConfig } from '../config.js';
import { SHIFT_TYPES, isOffShiftType, normalizePatternDays } from '../domain/shifts.js';
import { logAuditEvent } from './supabase-db.js';

async function shiftRestRequest(
  path,
  { method = 'GET', body = null, headers = {}, session, config = null, fetchImpl = fetch }
) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Supabase no está configurado.');
  }
  if (!session?.access_token) {
    throw new Error('Debes iniciar sesión para gestionar tus turnos.');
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

export async function getActiveShiftCycle(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return null;

  const rows = await shiftRestRequest(
    `/shift_cycles?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=*&order=updated_at.desc&limit=1`,
    { method: 'GET', session, ...options }
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function saveShiftCycle(
  session,
  { id = null, householdId = null, name = 'Ciclo 6x2', startDate, patternDays },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');
  if (!startDate) throw new Error('Selecciona la fecha de inicio del ciclo.');

  const normalizedDays = normalizePatternDays(patternDays);

  let savedCycle = null;
  if (id) {
    const rows = await shiftRestRequest(
      `/shift_cycles?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: {
          name: String(name || 'Ciclo 6x2').trim(),
          start_date: startDate,
          pattern_days: normalizedDays,
          household_id: householdId,
        },
        headers: { Prefer: 'return=representation' },
        session,
        ...options,
      }
    );
    savedCycle = Array.isArray(rows) ? rows[0] || null : rows;
  } else {
    const existing = await getActiveShiftCycle(session, options);
    if (existing?.id) {
      return saveShiftCycle(
        session,
        { id: existing.id, householdId, name, startDate, patternDays: normalizedDays },
        options
      );
    }

    const rows = await shiftRestRequest('/shift_cycles', {
      method: 'POST',
      body: {
        user_id: userId,
        household_id: householdId,
        name: String(name || 'Ciclo 6x2').trim(),
        start_date: startDate,
        pattern_days: normalizedDays,
        is_active: true,
        share_with_household: false,
      },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    savedCycle = Array.isArray(rows) ? rows[0] || null : rows;
  }

  await logAuditEvent(
    session,
    {
      householdId,
      action: id ? 'shift_cycle.updated' : 'shift_cycle.created',
      entityType: 'shift_cycle',
      entityId: savedCycle?.id || null,
      metadata: { start_date: startDate },
    },
    options
  ).catch(() => {});

  return savedCycle;
}

export async function getShiftExceptions(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return [];

  const rows = await shiftRestRequest(
    `/shift_exceptions?user_id=eq.${encodeURIComponent(userId)}&select=*&order=exception_date.asc`,
    { method: 'GET', session, ...options }
  );
  return Array.isArray(rows) ? rows : [];
}

export async function upsertShiftException(
  session,
  {
    cycleId,
    householdId = null,
    exceptionDate,
    kind,
    shiftType,
    customLabel = '',
    startTime = '',
    endTime = '',
    notes = '',
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');
  if (!cycleId) throw new Error('Configura primero tu ciclo 6x2 antes de registrar excepciones.');
  if (!exceptionDate) throw new Error('Selecciona la fecha de la excepción.');

  const isOff = isOffShiftType(shiftType) || kind === 'holiday';
  const payload = {
    user_id: userId,
    cycle_id: cycleId,
    exception_date: exceptionDate,
    kind,
    shift_type: shiftType,
    custom_label: shiftType === 'custom' ? String(customLabel || '').trim() : '',
    start_time: isOff ? null : startTime || null,
    end_time: isOff ? null : endTime || null,
    notes: String(notes || '').trim(),
  };

  const rows = await shiftRestRequest('/shift_exceptions?on_conflict=user_id,exception_date', {
    method: 'POST',
    body: payload,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    session,
    ...options,
  });

  const saved = Array.isArray(rows) ? rows[0] || payload : payload;

  await logAuditEvent(
    session,
    {
      householdId,
      action: 'shift_exception.saved',
      entityType: 'shift_exception',
      entityId: saved?.id || null,
      metadata: { exception_date: exceptionDate, kind, shift_type: shiftType },
    },
    options
  ).catch(() => {});

  return saved;
}

export async function deleteShiftException(
  session,
  { exceptionDate, householdId = null },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');

  await shiftRestRequest(
    `/shift_exceptions?user_id=eq.${encodeURIComponent(userId)}&exception_date=eq.${encodeURIComponent(exceptionDate)}`,
    {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
      session,
      ...options,
    }
  );

  await logAuditEvent(
    session,
    {
      householdId,
      action: 'shift_exception.deleted',
      entityType: 'shift_exception',
      metadata: { exception_date: exceptionDate },
    },
    options
  ).catch(() => {});

  return true;
}

export async function getShiftCorrections(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return [];

  const rows = await shiftRestRequest(
    `/shift_corrections?user_id=eq.${encodeURIComponent(userId)}&select=*&order=correction_date.asc`,
    { method: 'GET', session, ...options }
  );
  return Array.isArray(rows) ? rows : [];
}

export async function upsertShiftCorrection(
  session,
  {
    cycleId,
    householdId = null,
    correctionDate,
    shiftType,
    customLabel = '',
    startTime = '',
    endTime = '',
    notes = '',
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');
  if (!cycleId) throw new Error('Configura primero tu ciclo 6×2 antes de corregir turnos.');
  if (!correctionDate) throw new Error('Selecciona la fecha del turno a corregir.');
  if (!shiftType) {
    throw new Error('Selecciona el turno programado correcto.');
  }

  const preset = SHIFT_TYPES[shiftType] || SHIFT_TYPES.morning;
  const resolvedType = SHIFT_TYPES[shiftType] ? shiftType : 'custom';
  const isOff = isOffShiftType(resolvedType);
  const payload = {
    user_id: userId,
    cycle_id: cycleId,
    correction_date: correctionDate,
    shift_type: resolvedType,
    custom_label: resolvedType === 'custom' ? String(customLabel || '').trim() : '',
    start_time: isOff ? '' : String(startTime || preset.defaultStart).trim(),
    end_time: isOff ? '' : String(endTime || preset.defaultEnd).trim(),
    notes: String(notes || '').trim(),
  };

  const rows = await shiftRestRequest('/shift_corrections?on_conflict=user_id,correction_date', {
    method: 'POST',
    body: payload,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    session,
    ...options,
  });

  const saved = Array.isArray(rows) ? rows[0] || payload : payload;

  await logAuditEvent(
    session,
    {
      householdId,
      action: 'shift_correction.saved',
      entityType: 'shift_correction',
      entityId: saved?.id || null,
      metadata: { correction_date: correctionDate, shift_type: payload.shift_type },
    },
    options
  ).catch(() => {});

  return saved;
}

export async function deleteShiftCorrection(
  session,
  { correctionDate, householdId = null },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');

  await shiftRestRequest(
    `/shift_corrections?user_id=eq.${encodeURIComponent(userId)}&correction_date=eq.${encodeURIComponent(correctionDate)}`,
    {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
      session,
      ...options,
    }
  );

  await logAuditEvent(
    session,
    {
      householdId,
      action: 'shift_correction.deleted',
      entityType: 'shift_correction',
      metadata: { correction_date: correctionDate },
    },
    options
  ).catch(() => {});

  return true;
}
