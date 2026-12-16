import { getCalendarEventsForDates, getWeekDates } from './calendar.js';
import {
  addDays,
  formatDateLong,
  formatDateShort,
  formatMonthTitle,
  parseDateParts,
  toLocalDateString,
} from './shifts.js';
import {
  formatVisitDateRange,
  formatVisitTimeWindow,
  getConfirmationOriginBadge,
  resolveVisitEndDate,
} from './visits.js';

export const EXPORT_PERIODS = [
  { id: 'week', label: 'Semana actual' },
  { id: 'month', label: 'Mes actual' },
  { id: 'custom', label: 'Rango personalizado' },
];

export const EXPORT_AUDIENCES = [
  {
    id: 'family',
    label: 'Para compartir con miembros / familia',
    desc: 'Incluye únicamente visitas, colegio, retiros y fútbol. Excluye tus turnos laborales privados.',
  },
  {
    id: 'personal',
    label: 'Uso personal (incluye mis turnos 6×2)',
    desc: 'Solo para tu archivo personal. No se recomienda compartir si quieres mantener tus turnos privados.',
  },
];

export function resolveExportDateRange({
  period = 'week',
  anchorDate = toLocalDateString(),
  year = null,
  month = null,
  customStart = '',
  customEnd = '',
} = {}) {
  if (period === 'week') {
    const week = getWeekDates(anchorDate || toLocalDateString());
    const startDate = week[0]?.date || toLocalDateString();
    const endDate = week[6]?.date || startDate;
    return {
      period: 'week',
      startDate,
      endDate,
      dates: week.map((d) => d.date),
      periodLabel: `Semana del ${formatDateShort(startDate)} al ${formatDateShort(endDate)}`,
    };
  }

  if (period === 'month') {
    const base = parseDateParts(anchorDate || toLocalDateString());
    const y = Number(year || base?.year);
    const m = Number(month || base?.month);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startDate = `${y}-${String(m).padStart(2, '0')}-01`;
    const endDate = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
    const dates = Array.from({ length: daysInMonth }, (_, idx) => addDays(startDate, idx));
    return {
      period: 'month',
      startDate,
      endDate,
      dates,
      periodLabel: formatMonthTitle(y, m),
    };
  }

  const pStart = parseDateParts(customStart);
  const pEnd = parseDateParts(customEnd);
  if (!pStart || !pEnd) {
    throw new Error('Selecciona una fecha de inicio y término válidas.');
  }
  if (customEnd < customStart) {
    throw new Error('La fecha de término no puede ser anterior a la fecha de inicio.');
  }

  const spanDays = Math.round((pEnd.utc - pStart.utc) / 86400000) + 1;
  if (spanDays > 62) {
    throw new Error('El rango personalizado admite hasta 62 días por exportación para mantener buena lectura.');
  }

  const dates = Array.from({ length: spanDays }, (_, idx) => addDays(customStart, idx));
  return {
    period: 'custom',
    startDate: customStart,
    endDate: customEnd,
    dates,
    periodLabel: `Del ${formatDateShort(customStart)} al ${formatDateShort(customEnd)}`,
  };
}

function resolveExportEventStyle(ev) {
  if (ev.source === 'visits') {
    if (ev.meta?.isConfirmed) {
      return {
        kind: 'visit_confirmed',
        badge: 'Visita confirmada',
        bg: '#344C43',
        text: '#FFFFFF',
        border: '#273A33',
      };
    }
    const statusLabel = ev.meta?.statusLabel || 'Propuesta';
    return {
      kind: 'visit_proposed',
      badge: statusLabel,
      bg: '#FDE5CE',
      text: '#8B4513',
      border: '#E5A46C',
    };
  }

  if (ev.filterCategory === 'school') {
    const isPickup = ev.meta?.activityType === 'school_pickup';
    return {
      kind: isPickup ? 'pickup' : 'school',
      badge: isPickup ? 'Retiro colegio' : 'Colegio',
      bg: '#EFE9DA',
      text: '#4B4535',
      border: '#D4CBB4',
    };
  }

  if (ev.filterCategory === 'soccer') {
    const isMatch = ev.meta?.activityType === 'match';
    return {
      kind: isMatch ? 'match' : 'training',
      badge: isMatch ? 'Partido fútbol' : 'Entrenamiento',
      bg: isMatch ? '#236B43' : '#D3E4F8',
      text: isMatch ? '#FFFFFF' : '#1F4368',
      border: isMatch ? '#1B5434' : '#A6C6EC',
    };
  }

  if (ev.source === 'shifts') {
    const isOff = ev.filterCategory === 'free';
    return {
      kind: isOff ? 'shift_free' : 'shift_work',
      badge: isOff ? 'Día libre' : `Turno ${ev.title}`,
      bg: isOff ? '#E4EFE6' : '#EAE4D5',
      text: '#244335',
      border: '#B8CEB8',
    };
  }

  return {
    kind: 'special',
    badge: ev.shortLabel || 'Actividad',
    bg: '#E7ECE8',
    text: '#344C43',
    border: '#B8CEB8',
  };
}

function buildEventCoordinationLines(ev) {
  const m = ev.meta || {};
  const lines = [];

  if (ev.source === 'visits') {
    if (m.pickupLocation || m.pickupBy) {
      lines.push(`Retiro: ${m.pickupLocation || 'Por definir'}${m.pickupBy ? ` (${m.pickupBy})` : ''}`);
    }
    if (m.dropoffLocation || m.dropoffBy) {
      lines.push(`Entrega: ${m.dropoffLocation || 'Por definir'}${m.dropoffBy ? ` (${m.dropoffBy})` : ''}`);
    }
    if (m.notes) lines.push(`Nota: ${m.notes}`);
    return lines;
  }

  if (ev.source === 'activities') {
    if (m.pickupInfo) lines.push(m.pickupInfo);
    else if (m.location) lines.push(`Lugar: ${m.location}`);
    if (m.teamCategory) lines.push(`Categoría: ${m.teamCategory}`);
    if (m.conflictWarning) lines.push(`Aviso: ${m.conflictWarning}`);
    if (m.notes) lines.push(`Nota: ${m.notes}`);
    return lines;
  }

  if (ev.source === 'shifts') {
    if (m.notes) lines.push(`Nota: ${m.notes}`);
    return lines;
  }

  return lines;
}

/**
 * Construye la estructura normalizada del calendario para exportación PDF/PNG y WhatsApp.
 * Regla de privacidad: cualquier exportación destinada a la madre o para compartir (`audience === 'family'`
 * o `!isHouseholdOwner`) elimina por completo turnos laborales privados y resúmenes de turno.
 */
export function buildCalendarExportData({
  period = 'week',
  anchorDate = toLocalDateString(),
  year = null,
  month = null,
  customStart = '',
  customEnd = '',
  audience = 'family',
  isHouseholdOwner = true,
  sources = {},
  householdName = 'SamiTime',
} = {}) {
  const safeAudience = isHouseholdOwner && audience === 'personal' ? 'personal' : 'family';
  const includePrivateShifts = safeAudience === 'personal' && isHouseholdOwner === true;

  const range = resolveExportDateRange({
    period,
    anchorDate,
    year,
    month,
    customStart,
    customEnd,
  });

  const exportFilters = {
    shifts: includePrivateShifts,
    free: includePrivateShifts,
    visits: true,
    school: true,
    soccer: true,
    other: true,
  };

  const { byDate } = getCalendarEventsForDates(range.dates, {
    ...sources,
    cycle: includePrivateShifts ? sources.cycle || null : null,
    corrections: includePrivateShifts ? sources.corrections || [] : [],
    exceptions: includePrivateShifts ? sources.exceptions || [] : [],
    sharedShifts: includePrivateShifts ? sources.sharedShifts || [] : [],
    availability: includePrivateShifts ? sources.availability || [] : [],
    filters: exportFilters,
  });

  const stats = {
    totalDays: range.dates.length,
    confirmedVisits: 0,
    proposedVisits: 0,
    schoolEvents: 0,
    soccerEvents: 0,
    otherEvents: 0,
    privateShifts: 0,
  };

  const days = range.dates.map((dateStr) => {
    const rawEvents = (byDate.get(dateStr) || []).filter((ev) => {
      if (!includePrivateShifts && (ev.source === 'shifts' || ev.source === 'availability')) {
        return false;
      }
      return true;
    });

    const events = rawEvents.map((ev) => {
      const style = resolveExportEventStyle(ev);
      if (style.kind === 'visit_confirmed') stats.confirmedVisits += 1;
      else if (style.kind === 'visit_proposed') stats.proposedVisits += 1;
      else if (style.kind === 'school' || style.kind === 'pickup') stats.schoolEvents += 1;
      else if (style.kind === 'training' || style.kind === 'match') stats.soccerEvents += 1;
      else if (style.kind === 'shift_work' || style.kind === 'shift_free') stats.privateShifts += 1;
      else stats.otherEvents += 1;

      return {
        id: ev.id,
        source: ev.source,
        kind: style.kind,
        badge: style.badge,
        title: ev.title,
        timeText: ev.timeText,
        details: buildEventCoordinationLines(ev),
        style,
      };
    });

    return {
      date: dateStr,
      dayShort: formatDateShort(dateStr),
      dayLong: formatDateLong(dateStr),
      events,
    };
  });

  return {
    title: includePrivateShifts ? 'Calendario SamiTime (Personal)' : 'Calendario Familiar SamiTime',
    householdName,
    period: range.period,
    periodLabel: range.periodLabel,
    startDate: range.startDate,
    endDate: range.endDate,
    audience: safeAudience,
    includesPrivateShifts: includePrivateShifts,
    privacyNotice: includePrivateShifts
      ? 'Uso personal: incluye turnos laborales 6×2.'
      : 'Coordinación familiar: sin turnos laborales privados.',
    stats,
    days,
  };
}

export function buildCalendarWhatsAppSummary(exportData, { appUrl = '' } = {}) {
  if (!exportData) return '';
  const activeDays = (exportData.days || []).filter((d) =>
    d.events.some((e) => e.source !== 'shifts' && e.source !== 'availability')
  );

  const lines = [
    `*SamiTime — ${exportData.periodLabel}*`,
    `Resumen de coordinación familiar (visitas, colegio y fútbol):`,
  ];

  if (activeDays.length === 0) {
    lines.push('• Sin visitas ni actividades registradas en este período.');
  } else {
    for (const day of activeDays.slice(0, 18)) {
      const familyEvents = day.events.filter((e) => e.source !== 'shifts' && e.source !== 'availability');
      if (familyEvents.length === 0) continue;
      lines.push('');
      lines.push(`*${day.dayShort}*`);
      for (const ev of familyEvents) {
        const prefix = ev.kind === 'visit_confirmed' ? '[Confirmada]' : `[${ev.badge}]`;
        lines.push(`• ${prefix} ${ev.title} (${ev.timeText})`);
        if (ev.details.length > 0) {
          lines.push(`  ${ev.details.join(' · ')}`);
        }
      }
    }
    if (activeDays.length > 18) {
      lines.push('');
      lines.push(`(+${activeDays.length - 18} días adicionales en el calendario exportado)`);
    }
  }

  if (appUrl) {
    lines.push('');
    lines.push(`Ver con tu cuenta autorizada en SamiTime: ${appUrl}`);
  }
  return lines.join('\n');
}

export function buildConfirmedVisitsWhatsAppSummary(
  visits = [],
  { actorNames = {}, appUrl = '', todayStr = toLocalDateString() } = {}
) {
  const confirmed = [...(visits || [])]
    .filter((v) => v?.status === 'confirmed' && resolveVisitEndDate(v) >= todayStr)
    .sort((a, b) => {
      if (a.visit_date !== b.visit_date) return a.visit_date.localeCompare(b.visit_date);
      return String(a.start_time || '').localeCompare(String(b.start_time || ''));
    });

  if (confirmed.length === 0) {
    return [
      '*SamiTime — Visitas confirmadas*',
      'Aún no hay visitas confirmadas próximas registradas.',
      appUrl ? `Revisar en SamiTime: ${appUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const lines = [
    '*SamiTime — Resumen de visitas confirmadas*',
    `Próximas visitas acordadas (${confirmed.length}):`,
  ];

  for (const v of confirmed.slice(0, 10)) {
    const origin = getConfirmationOriginBadge(v, actorNames);
    const endDate = resolveVisitEndDate(v);
    lines.push('');
    lines.push(`• *${formatVisitDateRange(v.visit_date, endDate, formatDateLong)}* · ${formatVisitTimeWindow(v.start_time, v.end_time, v.visit_date, endDate)}`);
    lines.push(`  Retiro: ${v.pickup_place} (${v.pickup_by})`);
    lines.push(`  Entrega: ${v.dropoff_place} (${v.dropoff_by})`);
    if (origin) lines.push(`  Estado: ${origin.label}`);
    if (v.notes) lines.push(`  Obs.: ${v.notes}`);
  }

  if (appUrl) {
    lines.push('');
    lines.push(`Detalle completo en SamiTime (requiere sesión autorizada): ${appUrl}`);
  }

  return lines.join('\n');
}
