import { CALENDAR_FILTER_KEYS, DEFAULT_CALENDAR_FILTERS } from '../domain/calendar.js';
import { getVisitsWorkspaceData } from './visits-db.js';
import { getActivitiesWorkspaceData } from './activities-db.js';

const FILTER_STORAGE_KEY = 'samitime.calendar.filters';
const LEGEND_STORAGE_KEY = 'samitime.calendar.legendOpen';

export function readStoredCalendarFilters() {
  if (typeof sessionStorage === 'undefined') {
    return { ...DEFAULT_CALENDAR_FILTERS };
  }
  try {
    const raw = sessionStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CALENDAR_FILTERS };
    const parsed = JSON.parse(raw);
    const out = { ...DEFAULT_CALENDAR_FILTERS };
    for (const key of CALENDAR_FILTER_KEYS) {
      if (typeof parsed[key] === 'boolean') {
        out[key] = parsed[key];
      }
    }
    return out;
  } catch {
    return { ...DEFAULT_CALENDAR_FILTERS };
  }
}

export function saveCalendarFilters(filters) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage quota errors
  }
}

export function readLegendOpenPreference() {
  if (typeof sessionStorage === 'undefined') return true;
  const raw = sessionStorage.getItem(LEGEND_STORAGE_KEY);
  return raw === 'false' ? false : true;
}

export function saveLegendOpenPreference(open) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(LEGEND_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

/**
 * Punto único de integración de fuentes externas para el Calendario General.
 * Consulta las visitas reales desde Supabase (Etapa 4) y deja preparadas
 * las actividades escolares/deportivas para etapas posteriores.
 */
export async function fetchExternalCalendarSources(session, { householdId = null } = {}) {
  let visits = [];
  let activitiesData = { school: null, pickups: [], sportsActivities: [], activityExceptions: [] };
  if (session?.access_token) {
    const [visitsRes, actRes] = await Promise.all([
      getVisitsWorkspaceData(session, { householdId }).catch(() => ({ visits: [] })),
      getActivitiesWorkspaceData(session, { householdId }).catch(() => activitiesData),
    ]);
    visits = visitsRes.visits || [];
    activitiesData = actRes;
  }
  return {
    visits,
    activities: [],
    ...activitiesData,
  };
}
