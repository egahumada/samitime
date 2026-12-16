import {
  addDays,
  diffCalendarDays,
  formatDateLong,
  formatDateShort,
  isOvernightShift,
  isValidTimeHHMM,
  parseDateParts,
  toLocalDateString,
  validateTimePair,
} from './shifts.js';
import { expandActivitiesForDates, timesOverlap } from './activities.js';

export const FREQUENT_PLACES = [
  'Casa de la mamá',
  'Casa del papá',
  'Cancha',
  'Colegio',
  'Otro',
];

export const TRANSFER_PERSONS = ['Papá', 'Mamá', 'Otra persona'];

export const EXTERNAL_CHANNELS = [
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'call', label: 'Llamada telefónica' },
  { id: 'in_person', label: 'En persona' },
  { id: 'other', label: 'Otro medio' },
];

export const VISIT_STATUS_META = {
  draft: { id: 'draft', label: 'Borrador', pillClass: 'event-visit-proposed', isPending: true },
  proposed: { id: 'proposed', label: 'Pendiente', pillClass: 'event-visit-proposed', isPending: true },
  confirmed: { id: 'confirmed', label: 'Confirmada', pillClass: 'event-visit-confirmed', isPending: false },
  change_requested: { id: 'change_requested', label: 'Cambio solicitado', pillClass: 'event-visit-proposed', isPending: true },
  rejected: { id: 'rejected', label: 'Rechazada', pillClass: 'event-visit-muted', isPending: false },
  cancelled: { id: 'cancelled', label: 'Cancelada', pillClass: 'event-visit-muted', isPending: false },
};

export const VISIT_ACTION_LABELS = {
  created_draft: 'Borrador creado',
  sent_proposal: 'Propuesta enviada',
  accepted_digital: 'Aceptada digitalmente',
  accepted_external: 'Acuerdo externo registrado',
  rejected: 'Propuesta rechazada',
  change_requested: 'Cambio solicitado',
  new_version_proposed: 'Nueva versión propuesta',
  cancelled: 'Visita cancelada',
};

export function resolvePlaceValue(preset, customText = '') {
  if (preset === 'Otro') {
    return String(customText || '').trim();
  }
  return String(preset || '').trim();
}

export function resolveTransferPerson(preset, customText = '') {
  if (preset === 'Otra persona') {
    return String(customText || '').trim();
  }
  return String(preset || '').trim();
}

export function splitPlaceForForm(value = '') {
  const clean = String(value || '').trim();
  if (!clean) return { preset: 'Colegio', custom: '' };
  if (FREQUENT_PLACES.includes(clean) && clean !== 'Otro') {
    return { preset: clean, custom: '' };
  }
  return { preset: 'Otro', custom: clean };
}

export function splitPersonForForm(value = '', fallback = 'Papá') {
  const clean = String(value || '').trim();
  if (!clean) return { preset: fallback, custom: '' };
  if (TRANSFER_PERSONS.includes(clean) && clean !== 'Otra persona') {
    return { preset: clean, custom: '' };
  }
  return { preset: 'Otra persona', custom: clean };
}

export function resolveVisitEndDate(visit) {
  const start = String(visit?.visit_date || visit?.visitDate || '').trim();
  const rawEnd = String(visit?.end_date || visit?.endDate || '').trim();
  if (!start) return rawEnd;
  if (!rawEnd || rawEnd < start) return start;
  return rawEnd;
}

export function getVisitDates(visit) {
  const start = String(visit?.visit_date || visit?.visitDate || '').trim();
  const end = resolveVisitEndDate({ visit_date: start, end_date: visit?.end_date || visit?.endDate });
  if (!parseDateParts(start)) return [];
  const diff = parseDateParts(end) ? Math.max(0, Math.min(60, diffCalendarDays(end, start))) : 0;
  return Array.from({ length: diff + 1 }, (_, i) => addDays(start, i));
}

export function formatVisitDateRange(visitDate, endDate = '', formatter = formatDateLong) {
  if (!visitDate) return '—';
  const resolvedEnd = resolveVisitEndDate({ visit_date: visitDate, end_date: endDate });
  if (!resolvedEnd || resolvedEnd === visitDate) {
    return formatter(visitDate);
  }
  return `Del ${formatter(visitDate)} al ${formatter(resolvedEnd)}`;
}

export function calculateVisitDuration(startTime, endTime, visitDate = '', endDate = '') {
  const hasMultiDayRange =
    Boolean(visitDate && endDate && parseDateParts(visitDate) && parseDateParts(endDate) && endDate > visitDate);

  if (hasMultiDayRange) {
    if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
      throw new Error('Ingresa horas válidas en formato HH:MM.');
    }
    const daySpan = diffCalendarDays(endDate, visitDate);
    if (daySpan < 0) {
      throw new Error('La fecha de entrega no puede ser anterior a la fecha de retiro.');
    }
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    const totalMinutes = daySpan * 1440 + (eh * 60 + em) - (sh * 60 + sm);
    if (totalMinutes <= 0) {
      throw new Error('La hora y fecha de entrega debe ser posterior al retiro.');
    }
    const days = Math.floor(totalMinutes / 1440);
    const remMinutes = totalMinutes % 1440;
    const hours = Math.floor(remMinutes / 60);
    const mins = remMinutes % 60;
    const parts = [];
    if (days > 0) parts.push(`${days} día${days === 1 ? '' : 's'}`);
    if (hours > 0) parts.push(`${hours} h`);
    if (mins > 0) parts.push(`${mins} min`);
    const durationLabel = parts.join(' ') || `${Math.floor(totalMinutes / 60)} h`;
    return {
      minutes: totalMinutes,
      spanDays: daySpan + 1,
      isMultiDay: true,
      crossesMidnight: false,
      durationLabel,
      formatted: `${durationLabel} (del ${formatDateShort(visitDate)} al ${formatDateShort(endDate)})`,
    };
  }

  const check = validateTimePair(startTime, endTime);
  if (!check.valid) {
    throw new Error(check.reason);
  }
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const startMin = sh * 60 + sm;
  let endMin = eh * 60 + em;
  const crossesMidnight = endMin < startMin;
  if (crossesMidnight) {
    endMin += 24 * 60;
  }
  const totalMinutes = endMin - startMin;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const durationLabel = mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  const formatted = crossesMidnight
    ? `${durationLabel} (termina al día siguiente)`
    : durationLabel;

  return {
    minutes: totalMinutes,
    spanDays: crossesMidnight ? 2 : 1,
    isMultiDay: false,
    crossesMidnight,
    durationLabel,
    formatted,
  };
}

export function formatVisitTimeWindow(startTime, endTime, visitDate = '', endDate = '') {
  if (!startTime || !endTime) return '—';
  if (visitDate && endDate && endDate > visitDate) {
    return `${startTime} (${formatDateShort(visitDate)}) → ${endTime} (${formatDateShort(endDate)})`;
  }
  const suffix = isOvernightShift(startTime, endTime) ? ' (+1 día)' : '';
  return `${startTime}–${endTime}${suffix}`;
}

export function validateVisitInput(input) {
  const visitDate = String(input?.visitDate || input?.visit_date || '').trim();
  if (!parseDateParts(visitDate)) {
    throw new Error('Selecciona una fecha válida para la visita.');
  }

  const endDate = String(input?.endDate || input?.end_date || visitDate).trim() || visitDate;
  if (!parseDateParts(endDate)) {
    throw new Error('Selecciona una fecha de entrega válida.');
  }
  if (endDate < visitDate) {
    throw new Error('La fecha de entrega no puede ser anterior a la fecha de retiro.');
  }
  if (diffCalendarDays(endDate, visitDate) > 60) {
    throw new Error('El rango de una visita admite hasta 60 días.');
  }

  const startTime = String(input?.startTime || input?.start_time || '').trim();
  const endTime = String(input?.endTime || input?.end_time || '').trim();
  const duration = calculateVisitDuration(startTime, endTime, visitDate, endDate);

  const pickupPlace = String(input?.pickupPlace || input?.pickup_place || '').trim();
  const dropoffPlace = String(input?.dropoffPlace || input?.dropoff_place || '').trim();
  const pickupBy = String(input?.pickupBy || input?.pickup_by || '').trim();
  const dropoffBy = String(input?.dropoffBy || input?.dropoff_by || '').trim();
  const notes = String(input?.notes || '').trim();

  if (!pickupPlace) throw new Error('Indica el lugar de retiro.');
  if (!dropoffPlace) throw new Error('Indica el lugar de entrega.');
  if (!pickupBy) throw new Error('Indica quién retira a Samuel.');
  if (!dropoffBy) throw new Error('Indica quién devuelve a Samuel.');

  return {
    visitDate,
    endDate,
    startTime,
    endTime,
    pickupPlace,
    dropoffPlace,
    pickupBy,
    dropoffBy,
    notes,
    duration,
  };
}

export function getConfirmationOriginBadge(visit, actorNames = {}) {
  if (!visit) return null;

  if (visit.confirmation_origin === 'external' && visit.status !== 'confirmed') {
    const channelObj = EXTERNAL_CHANNELS.find((c) => c.id === visit.external_channel);
    const channelLabel = channelObj ? channelObj.label : 'Medio externo';
    const recorder = actorNames[visit.external_recorded_by] || actorNames[visit.created_by] || 'Miembro';
    return {
      origin: 'external_pending',
      label: `Acuerdo externo (${channelLabel}) · Pendiente confirmación`,
      detail: `Comunicado por ${visit.external_communicated_by || 'Contraparte'} · Registrado por ${recorder}`,
      pillClass: 'status-warning',
    };
  }

  if (visit.status !== 'confirmed') return null;

  if (visit.confirmation_origin === 'digital') {
    const who = actorNames[visit.confirmed_by] || 'Cuenta autorizada';
    return {
      origin: 'digital',
      label: 'Confirmación digital',
      detail: `Aceptada en SamiTime por ${who}`,
      pillClass: 'event-visit-confirmed',
    };
  }

  if (visit.confirmation_origin === 'external') {
    const channelObj = EXTERNAL_CHANNELS.find((c) => c.id === visit.external_channel);
    const channelLabel = channelObj ? channelObj.label : 'Medio externo';
    const recorder = actorNames[visit.external_recorded_by] || 'Usuario autorizado';
    return {
      origin: 'external',
      label: `Acuerdo externo (${channelLabel})`,
      detail: `Comunicado por ${visit.external_communicated_by || 'Contraparte'} · Registrado por ${recorder}`,
      pillClass: 'status-warning',
    };
  }

  return null;
}

export function detectExternalAgreementConflicts({
  visitDate,
  endDate = '',
  startTime,
  endTime,
  existingVisits = [],
  school = null,
  pickups = [],
  sportsActivities = [],
  activityExceptions = [],
  excludeVisitId = null,
} = {}) {
  const warnings = [];
  if (!parseDateParts(visitDate)) return warnings;
  const resolvedEnd = resolveVisitEndDate({ visit_date: visitDate, end_date: endDate });
  const targetDates = getVisitDates({ visit_date: visitDate, end_date: resolvedEnd });
  const seenWarnings = new Set();

  for (const v of existingVisits || []) {
    if (!v || v.id === excludeVisitId || v.status !== 'confirmed') continue;
    const vStart = v.visit_date;
    const vEnd = resolveVisitEndDate(v);
    if (!vStart || resolvedEnd < vStart || visitDate > vEnd) continue;

    let overlaps = false;
    for (const d of targetDates) {
      if (d < vStart || d > vEnd) continue;
      const aStart = d === visitDate ? startTime : '00:00';
      const aEnd = d === resolvedEnd ? endTime : '23:59';
      const bStart = d === vStart ? v.start_time : '00:00';
      const bEnd = d === vEnd ? v.end_time : '23:59';
      if (timesOverlap(aStart, aEnd, bStart, bEnd)) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      const msg = `Conflicto con visita ya confirmada (${formatVisitDateRange(vStart, vEnd, formatDateShort)} · ${formatVisitTimeWindow(v.start_time, v.end_time, vStart, vEnd)}). Este acuerdo se guardará aparte y no sobrescribirá la visita confirmada.`;
      if (!seenWarnings.has(msg)) {
        seenWarnings.add(msg);
        warnings.push(msg);
      }
    }
  }

  const dayActivities = expandActivitiesForDates({
    dates: targetDates,
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits: [],
  });

  for (const act of dayActivities) {
    if (!act.start_time || !act.end_time || act.start_time === act.end_time) continue;
    const d = act.activity_date || visitDate;
    const winStart = d === visitDate ? startTime : '00:00';
    const winEnd = d === resolvedEnd ? endTime : '23:59';
    if (timesOverlap(winStart, winEnd, act.start_time, act.end_time)) {
      const msg = `Coincide con ${act.title} el ${formatDateShort(d)} (${act.start_time}–${act.end_time}). Revisa coordinación de traslado.`;
      if (!seenWarnings.has(msg)) {
        seenWarnings.add(msg);
        warnings.push(msg);
      }
    }
  }

  return warnings;
}

export function canUserDigitallyAccept(visit, versions = [], currentUserId = '') {
  if (!visit || !currentUserId) return false;
  if (visit.status !== 'proposed' && visit.status !== 'change_requested') return false;

  const latestVersion = [...(versions || [])].sort((a, b) => b.version_number - a.version_number)[0];
  const proposerId = latestVersion?.proposed_by || visit.created_by;
  return Boolean(proposerId && proposerId !== currentUserId);
}

export function buildVisitShareText(visit) {
  if (!visit) return '';
  const endDate = resolveVisitEndDate(visit);
  const duration = calculateVisitDuration(visit.start_time, visit.end_time, visit.visit_date, endDate);
  const statusLabel = VISIT_STATUS_META[visit.status]?.label || visit.status;

  const lines = [
    `SamiTime — Propuesta de visita con Samuel (${statusLabel})`,
    `Fecha: ${formatVisitDateRange(visit.visit_date, endDate, formatDateLong)}`,
    `Horario: ${formatVisitTimeWindow(visit.start_time, visit.end_time, visit.visit_date, endDate)} · Duración estimada: ${duration.durationLabel}`,
    `Retiro: ${visit.pickup_place} (retira: ${visit.pickup_by})`,
    `Entrega: ${visit.dropoff_place} (devuelve: ${visit.dropoff_by})`,
  ];

  if (visit.notes) {
    lines.push(`Observaciones: ${visit.notes}`);
  }
  lines.push('Enviado desde SamiTime para coordinar confirmación.');
  return lines.join('\n');
}

export function partitionVisitsForDashboard(visits = [], todayStr = toLocalDateString()) {
  const sortedAsc = [...visits].sort((a, b) => {
    if (a.visit_date !== b.visit_date) return a.visit_date.localeCompare(b.visit_date);
    return String(a.start_time || '').localeCompare(String(b.start_time || ''));
  });

  const sortedDesc = [...visits].sort((a, b) => {
    if (a.visit_date !== b.visit_date) return b.visit_date.localeCompare(a.visit_date);
    return String(b.start_time || '').localeCompare(String(a.start_time || ''));
  });

  const upcomingConfirmed = sortedAsc.filter(
    (v) => v.status === 'confirmed' && resolveVisitEndDate(v) >= todayStr
  );

  const pendingProposals = sortedAsc.filter(
    (v) => v.status === 'proposed' || v.status === 'change_requested' || v.status === 'draft'
  );

  return {
    nextConfirmed: upcomingConfirmed[0] || null,
    upcomingConfirmed,
    pendingProposals,
    history: sortedDesc,
    formatShortDate: formatDateShort,
  };
}
