import { getSupabaseConfig } from '../config.js';
import {
  MANUAL_CYCLE_NAME,
  ROTATION_MODES,
  SHIFT_TYPES,
  addDays,
  buildCorrectionsMap,
  buildExceptionsMap,
  computeShiftForDate,
  createDefaultPattern,
  getMonthDates,
  isManualCycle,
  isOffShiftType,
  normalizePatternDays,
  resolveCycleForDate,
  toLocalDateString,
} from '../domain/shifts.js';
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

export async function getShiftCycles(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return [];

  const rows = await shiftRestRequest(
    `/shift_cycles?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=*&order=start_date.asc,updated_at.asc`,
    { method: 'GET', session, ...options }
  );
  return Array.isArray(rows) ? rows : [];
}

export async function getActiveShiftCycle(session, options = {}) {
  const cycles = await getShiftCycles(session, options);
  if (!cycles.length) return null;
  const todayStr = toLocalDateString();
  return resolveCycleForDate(todayStr, cycles) || cycles[cycles.length - 1] || cycles[0];
}

export async function saveShiftCycle(
  session,
  {
    id = null,
    householdId = null,
    name = 'Ciclo 6x2',
    startDate,
    patternDays,
    rotationMode = 'forward',
    preserveHistory = true,
    replaceFutureCycles = false,
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');
  if (!startDate) throw new Error('Selecciona la fecha de inicio del ciclo.');

  const normalizedDays = normalizePatternDays(patternDays);
  const validRotation = ROTATION_MODES[rotationMode] ? rotationMode : 'forward';
  const existingCycles = await getShiftCycles(session, options).catch(() => []);
  const matchingByDate = existingCycles.find((c) => c.start_date === startDate) || null;
  const matchingById = id ? existingCycles.find((c) => c.id === id) || null : null;
  const targetUpdateId =
    matchingByDate?.id ||
    (!preserveHistory && matchingById?.id ? matchingById.id : null) ||
    (existingCycles.length === 1 && matchingById?.start_date === startDate ? matchingById.id : null);

  let savedCycle = null;
  if (targetUpdateId) {
    const rows = await shiftRestRequest(
      `/shift_cycles?id=eq.${encodeURIComponent(targetUpdateId)}&user_id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: {
          name: String(name || 'Ciclo 6x2').trim(),
          start_date: startDate,
          pattern_days: normalizedDays,
          rotation_mode: validRotation,
          household_id: householdId,
        },
        headers: { Prefer: 'return=representation' },
        session,
        ...options,
      }
    );
    savedCycle = Array.isArray(rows) ? rows[0] || null : rows;
  } else {
    const inheritedSharing =
      existingCycles.find((c) => c.shift_sharing_mode)?.shift_sharing_mode || 'full_calendar';
    const rows = await shiftRestRequest('/shift_cycles', {
      method: 'POST',
      body: {
        user_id: userId,
        household_id: householdId,
        name: String(name || 'Ciclo 6x2').trim(),
        start_date: startDate,
        pattern_days: normalizedDays,
        rotation_mode: validRotation,
        is_active: true,
        share_with_household: inheritedSharing !== 'none',
        shift_sharing_mode: inheritedSharing,
      },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    savedCycle = Array.isArray(rows) ? rows[0] || null : rows;
  }

  if (replaceFutureCycles && savedCycle?.id) {
    const futureCycles = existingCycles.filter(
      (c) => c.id !== savedCycle.id && c.start_date > startDate
    );
    for (const fc of futureCycles) {
      await shiftRestRequest(
        `/shift_corrections?user_id=eq.${encodeURIComponent(userId)}&cycle_id=eq.${encodeURIComponent(fc.id)}`,
        {
          method: 'PATCH',
          body: { cycle_id: savedCycle.id },
          session,
          ...options,
        }
      ).catch(() => {});
      await shiftRestRequest(
        `/shift_exceptions?user_id=eq.${encodeURIComponent(userId)}&cycle_id=eq.${encodeURIComponent(fc.id)}`,
        {
          method: 'PATCH',
          body: { cycle_id: savedCycle.id },
          session,
          ...options,
        }
      ).catch(() => {});
      await shiftRestRequest(
        `/shift_cycles?id=eq.${encodeURIComponent(fc.id)}&user_id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
          session,
          ...options,
        }
      );
    }
  }

  await logAuditEvent(
    session,
    {
      householdId,
      action: targetUpdateId ? 'shift_cycle.updated' : 'shift_cycle.created',
      entityType: 'shift_cycle',
      entityId: savedCycle?.id || null,
      metadata: { start_date: startDate, rotation_mode: validRotation },
    },
    options
  ).catch(() => {});

  return savedCycle;
}

export async function deleteShiftCycle(session, { cycleId, householdId = null }, options = {}) {
  const userId = session?.user?.id;
  if (!userId || !cycleId) throw new Error('Tramo inválido.');

  const cycles = await getShiftCycles(session, options);
  const remaining = cycles.filter((c) => c.id !== cycleId);
  if (remaining.length > 0) {
    const fallbackCycleId = remaining[remaining.length - 1].id;
    await shiftRestRequest(
      `/shift_corrections?user_id=eq.${encodeURIComponent(userId)}&cycle_id=eq.${encodeURIComponent(cycleId)}`,
      {
        method: 'PATCH',
        body: { cycle_id: fallbackCycleId },
        session,
        ...options,
      }
    ).catch(() => {});
    await shiftRestRequest(
      `/shift_exceptions?user_id=eq.${encodeURIComponent(userId)}&cycle_id=eq.${encodeURIComponent(cycleId)}`,
      {
        method: 'PATCH',
        body: { cycle_id: fallbackCycleId },
        session,
        ...options,
      }
    ).catch(() => {});
  }

  await shiftRestRequest(
    `/shift_cycles?id=eq.${encodeURIComponent(cycleId)}&user_id=eq.${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      session,
      ...options,
    }
  );

  await logAuditEvent(
    session,
    {
      householdId,
      action: 'shift_cycle.deleted',
      entityType: 'shift_cycle',
      entityId: cycleId,
    },
    options
  ).catch(() => {});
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
  let resolvedCycleId = cycleId;
  if (!resolvedCycleId) {
    const anchor = await ensureManualAnchorCycle(session, { householdId }, options);
    resolvedCycleId = anchor?.id || null;
  }
  if (!resolvedCycleId) throw new Error('Configura primero tus turnos antes de registrar excepciones.');
  if (!exceptionDate) throw new Error('Selecciona la fecha de la excepción.');

  const isOff = isOffShiftType(shiftType) || kind === 'holiday';
  const payload = {
    user_id: userId,
    cycle_id: resolvedCycleId,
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
  let resolvedCycleId = cycleId;
  if (!resolvedCycleId) {
    const anchor = await ensureManualAnchorCycle(session, { householdId }, options);
    resolvedCycleId = anchor?.id || null;
  }
  if (!resolvedCycleId) throw new Error('No se pudo inicializar el registro de turnos.');
  if (!correctionDate) throw new Error('Selecciona la fecha del turno.');
  if (!shiftType) {
    throw new Error('Selecciona el turno programado correcto.');
  }

  const preset = SHIFT_TYPES[shiftType] || SHIFT_TYPES.morning;
  const resolvedType = SHIFT_TYPES[shiftType] ? shiftType : 'custom';
  const isOff = isOffShiftType(resolvedType);
  const payload = {
    user_id: userId,
    cycle_id: resolvedCycleId,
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

const MANUAL_ANCHOR_DATE = '9999-12-31';

export async function ensureManualAnchorCycle(
  session,
  { householdId = null } = {},
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');

  const existingCycles = await getShiftCycles(session, options).catch(() => []);
  const manualCycle = existingCycles.find(isManualCycle) || null;
  if (manualCycle) return manualCycle;

  const inheritedSharing =
    existingCycles.find((c) => c.shift_sharing_mode)?.shift_sharing_mode || 'full_calendar';

  if (existingCycles.length > 0) {
    const primary = existingCycles[0];
    const rows = await shiftRestRequest(
      `/shift_cycles?id=eq.${encodeURIComponent(primary.id)}&user_id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: {
          name: MANUAL_CYCLE_NAME,
          start_date: MANUAL_ANCHOR_DATE,
          rotation_mode: 'none',
          pattern_days: createDefaultPattern('off'),
          household_id: householdId ?? primary.household_id ?? null,
        },
        headers: { Prefer: 'return=representation' },
        session,
        ...options,
      }
    );
    const updated = Array.isArray(rows) ? rows[0] || primary : rows || primary;
    for (const extra of existingCycles.slice(1)) {
      await shiftRestRequest(
        `/shift_corrections?user_id=eq.${encodeURIComponent(userId)}&cycle_id=eq.${encodeURIComponent(extra.id)}`,
        { method: 'PATCH', body: { cycle_id: updated.id }, session, ...options }
      ).catch(() => {});
      await shiftRestRequest(
        `/shift_exceptions?user_id=eq.${encodeURIComponent(userId)}&cycle_id=eq.${encodeURIComponent(extra.id)}`,
        { method: 'PATCH', body: { cycle_id: updated.id }, session, ...options }
      ).catch(() => {});
      await shiftRestRequest(
        `/shift_cycles?id=eq.${encodeURIComponent(extra.id)}&user_id=eq.${encodeURIComponent(userId)}`,
        { method: 'DELETE', session, ...options }
      ).catch(() => {});
    }
    return updated;
  }

  const rows = await shiftRestRequest('/shift_cycles', {
    method: 'POST',
    body: {
      user_id: userId,
      household_id: householdId,
      name: MANUAL_CYCLE_NAME,
      start_date: MANUAL_ANCHOR_DATE,
      pattern_days: createDefaultPattern('off'),
      rotation_mode: 'none',
      is_active: true,
      share_with_household: inheritedSharing !== 'none',
      shift_sharing_mode: inheritedSharing,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || null : rows;
}

function buildCorrectionPayload(userId, cycleId, entry) {
  const rawType = entry?.shiftType || entry?.shift_type || 'morning';
  const resolvedType = SHIFT_TYPES[rawType] ? rawType : 'custom';
  const preset = SHIFT_TYPES[resolvedType] || SHIFT_TYPES.morning;
  const isOff = isOffShiftType(resolvedType);
  return {
    user_id: userId,
    cycle_id: cycleId,
    correction_date: entry.date || entry.correction_date,
    shift_type: resolvedType,
    custom_label: resolvedType === 'custom' ? String(entry.customLabel || entry.label || '').trim() || 'Turno especial' : '',
    start_time: isOff ? '' : String(entry.startTime || entry.start_time || preset.defaultStart).trim(),
    end_time: isOff ? '' : String(entry.endTime || entry.end_time || preset.defaultEnd).trim(),
    notes: String(entry.notes || '').trim(),
  };
}

export async function saveMonthManualShifts(
  session,
  { householdId = null, year, month, entries = [], clearDates = [] },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');
  const anchorCycle = await ensureManualAnchorCycle(session, { householdId }, options);
  if (!anchorCycle?.id) throw new Error('No se pudo inicializar el registro de turnos.');

  const monthDates = getMonthDates(year, month);
  const entryMap = new Map();
  for (const e of entries || []) {
    if (e?.date) entryMap.set(e.date, e);
  }

  const explicitClearSet = new Set(clearDates || []);
  for (const d of monthDates) {
    if (!entryMap.has(d)) {
      explicitClearSet.add(d);
    }
  }
  const datesToClear = [...explicitClearSet];

  if (datesToClear.length > 0) {
    const inList = datesToClear.map((d) => encodeURIComponent(d)).join(',');
    await shiftRestRequest(
      `/shift_corrections?user_id=eq.${encodeURIComponent(userId)}&correction_date=in.(${inList})`,
      {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
        session,
        ...options,
      }
    );
  }

  const payloads = [...entryMap.values()].map((e) => buildCorrectionPayload(userId, anchorCycle.id, e));
  let savedRows = [];
  if (payloads.length > 0) {
    const rows = await shiftRestRequest('/shift_corrections?on_conflict=user_id,correction_date', {
      method: 'POST',
      body: payloads,
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      session,
      ...options,
    });
    savedRows = Array.isArray(rows) ? rows : [];
  }

  await logAuditEvent(
    session,
    {
      householdId,
      action: 'shift_month.saved',
      entityType: 'shift_cycle',
      entityId: anchorCycle.id,
      metadata: { year, month, assigned_count: payloads.length },
    },
    options
  ).catch(() => {});

  return {
    cycle: anchorCycle,
    savedRows,
  };
}

/**
 * Convierte un ciclo 6x2 automático heredado a modo "Manual mes a mes" conservando
 * únicamente los turnos ya proyectados del mes actual (para no perder datos visibles)
 * y dejando todos los meses posteriores completamente en blanco.
 */
export async function migrateLegacyCycleToManualMode(
  session,
  {
    householdId = null,
    todayStr = toLocalDateString(),
    cycles = [],
    corrections = [],
    exceptions = [],
  } = {},
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !Array.isArray(cycles) || cycles.length === 0) return null;
  if (cycles.every(isManualCycle)) return null;

  const [y, m] = todayStr.split('-').map(Number);
  const currentMonthDates = getMonthDates(y, m);
  // Also include the visible leading week of the current month grid (up to 6 days prior)
  const leadingStart = addDays(currentMonthDates[0], -6);
  const datesToPreserve = [];
  for (let i = 0; i < 6; i += 1) {
    datesToPreserve.push(addDays(leadingStart, i));
  }
  datesToPreserve.push(...currentMonthDates);

  const corrMap = buildCorrectionsMap(corrections);
  const exMap = buildExceptionsMap(exceptions);
  const materialized = [];

  for (const d of datesToPreserve) {
    if (corrMap.has(d)) continue; // Already explicitly stored in shift_corrections
    const computed = computeShiftForDate(d, cycles, exMap, corrMap);
    if (!computed) continue;
    const base = computed.base || computed.cycleBase;
    if (!base) continue;
    materialized.push({
      date: d,
      shiftType: base.shiftType,
      customLabel: base.shiftType === 'custom' ? base.label : '',
      startTime: base.startTime || '',
      endTime: base.endTime || '',
      notes: base.notes || '',
    });
  }

  const anchorCycle = await ensureManualAnchorCycle(session, { householdId }, options);
  if (materialized.length > 0 && anchorCycle?.id) {
    const payloads = materialized.map((e) => buildCorrectionPayload(userId, anchorCycle.id, e));
    await shiftRestRequest('/shift_corrections?on_conflict=user_id,correction_date', {
      method: 'POST',
      body: payloads,
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      session,
      ...options,
    });
  }

  const [freshCycles, freshCorrections] = await Promise.all([
    getShiftCycles(session, options),
    getShiftCorrections(session, options),
  ]);
  return {
    cycles: freshCycles,
    corrections: freshCorrections,
    anchorCycle: freshCycles.find(isManualCycle) || anchorCycle,
  };
}
