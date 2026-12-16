export const SHIFT_TYPES = {
  morning: { id: 'morning', label: 'Mañana', defaultStart: '07:00', defaultEnd: '15:00', isOff: false },
  afternoon: { id: 'afternoon', label: 'Tarde', defaultStart: '15:00', defaultEnd: '23:00', isOff: false },
  night: { id: 'night', label: 'Noche', defaultStart: '23:00', defaultEnd: '07:00', isOff: false },
  off: { id: 'off', label: 'Libre', defaultStart: '', defaultEnd: '', isOff: true },
  holiday: { id: 'holiday', label: 'Feriado', defaultStart: '', defaultEnd: '', isOff: true },
  custom: { id: 'custom', label: 'Otro', defaultStart: '08:00', defaultEnd: '17:00', isOff: false },
};

export function isOffShiftType(shiftType) {
  return shiftType === 'off' || shiftType === 'holiday';
}

export const EXCEPTION_KINDS = {
  replacement: { id: 'replacement', label: 'Reemplazo de compañero', isOff: false },
  operational: { id: 'operational', label: 'Cambio operacional', isOff: false },
  force_majeure: { id: 'force_majeure', label: 'Fuerza mayor', isOff: false },
  schedule_change: { id: 'schedule_change', label: 'Cambio extraordinario de horario', isOff: false },
  shift_change: { id: 'shift_change', label: 'Cambio extraordinario de turno', isOff: false },
  off: { id: 'off', label: 'Día libre extraordinario', isOff: true },
  extra_work: { id: 'extra_work', label: 'Día adicional de trabajo', isOff: false },
  vacation: { id: 'vacation', label: 'Vacaciones', isOff: true },
  permit: { id: 'permit', label: 'Permiso', isOff: true },
  holiday: { id: 'holiday', label: 'Feriado', isOff: true },
};

const WEEKDAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MONTHS_LONG = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export const CHILE_TIMEZONE = 'America/Santiago';

export function toLocalDateString(date = new Date()) {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: CHILE_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback to local runtime timezone
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateParts(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, utc };
}

export function addDays(dateStr, deltaDays) {
  const parsed = parseDateParts(dateStr);
  if (!parsed) throw new Error(`Fecha inválida: ${dateStr}`);
  const d = new Date(parsed.utc + deltaDays * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function diffCalendarDays(targetStr, baseStr) {
  const target = parseDateParts(targetStr);
  const base = parseDateParts(baseStr);
  if (!target || !base) throw new Error('Fechas inválidas para cálculo de ciclo.');
  return Math.round((target.utc - base.utc) / 86400000);
}

export function formatDateShort(dateStr) {
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr;
  const d = new Date(parsed.utc);
  const wd = WEEKDAYS_SHORT[d.getUTCDay()];
  const mon = MONTHS_SHORT[parsed.month - 1];
  return `${wd} ${parsed.day} ${mon}`;
}

export function formatDateLong(dateStr) {
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr;
  const d = new Date(parsed.utc);
  const wd = WEEKDAYS_SHORT[d.getUTCDay()];
  const mon = MONTHS_LONG[parsed.month - 1];
  return `${wd} ${parsed.day} de ${mon} ${parsed.year}`;
}

export function formatMonthTitle(year, month1to12) {
  return `${MONTHS_LONG[month1to12 - 1]} ${year}`;
}

export function isValidTimeHHMM(val) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(val || '').trim());
}

export function isOvernightShift(startTime, endTime) {
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) return false;
  return endTime < startTime;
}

export function validateTimePair(startTime, endTime) {
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    return { valid: false, reason: 'Ingresa horas válidas en formato HH:MM.' };
  }
  if (startTime === endTime) {
    return { valid: false, reason: 'La hora de término no puede ser igual a la hora de inicio.' };
  }
  return {
    valid: true,
    crossesMidnight: endTime < startTime,
  };
}

export function formatTimeRange(startTime, endTime, shiftType = '') {
  if (isOffShiftType(shiftType) || !startTime || !endTime) return '—';
  const suffix = isOvernightShift(startTime, endTime) ? ' (+1 día)' : '';
  return `${startTime}–${endTime}${suffix}`;
}

export function createDefaultPattern(firstDayType = 'morning') {
  const preset = SHIFT_TYPES[firstDayType] || SHIFT_TYPES.morning;
  return Array.from({ length: 6 }, (_, i) => {
    if (i < 2) {
      return {
        dayIndex: i + 1,
        shiftType: preset.id,
        label: preset.label,
        startTime: preset.defaultStart,
        endTime: preset.defaultEnd,
      };
    }
    if (i < 4) {
      return {
        dayIndex: i + 1,
        shiftType: 'afternoon',
        label: SHIFT_TYPES.afternoon.label,
        startTime: SHIFT_TYPES.afternoon.defaultStart,
        endTime: SHIFT_TYPES.afternoon.defaultEnd,
      };
    }
    return {
      dayIndex: i + 1,
      shiftType: 'night',
      label: SHIFT_TYPES.night.label,
      startTime: SHIFT_TYPES.night.defaultStart,
      endTime: SHIFT_TYPES.night.defaultEnd,
    };
  });
}

export function normalizePatternDays(days) {
  if (!Array.isArray(days) || days.length !== 6) {
    throw new Error('El ciclo 6x2 debe incluir exactamente 6 días laborales configurados.');
  }

  return days.map((item, idx) => {
    const rawType = item?.shiftType || item?.shift_type || 'morning';
    const shiftType = SHIFT_TYPES[rawType] ? rawType : 'custom';
    const preset = SHIFT_TYPES[shiftType];
    if (isOffShiftType(shiftType)) {
      return {
        dayIndex: idx + 1,
        shiftType,
        label: preset.label,
        startTime: '',
        endTime: '',
      };
    }
    const startTime = String(item?.startTime || item?.start_time || preset.defaultStart).trim();
    const endTime = String(item?.endTime || item?.end_time || preset.defaultEnd).trim();
    const check = validateTimePair(startTime, endTime);
    if (!check.valid) {
      throw new Error(`Día ${idx + 1}: ${check.reason}`);
    }
    const label =
      shiftType === 'custom'
        ? String(item?.label || '').trim() || 'Turno especial'
        : preset.label;

    return {
      dayIndex: idx + 1,
      shiftType,
      label,
      startTime,
      endTime,
    };
  });
}

export function buildExceptionsMap(exceptions = []) {
  const map = new Map();
  for (const ex of exceptions || []) {
    if (ex?.exception_date) {
      map.set(ex.exception_date, ex);
    }
  }
  return map;
}

export function buildCorrectionsMap(corrections = []) {
  const map = new Map();
  for (const corr of corrections || []) {
    if (corr?.correction_date) {
      map.set(corr.correction_date, corr);
    }
  }
  return map;
}

function normalizeCorrectionScheduled(corr) {
  const shiftType = SHIFT_TYPES[corr.shift_type] ? corr.shift_type : 'custom';
  const preset = SHIFT_TYPES[shiftType] || SHIFT_TYPES.morning;
  const isOff = isOffShiftType(shiftType);
  const startTime = isOff ? '' : corr.start_time || preset.defaultStart;
  const endTime = isOff ? '' : corr.end_time || preset.defaultEnd;
  const label =
    shiftType === 'custom'
      ? String(corr.custom_label || '').trim() || 'Turno especial'
      : preset.label;

  return {
    shiftType,
    label,
    startTime,
    endTime,
    crossesMidnight: !isOff && isOvernightShift(startTime, endTime),
    notes: corr.notes || '',
  };
}

function normalizeExceptionEffective(ex) {
  const kindMeta = EXCEPTION_KINDS[ex.kind] || EXCEPTION_KINDS.shift_change;
  const shiftType = ex.kind === 'holiday' ? 'holiday' : ex.shift_type || (kindMeta.isOff ? 'off' : 'custom');
  const isOff = isOffShiftType(shiftType) || Boolean(kindMeta.isOff);

  let label = 'Libre';
  if (ex.kind === 'vacation') label = 'Vacaciones';
  else if (ex.kind === 'permit') label = 'Permiso';
  else if (ex.kind === 'holiday' || shiftType === 'holiday') label = 'Feriado';
  else if (isOff) label = 'Libre';
  else if (shiftType === 'custom') label = String(ex.custom_label || '').trim() || 'Turno especial';
  else label = SHIFT_TYPES[shiftType]?.label || 'Turno';

  const startTime = isOff ? '' : ex.start_time || '';
  const endTime = isOff ? '' : ex.end_time || '';

  return {
    shiftType: isOff ? (ex.kind === 'holiday' || shiftType === 'holiday' ? 'holiday' : 'off') : shiftType,
    label,
    startTime,
    endTime,
    crossesMidnight: !isOff && isOvernightShift(startTime, endTime),
    exceptionKind: ex.kind,
    exceptionKindLabel: kindMeta.label,
    notes: ex.notes || '',
  };
}

export function computeShiftForDate(dateStr, cycle, exceptionsMap = null, correctionsMap = null) {
  if (!cycle?.start_date || !Array.isArray(cycle.pattern_days) || cycle.pattern_days.length !== 6) {
    return null;
  }

  const diff = diffCalendarDays(dateStr, cycle.start_date);
  const cycleDay = (((diff % 8) + 8) % 8) + 1; // 1..8 works forward and backward
  const cycleNumber = Math.floor(diff / 8) + 1;

  const baseRaw =
    cycleDay <= 6
      ? cycle.pattern_days[cycleDay - 1]
      : {
          dayIndex: cycleDay,
          shiftType: 'off',
          label: 'Libre',
          startTime: '',
          endTime: '',
        };

  const baseIsOff = isOffShiftType(baseRaw.shiftType);
  const cycleBase = {
    shiftType: baseRaw.shiftType || 'off',
    label:
      baseRaw.shiftType === 'off'
        ? 'Libre'
        : baseRaw.shiftType === 'holiday'
        ? 'Feriado'
        : baseRaw.label || SHIFT_TYPES[baseRaw.shiftType]?.label || 'Turno',
    startTime: baseIsOff ? '' : baseRaw.startTime || '',
    endTime: baseIsOff ? '' : baseRaw.endTime || '',
    crossesMidnight:
      !baseIsOff && isOvernightShift(baseRaw.startTime, baseRaw.endTime),
  };

  const correction = correctionsMap?.get(dateStr) || null;
  const base = correction ? normalizeCorrectionScheduled(correction) : cycleBase;
  const exception = exceptionsMap?.get(dateStr) || null;
  const effective = exception ? normalizeExceptionEffective(exception) : base;

  return {
    date: dateStr,
    cycleDay,
    cycleNumber,
    isWorkDay: !isOffShiftType(effective.shiftType),
    hasCorrection: Boolean(correction),
    hasException: Boolean(exception),
    cycleBase,
    base,
    effective,
    correction,
    exception,
  };
}

export function getShiftsSummary(todayStr, cycle, exceptions = [], corrections = []) {
  if (!cycle) return null;
  const exMap = exceptions instanceof Map ? exceptions : buildExceptionsMap(exceptions);
  const corrMap = corrections instanceof Map ? corrections : buildCorrectionsMap(corrections);
  const today = computeShiftForDate(todayStr, cycle, exMap, corrMap);

  let nextFree = null;
  let nextCycleDate = null;
  const upcomingDays = [];
  const upcomingFreeDays = [];

  for (let offset = 0; offset < 32; offset += 1) {
    const dateStr = addDays(todayStr, offset);
    const info = computeShiftForDate(dateStr, cycle, exMap, corrMap);

    if (offset < 14) {
      upcomingDays.push(info);
    }

    if (!info.isWorkDay) {
      if (!nextFree) {
        nextFree = { date: dateStr, daysRemaining: offset, info };
      }
      if (upcomingFreeDays.length < 6) {
        upcomingFreeDays.push(info);
      }
    }

    if (offset > 0 && info.cycleDay === 1 && !nextCycleDate) {
      nextCycleDate = dateStr;
    }
  }

  return {
    today,
    nextFree,
    nextCycleDate,
    upcomingDays,
    upcomingFreeDays,
  };
}

export function getMonthGrid(year, month1to12) {
  const firstUtc = Date.UTC(year, month1to12 - 1, 1);
  const firstDay = new Date(firstUtc);
  // Monday = 0 .. Sunday = 6
  const startOffset = (firstDay.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const firstDateStr = `${year}-${String(month1to12).padStart(2, '0')}-01`;
  const gridStartStr = addDays(firstDateStr, -startOffset);

  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const date = addDays(gridStartStr, i);
    const parsed = parseDateParts(date);
    cells.push({
      date,
      dayNumber: parsed.day,
      inMonth: parsed.month === month1to12 && parsed.year === year,
    });
  }
  return cells;
}
