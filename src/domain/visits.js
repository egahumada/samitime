import {
  formatDateLong,
  formatDateShort,
  isOvernightShift,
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

export function calculateVisitDuration(startTime, endTime) {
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
    crossesMidnight,
    durationLabel,
    formatted,
  };
}

export function formatVisitTimeWindow(startTime, endTime) {
  if (!startTime || !endTime) return '—';
  const suffix = isOvernightShift(startTime, endTime) ? ' (+1 día)' : '';
  return `${startTime}–${endTime}${suffix}`;
}

export function validateVisitInput(input) {
  const visitDate = String(input?.visitDate || input?.visit_date || '').trim();
  if (!parseDateParts(visitDate)) {
    throw new Error('Selecciona una fecha válida para la visita.');
  }

  const startTime = String(input?.startTime || input?.start_time || '').trim();
  const endTime = String(input?.endTime || input?.end_time || '').trim();
  const duration = calculateVisitDuration(startTime, endTime);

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

  for (const v of existingVisits || []) {
    if (!v || v.id === excludeVisitId) continue;
    if (v.status !== 'confirmed' || v.visit_date !== visitDate) continue;
    if (timesOverlap(startTime, endTime, v.start_time, v.end_time)) {
      warnings.push(
        `Conflicto con visita ya confirmada (${v.start_time}–${v.end_time}). Este acuerdo se guardará aparte y no sobrescribirá la visita confirmada.`
      );
    }
  }

  const dayActivities = expandActivitiesForDates({
    dates: [visitDate],
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits: [],
  });

  for (const act of dayActivities) {
    if (!act.start_time || !act.end_time || act.start_time === act.end_time) continue;
    if (timesOverlap(startTime, endTime, act.start_time, act.end_time)) {
      warnings.push(
        `Coincide con ${act.title} (${act.start_time}–${act.end_time}). Revisa coordinación de traslado.`
      );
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
  const duration = calculateVisitDuration(visit.start_time, visit.end_time);
  const statusLabel = VISIT_STATUS_META[visit.status]?.label || visit.status;

  const lines = [
    `SamiTime — Propuesta de visita con Samuel (${statusLabel})`,
    `Fecha: ${formatDateLong(visit.visit_date)}`,
    `Horario: ${formatVisitTimeWindow(visit.start_time, visit.end_time)} · Duración estimada: ${duration.durationLabel}`,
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
    (v) => v.status === 'confirmed' && v.visit_date >= todayStr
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
