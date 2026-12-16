import {
  addDays,
  buildCorrectionsMap,
  buildExceptionsMap,
  computeShiftForDate,
  formatDateShort,
  formatTimeRange,
  getMonthGrid,
  parseDateParts,
  toLocalDateString,
} from './shifts.js';
import { expandActivitiesForDates } from './activities.js';
import {
  formatVisitDateRange,
  formatVisitTimeWindow,
  getVisitDates,
  resolveVisitEndDate,
} from './visits.js';
import {
  normalizeAvailabilitySummaryToCalendarEvents,
  normalizeSharedCalendarShiftsToEvents,
} from './household.js';

export const CALENDAR_FILTER_KEYS = ['shifts', 'free', 'visits', 'school', 'soccer', 'other'];

export const DEFAULT_CALENDAR_FILTERS = {
  shifts: true,
  free: true,
  visits: true,
  school: true,
  soccer: true,
  other: true,
};

export const VISIT_STATUS_META = {
  draft: { id: 'draft', label: 'Borrador', badgeClass: 'event-visit-proposed', isConfirmed: false },
  proposed: { id: 'proposed', label: 'Propuesta pendiente', badgeClass: 'event-visit-proposed', isConfirmed: false },
  pending: { id: 'pending', label: 'Propuesta pendiente', badgeClass: 'event-visit-proposed', isConfirmed: false },
  confirmed: { id: 'confirmed', label: 'Confirmada', badgeClass: 'event-visit-confirmed', isConfirmed: true },
  change_requested: { id: 'change_requested', label: 'Cambio solicitado', badgeClass: 'event-visit-proposed', isConfirmed: false },
  rejected: { id: 'rejected', label: 'Rechazada', badgeClass: 'event-visit-muted', isConfirmed: false },
  cancelled: { id: 'cancelled', label: 'Cancelada', badgeClass: 'event-visit-muted', isConfirmed: false },
};

export const ACTIVITY_TYPE_META = {
  school_schedule: { category: 'school', label: 'Horario colegio', icon: 'school', colorClass: 'event-school' },
  school_pickup: { category: 'school', label: 'Retiro colegio', icon: 'school', colorClass: 'event-school' },
  school_work: { category: 'school', label: 'Trabajo escolar / Tarea', icon: 'school', colorClass: 'event-school' },
  parent_meeting: { category: 'school', label: 'Reunión de apoderados', icon: 'school', colorClass: 'event-school' },
  study: { category: 'school', label: 'Estudio / Lectura / Evaluación', icon: 'school', colorClass: 'event-school' },
  school_event: { category: 'school', label: 'Otra actividad escolar', icon: 'school', colorClass: 'event-school' },
  training: { category: 'soccer', label: 'Entrenamiento', icon: 'soccer', colorClass: 'event-training' },
  match: { category: 'soccer', label: 'Partido', icon: 'trophy', colorClass: 'event-match' },
  special: { category: 'other', label: 'Deporte o recreación', icon: 'spark', colorClass: 'event-other' },
};

export function getWeekDates(anchorDateStr) {
  const parsed = parseDateParts(anchorDateStr || toLocalDateString());
  if (!parsed) return [];
  const d = new Date(parsed.utc);
  const mondayOffset = (d.getUTCDay() + 6) % 7;
  const mondayStr = addDays(anchorDateStr, -mondayOffset);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(mondayStr, i);
    const p = parseDateParts(date);
    return {
      date,
      dayNumber: p.day,
      inMonth: true,
    };
  });
}

export function formatWeekRangeTitle(anchorDateStr) {
  const week = getWeekDates(anchorDateStr);
  if (week.length < 7) return '';
  return `${formatDateShort(week[0].date)} – ${formatDateShort(week[6].date)}`;
}

export function findNextWorkShift(fromDateStr, cycle, exceptionsMap, correctionsMap = null) {
  if (!cycle) return null;
  for (let offset = 1; offset <= 16; offset += 1) {
    const dateStr = addDays(fromDateStr, offset);
    const info = computeShiftForDate(dateStr, cycle, exceptionsMap, correctionsMap);
    if (info?.isWorkDay) {
      return info;
    }
  }
  return null;
}

function getShiftEventVisual(shiftInfo) {
  const st = shiftInfo.effective.shiftType;
  if (st === 'off' || st === 'holiday') {
    return {
      filterCategory: 'free',
      colorClass: 'event-free',
      icon: 'leaf',
      kindLabel: st === 'holiday' ? 'Feriado' : 'Día libre',
    };
  }
  if (st === 'morning') {
    return {
      filterCategory: 'shifts',
      colorClass: 'event-shift-morning',
      icon: 'sun',
      kindLabel: 'Turno Mañana',
    };
  }
  if (st === 'afternoon') {
    return {
      filterCategory: 'shifts',
      colorClass: 'event-shift-afternoon',
      icon: 'sunset',
      kindLabel: 'Turno Tarde',
    };
  }
  if (st === 'night') {
    return {
      filterCategory: 'shifts',
      colorClass: 'event-shift-night',
      icon: 'moon',
      kindLabel: 'Turno Noche',
    };
  }
  return {
    filterCategory: 'shifts',
    colorClass: 'event-shift-custom',
    icon: 'shifts',
    kindLabel: shiftInfo.effective.label || 'Turno especial',
  };
}

export function buildShiftCalendarEvent(dateStr, cycle, exceptionsMap, correctionsMap = null) {
  if (!cycle) return null;
  const info = computeShiftForDate(dateStr, cycle, exceptionsMap, correctionsMap);
  if (!info) return null;

  const visual = getShiftEventVisual(info);
  const timeRange = formatTimeRange(
    info.effective.startTime,
    info.effective.endTime,
    info.effective.shiftType
  );
  const nextWorkShift = !info.isWorkDay ? findNextWorkShift(dateStr, cycle, exceptionsMap, correctionsMap) : null;

  return {
    id: `shift:${dateStr}`,
    source: 'shifts',
    group: 'laboral',
    filterCategory: visual.filterCategory,
    date: dateStr,
    title: info.effective.label,
    shortLabel: info.effective.label,
    startTime: info.isWorkDay ? info.effective.startTime : '',
    endTime: info.isWorkDay ? info.effective.endTime : '',
    timeText: info.isWorkDay ? timeRange : 'Sin jornada laboral',
    crossesMidnight: Boolean(info.effective.crossesMidnight),
    colorClass: visual.colorClass,
    icon: visual.icon,
    hasCorrection: Boolean(info.hasCorrection),
    hasException: info.hasException,
    meta: {
      cycleDay: info.cycleDay,
      cycleNumber: info.cycleNumber,
      isWorkDay: info.isWorkDay,
      shiftType: info.effective.shiftType,
      hasCorrection: Boolean(info.hasCorrection),
      baseLabel: info.base.label,
      cycleBaseLabel: info.cycleBase?.label || info.base.label,
      exceptionKindLabel: info.effective.exceptionKindLabel || '',
      notes: info.effective.notes || info.base?.notes || '',
      nextWorkShift,
    },
  };
}

export function normalizeVisitToCalendarEvents(visit) {
  if (!visit?.visit_date) return [];
  const rawStatus = String(visit.status || 'proposed').toLowerCase();
  const statusMeta = VISIT_STATUS_META[rawStatus] || VISIT_STATUS_META.proposed;
  const visitId = visit.id || `${visit.visit_date}-${visit.start_time || 'all'}`;
  const pickupPlace = visit.pickup_place || visit.pickup_location || '';
  const dropoffPlace = visit.dropoff_place || visit.dropoff_location || '';
  const originLabel =
    visit.confirmation_origin === 'external'
      ? 'Confirmada (acuerdo externo)'
      : visit.confirmation_origin === 'digital'
      ? 'Confirmada (digital)'
      : statusMeta.label;
  const endDate = resolveVisitEndDate(visit);
  const dates = getVisitDates({ visit_date: visit.visit_date, end_date: endDate });
  const isMultiDay = dates.length > 1;
  const dateRangeLabel = formatVisitDateRange(visit.visit_date, endDate, formatDateShort);

  return dates.map((d, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === dates.length - 1;
    let timeText =
      visit.start_time && visit.end_time
        ? `${visit.start_time}–${visit.end_time}`
        : visit.start_time || 'Horario por definir';
    let title = visit.title || (statusMeta.isConfirmed ? 'Visita con Samuel' : `Visita (${statusMeta.label})`);
    let shortLabel = statusMeta.isConfirmed ? 'Visita' : statusMeta.label;

    if (isMultiDay) {
      if (isFirst) {
        timeText = `Retiro ${visit.start_time || ''} · ${dateRangeLabel}`.trim();
        title = statusMeta.isConfirmed ? 'Visita · Retiro' : `Visita (${statusMeta.label}) · Retiro`;
        shortLabel = statusMeta.isConfirmed ? 'Retiro' : `${statusMeta.label}`;
      } else if (isLast) {
        timeText = `Entrega ${visit.end_time || ''} · ${dateRangeLabel}`.trim();
        title = statusMeta.isConfirmed ? 'Visita · Entrega' : `Visita (${statusMeta.label}) · Entrega`;
        shortLabel = statusMeta.isConfirmed ? 'Entrega' : `${statusMeta.label}`;
      } else {
        timeText = `En curso · ${dateRangeLabel}`;
        title = statusMeta.isConfirmed ? 'Visita con Samuel' : `Visita (${statusMeta.label})`;
        shortLabel = statusMeta.isConfirmed ? 'Visita' : `${statusMeta.label}`;
      }
    }

    return {
      id: isFirst ? `visit:${visitId}` : `visit:${visitId}:${d}`,
      source: 'visits',
      group: 'familiar',
      filterCategory: 'visits',
      date: d,
      title,
      shortLabel,
      startTime: isFirst ? visit.start_time || '' : '00:00',
      endTime: isLast ? visit.end_time || '' : '23:59',
      timeText,
      crossesMidnight:
        !isMultiDay && Boolean(visit.start_time && visit.end_time && visit.end_time < visit.start_time),
      colorClass: statusMeta.badgeClass,
      icon: statusMeta.isConfirmed ? 'check' : 'visits',
      hasException: false,
      meta: {
        visitId: visit.id || null,
        status: statusMeta.id,
        statusLabel: originLabel,
        isConfirmed: statusMeta.isConfirmed,
        confirmationOrigin: visit.confirmation_origin || null,
        isMultiDay,
        dateRangeLabel,
        fullTimeWindow: formatVisitTimeWindow(visit.start_time, visit.end_time, visit.visit_date, endDate),
        pickupLocation: pickupPlace,
        dropoffLocation: dropoffPlace,
        pickupBy: visit.pickup_by || '',
        dropoffBy: visit.dropoff_by || '',
        notes: visit.notes || '',
      },
    };
  });
}

export function normalizeVisitToCalendarEvent(visit) {
  return normalizeVisitToCalendarEvents(visit)[0] || null;
}

export function normalizeActivityToCalendarEvent(activity) {
  const dateStr = activity?.activity_date || activity?.date;
  if (!dateStr) return null;
  const meta = ACTIVITY_TYPE_META[activity.activity_type] || ACTIVITY_TYPE_META.special;
  const actId = activity.id || `${dateStr}-${activity.activity_type}-${activity.title || 'act'}`;

  return {
    id: `activity:${actId}`,
    source: 'activities',
    group: 'familiar',
    filterCategory: meta.category,
    date: dateStr,
    title: activity.title || meta.label,
    shortLabel: meta.label,
    startTime: activity.start_time || '',
    endTime: activity.end_time || '',
    timeText:
      activity.start_time && activity.end_time
        ? `${activity.start_time}–${activity.end_time}`
        : activity.start_time || 'Todo el día',
    crossesMidnight: false,
    colorClass: meta.colorClass,
    icon: meta.icon,
    hasException: Boolean(activity.hasException),
    meta: {
      activityType: activity.activity_type || 'special',
      activityTypeLabel: meta.label,
      location: activity.location || '',
      pickupInfo: activity.pickup_info || '',
      teamCategory: activity.team_category || '',
      notes: activity.notes || '',
      conflictWarning: activity.conflictWarning || '',
    },
  };
}

export function deduplicateEvents(events = []) {
  const seen = new Map();
  for (const ev of events) {
    if (ev?.id && !seen.has(ev.id)) {
      seen.set(ev.id, ev);
    }
  }
  return [...seen.values()];
}

export function sortEventsChronologically(events = []) {
  return [...events].sort((a, b) => {
    const aHasTime = Boolean(a.startTime);
    const bHasTime = Boolean(b.startTime);
    if (aHasTime && !bHasTime) return -1;
    if (!aHasTime && bHasTime) return 1;
    if (aHasTime && bHasTime && a.startTime !== b.startTime) {
      return a.startTime.localeCompare(b.startTime);
    }
    if (a.group !== b.group) {
      return a.group === 'laboral' ? -1 : 1;
    }
    return a.title.localeCompare(b.title);
  });
}

export function getCalendarEventsForDates(
  dates,
  {
    cycle = null,
    exceptions = [],
    corrections = [],
    visits = [],
    activities = [],
    school = null,
    pickups = [],
    sportsActivities = [],
    activityExceptions = [],
    sharedShifts = [],
    availability = [],
    filters = DEFAULT_CALENDAR_FILTERS,
  } = {}
) {
  const exMap = exceptions instanceof Map ? exceptions : buildExceptionsMap(exceptions);
  const corrMap = corrections instanceof Map ? corrections : buildCorrectionsMap(corrections);
  const dateSet = new Set(dates);
  const all = [];

  const hasOwnCycle = Array.isArray(cycle) ? cycle.length > 0 : Boolean(cycle);
  if (hasOwnCycle) {
    for (const dateStr of dateSet) {
      const shiftEv = buildShiftCalendarEvent(dateStr, cycle, exMap, corrMap);
      if (shiftEv) all.push(shiftEv);
    }
  }

  // Solo si el usuario no tiene su propio ciclo privado, muestra turnos compartidos autorizados o disponibilidad
  if (!hasOwnCycle && Array.isArray(sharedShifts) && sharedShifts.length > 0) {
    for (const shEv of normalizeSharedCalendarShiftsToEvents(sharedShifts)) {
      if (dateSet.has(shEv.date)) all.push(shEv);
    }
  } else if (!hasOwnCycle && Array.isArray(availability) && availability.length > 0) {
    for (const avEv of normalizeAvailabilitySummaryToCalendarEvents(availability)) {
      if (dateSet.has(avEv.date)) all.push(avEv);
    }
  }

  for (const v of visits || []) {
    const status = String(v?.status || '').toLowerCase();
    // Rejected and cancelled visits must not show as active calendar visits
    if (status === 'rejected' || status === 'cancelled') continue;
    for (const ev of normalizeVisitToCalendarEvents(v)) {
      if (dateSet.has(ev.date)) all.push(ev);
    }
  }

  const expandedActivities = expandActivitiesForDates({
    dates: [...dateSet],
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits,
  });

  for (const act of [...(activities || []), ...expandedActivities]) {
    const ev = normalizeActivityToCalendarEvent(act);
    if (ev && dateSet.has(ev.date)) all.push(ev);
  }

  const deduped = deduplicateEvents(all);
  const activeFilters = { ...DEFAULT_CALENDAR_FILTERS, ...(filters || {}) };
  const filtered = deduped.filter((ev) => activeFilters[ev.filterCategory] !== false);

  const byDate = new Map();
  for (const dateStr of dates) {
    byDate.set(dateStr, []);
  }
  for (const ev of filtered) {
    if (!byDate.has(ev.date)) byDate.set(ev.date, []);
    byDate.get(ev.date).push(ev);
  }
  for (const [dateStr, list] of byDate.entries()) {
    byDate.set(dateStr, sortEventsChronologically(list));
  }

  return {
    byDate,
    allFiltered: filtered,
    allUnfilteredCount: deduped.length,
  };
}

export function getMonthCalendarData(year, month, sources) {
  const cells = getMonthGrid(year, month);
  const dates = cells.map((c) => c.date);
  const { byDate } = getCalendarEventsForDates(dates, sources);
  return cells.map((c) => ({
    ...c,
    events: byDate.get(c.date) || [],
  }));
}

export function getWeekCalendarData(anchorDateStr, sources) {
  const cells = getWeekDates(anchorDateStr);
  const dates = cells.map((c) => c.date);
  const { byDate } = getCalendarEventsForDates(dates, sources);
  return cells.map((c) => ({
    ...c,
    events: byDate.get(c.date) || [],
  }));
}
