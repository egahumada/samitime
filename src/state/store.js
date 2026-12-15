const listeners = new Set();

const initialState = {
  ready: false,
  route: 'inicio', // 'inicio' | 'calendario' | 'visitas' | 'turnos' | 'configuracion'
  theme: 'light',
  session: null,
  profile: null,
  households: [],
  activeHousehold: null,
  householdRole: 'owner',
  isHouseholdOwner: true,
  isSharedActive: false,
  activeMode: 'individual',
  householdAccess: {
    loaded: false,
    members: [],
    invitations: [],
  },
  pendingInvite: null,
  recoveryMode: false,
  supabaseStatus: {
    checked: false,
    ok: false,
    message: 'Sin verificar',
  },
  shifts: {
    loaded: false,
    cycle: null,
    exceptions: [],
  },
  visits: {
    loaded: false,
    items: [],
    versionsByVisit: {},
    eventsByVisit: {},
    actorNames: {},
  },
  activities: {
    loaded: false,
    school: null,
    pickups: [],
    sportsActivities: [],
    activityExceptions: [],
  },
  calendarSources: {
    loaded: false,
    visits: [],
    activities: [],
    availability: [],
  },
  pwa: {
    canInstall: false,
    isStandalone: false,
    swRegistered: false,
    isIOS: false,
  },
};

let state = { ...initialState };

export function getState() {
  return state;
}

export function setState(patch) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...next };
  for (const listener of listeners) {
    listener(state);
  }
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
