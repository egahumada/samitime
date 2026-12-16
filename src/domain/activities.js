import {
  addDays,
  isValidTimeHHMM,
  parseDateParts,
  toLocalDateString,
  validateTimePair,
} from './shifts.js';
import { VISIT_STATUS_META, getVisitDates, resolveVisitEndDate } from './visits.js';

export const WEEKDAYS = [
  { weekday: 1, label: 'Lunes', short: 'Lun' },
  { weekday: 2, label: 'Martes', short: 'Mar' },
  { weekday: 3, label: 'Miércoles', short: 'Mié' },
  { weekday: 4, label: 'Jueves', short: 'Jue' },
  { weekday: 5, label: 'Viernes', short: 'Vie' },
  { weekday: 6, label: 'Sábado', short: 'Sáb' },
  { weekday: 7, label: 'Domingo', short: 'Dom' },
];

export const SCHOOL_ACTIVITY_TYPES = {
  school_work: { id: 'school_work', label: 'Trabajo escolar / Tarea', category: 'school' },
  study: { id: 'study', label: 'Estudio / Lectura / Evaluación', category: 'school' },
  parent_meeting: { id: 'parent_meeting', label: 'Reunión de apoderados', category: 'school' },
  school_event: { id: 'school_event', label: 'Otra actividad escolar', category: 'school' },
};

export const SPORT_RECREATION_TYPES = {
  training: { id: 'training', label: 'Entrenamiento (fútbol u otro deporte)', category: 'sport' },
  match: { id: 'match', label: 'Partido o campeonato', category: 'sport' },
  special: { id: 'special', label: 'Otra actividad deportiva o recreativa', category: 'other' },
};

export const SPORTS_TYPES = {
  ...SPORT_RECREATION_TYPES,
  ...SCHOOL_ACTIVITY_TYPES,
};

export const SCHOOL_ACTIVITY_TYPE_IDS = new Set(Object.keys(SCHOOL_ACTIVITY_TYPES));

export const PICKUP_BY_OPTIONS = ['Papá', 'Mamá', 'Otra persona'];

export function getIsoWeekday(dateStr) {
  const parsed = parseDateParts(dateStr);
  if (!parsed) return null;
  const d = new Date(parsed.utc);
  return ((d.getUTCDay() + 6) % 7) + 1; // 1 = Monday .. 7 = Sunday
}

export function createEmptyWeeklySchedule() {
  return WEEKDAYS.map((w) => ({
    weekday: w.weekday,
    label: w.label,
    enabled: false,
    entryTime: '',
    exitTime: '',
  }));
}

export function normalizeWeeklySchedule(items = []) {
  const byDay = new Map();
  for (const item of items || []) {
    const wd = Number(item?.weekday);
    if (wd >= 1 && wd <= 7) {
      byDay.set(wd, item);
    }
  }

  return WEEKDAYS.map((w) => {
    const raw = byDay.get(w.weekday) || {};
    const enabled = Boolean(raw.enabled);
    const entryTime = String(raw.entryTime || raw.entry_time || '').trim();
    const exitTime = String(raw.exitTime || raw.exit_time || '').trim();

    if (enabled) {
      const check = validateTimePair(entryTime, exitTime);
      if (!check.valid) {
        throw new Error(`${w.label}: ${check.reason}`);
      }
      if (exitTime <= entryTime) {
        throw new Error(`${w.label}: la hora de salida debe ser posterior a la entrada.`);
      }
    }

    return {
      weekday: w.weekday,
      label: w.label,
      enabled,
      entryTime: enabled ? entryTime : '',
      exitTime: enabled ? exitTime : '',
    };
  });
}

export function resolvePickupBy(preset, customText = '') {
  if (preset === 'Otra persona') {
    return String(customText || '').trim();
  }
  return String(preset || '').trim();
}

export function splitPickupBy(value = '') {
  const clean = String(value || '').trim();
  if (!clean) return { preset: 'Papá', custom: '' };
  if (PICKUP_BY_OPTIONS.includes(clean) && clean !== 'Otra persona') {
    return { preset: clean, custom: '' };
  }
  return { preset: 'Otra persona', custom: clean };
}

function toMinuteSegments(startTime, endTime) {
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) return [];
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  if (e > s) return [[s, e]];
  return [
    [s, 1440],
    [0, e],
  ];
}

export function timesOverlap(startA, endA, startB, endB) {
  const segA = toMinuteSegments(startA, endA);
  const segB = toMinuteSegments(startB, endB);
  for (const [a0, a1] of segA) {
    for (const [b0, b1] of segB) {
      if (a0 < b1 && b0 < a1) return true;
    }
  }
  return false;
}

export function indexExceptionsByTarget(exceptions = []) {
  const map = new Map();
  for (const ex of exceptions || []) {
    if (!ex?.target_kind || !ex?.target_id || !ex?.exception_date) continue;
    map.set(`${ex.target_kind}:${ex.target_id}:${ex.exception_date}`, ex);
  }
  return map;
}

export function expandActivitiesForDates({
  dates = [],
  school = null,
  pickups = [],
  sportsActivities = [],
  activityExceptions = [],
  visits = [],
} = {}) {
  const exMap = indexExceptionsByTarget(activityExceptions);
  const visitsById = new Map((visits || []).map((v) => [v.id, v]));
  const confirmedByDate = new Map();
  for (const v of visits || []) {
    if (v?.status === 'confirmed' && v?.visit_date) {
      const vEnd = resolveVisitEndDate(v);
      for (const d of getVisitDates(v)) {
        if (!confirmedByDate.has(d)) confirmedByDate.set(d, []);
        confirmedByDate.get(d).push({
          ...v,
          start_time: d === v.visit_date ? v.start_time : '00:00',
          end_time: d === vEnd ? v.end_time : '23:59',
        });
      }
    }
  }

  const results = [];

  for (const dateStr of dates) {
    const isoWd = getIsoWeekday(dateStr);
    if (!isoWd) continue;
    const confirmedVisitsToday = confirmedByDate.get(dateStr) || [];

    // 1. Horarios habituales del colegio
    if (school && Array.isArray(school.weekly_schedule)) {
      const dayRule = school.weekly_schedule.find((d) => Number(d.weekday) === isoWd && d.enabled);
      if (dayRule) {
        results.push({
          id: `school-${school.id || 'cfg'}-${dateStr}`,
          sourceEntityId: school.id || null,
          activity_date: dateStr,
          activity_type: 'school_schedule',
          title: `Clases · ${school.name}`,
          start_time: dayRule.entryTime,
          end_time: dayRule.exitTime,
          location: school.address || school.name,
          notes: school.notes || '',
          hasException: false,
          conflictWarning: '',
        });
      }
    }

    // 2. Retiros del colegio (individuales o recurrentes)
    for (const pk of pickups || []) {
      let matches = false;
      if (!pk.is_recurring) {
        matches = pk.pickup_date === dateStr;
      } else {
        matches =
          Number(pk.recurrence_weekday) === isoWd &&
          dateStr >= pk.pickup_date &&
          (!pk.recurrence_until || dateStr <= pk.recurrence_until) &&
          !(pk.coordination_status === 'suspended' && !pk.recurrence_until);
      }
      if (!matches) continue;

      const ex = exMap.get(`school_pickup:${pk.id}:${dateStr}`) || null;
      if (ex?.action === 'cancelled') continue;

      const pickupTime = ex?.override_start_time || pk.pickup_time;
      const pickupBy = ex?.override_pickup_by || pk.pickup_by;
      const pickupPlace = ex?.override_location || pk.pickup_place || school?.name || 'Colegio';
      const linkedVisit = pk.linked_visit_id ? visitsById.get(pk.linked_visit_id) || null : null;

      let coordinationLabel = 'Pendiente de coordinación (no genera visita)';
      if (linkedVisit) {
        const vStatus = VISIT_STATUS_META[linkedVisit.status]?.label || linkedVisit.status;
        coordinationLabel = `Asociado a visita (${vStatus})`;
      }

      let conflictWarning = '';
      for (const cv of confirmedVisitsToday) {
        if (
          cv.pickup_by &&
          pickupBy &&
          cv.pickup_by !== pickupBy &&
          String(cv.pickup_place || '').toLowerCase().includes('colegio')
        ) {
          conflictWarning = `Conflicto: visita confirmada indica retiro por ${cv.pickup_by}, retiro escolar indica ${pickupBy}.`;
          break;
        }
      }

      const endMinuteCheck = isValidTimeHHMM(pickupTime) ? pickupTime : '';

      results.push({
        id: `pickup-${pk.id}-${dateStr}`,
        sourceEntityId: pk.id,
        targetKind: 'school_pickup',
        activity_date: dateStr,
        activity_type: 'school_pickup',
        title: `Retiro colegio (${pickupBy})`,
        start_time: pickupTime,
        end_time: endMinuteCheck,
        location: pickupPlace,
        pickup_info: `Retira: ${pickupBy}${pk.destination ? ` → Destino: ${pk.destination}` : ''} · ${coordinationLabel}`,
        notes: ex?.notes || pk.notes || '',
        hasException: Boolean(ex),
        linkedVisitStatus: linkedVisit?.status || null,
        conflictWarning,
      });
    }

    // 3. Actividades deportivas (individuales y entrenamientos recurrentes)
    for (const act of sportsActivities || []) {
      let matches = false;
      if (!act.is_recurring) {
        matches = act.activity_date === dateStr;
      } else {
        matches =
          Number(act.recurrence_weekday) === isoWd &&
          dateStr >= act.activity_date &&
          (!act.effective_until || dateStr <= act.effective_until) &&
          !(act.recurrence_status !== 'active' && !act.effective_until);
      }
      if (!matches) continue;

      const ex = exMap.get(`sports_activity:${act.id}:${dateStr}`) || null;
      if (ex?.action === 'cancelled') continue;

      const startTime = ex?.override_start_time || act.start_time;
      const endTime = ex?.override_end_time || act.end_time;
      const location = ex?.override_location || act.location || '';
      const notes = ex?.notes || act.notes || '';

      let conflictWarning = '';
      for (const cv of confirmedVisitsToday) {
        if (timesOverlap(startTime, endTime, cv.start_time, cv.end_time)) {
          conflictWarning = `Coincide con visita confirmada (${cv.start_time}–${cv.end_time}). Revisa coordinación de traslado.`;
          break;
        }
      }

      results.push({
        id: `sport-${act.id}-${dateStr}`,
        sourceEntityId: act.id,
        targetKind: 'sports_activity',
        activity_date: dateStr,
        activity_type: act.activity_type,
        title: act.title,
        start_time: startTime,
        end_time: endTime,
        location,
        team_category: act.team_category || '',
        notes,
        isRecurring: Boolean(act.is_recurring),
        hasException: Boolean(ex),
        conflictWarning,
      });
    }
  }

  return results;
}

export function getUpcomingActivityPreview({
  todayStr = toLocalDateString(),
  days = 21,
  school = null,
  pickups = [],
  sportsActivities = [],
  activityExceptions = [],
  visits = [],
} = {}) {
  const dates = Array.from({ length: days }, (_, i) => addDays(todayStr, i));
  const upcoming = expandActivitiesForDates({
    dates,
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits,
  });

  const pastDates = Array.from({ length: 21 }, (_, i) => addDays(todayStr, -(i + 1)));
  const past = expandActivitiesForDates({
    dates: pastDates,
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits,
  });

  return {
    schoolDays: upcoming.filter((e) => e.activity_type === 'school_schedule'),
    upcomingPickups: upcoming.filter((e) => e.activity_type === 'school_pickup'),
    schoolActivities: upcoming.filter((e) => SCHOOL_ACTIVITY_TYPE_IDS.has(e.activity_type)),
    upcomingTrainings: upcoming.filter((e) => e.activity_type === 'training'),
    upcomingMatches: upcoming.filter((e) => e.activity_type === 'match' || e.activity_type === 'special'),
    conflicts: upcoming.filter((e) => Boolean(e.conflictWarning)),
    pastSports: past.filter(
      (e) =>
        e.activity_type === 'training' ||
        e.activity_type === 'match' ||
        e.activity_type === 'special' ||
        SCHOOL_ACTIVITY_TYPE_IDS.has(e.activity_type)
    ),
  };
}
