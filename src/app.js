import { getSupabaseConfig, saveSupabaseConfig } from './config.js';
import { getState, setState, subscribe } from './state/store.js';
import { applyTheme, getStoredTheme } from './services/theme.js';
import { initPwa, promptPwaInstall } from './services/pwa.js';
import {
  consumeAuthCallbackFromUrl,
  resendSignupConfirmation,
  restoreValidSession,
  sendPasswordRecovery,
  signInWithPassword,
  signOut,
  signUp,
  updatePassword,
} from './services/supabase-auth.js';
import {
  ensureIndividualWorkspace,
  logAuditEvent,
  testSupabaseConnection,
  upsertMyProfile,
} from './services/supabase-db.js';
import {
  deleteShiftCorrection,
  deleteShiftCycle,
  deleteShiftException,
  ensureManualAnchorCycle,
  getActiveShiftCycle,
  getShiftCorrections,
  getShiftCycles,
  getShiftExceptions,
  migrateLegacyCycleToManualMode,
  saveMonthManualShifts,
  saveShiftCycle,
  upsertShiftCorrection,
  upsertShiftException,
} from './services/shifts-db.js';
import {
  EXCEPTION_KINDS,
  SHIFT_TYPES,
  addDays,
  buildMonthManual6x2Plan,
  createDefaultPattern,
  formatMonthTitle,
  isManualCycle,
  isOffShiftType,
  resolveCycleForDate,
  toLocalDateString,
  validateTimePair,
} from './domain/shifts.js';
import {
  fetchExternalCalendarSources,
  readLegendOpenPreference,
  readStoredCalendarFilters,
  saveCalendarFilters,
  saveLegendOpenPreference,
} from './services/calendar-sources.js';
import {
  acceptProposalDigital,
  cancelVisit,
  createVisitProposal,
  deleteVisitProposal,
  getVisitsWorkspaceData,
  registerExternalAgreement,
  rejectProposal,
  requestVisitChange,
  sendDraftProposal,
} from './services/visits-db.js';
import {
  buildVisitShareText,
  calculateVisitDuration,
  detectExternalAgreementConflicts,
  resolvePlaceValue,
  resolveTransferPerson,
} from './domain/visits.js';
import {
  getActivitiesWorkspaceData,
  saveSchoolConfig,
  saveSchoolPickup,
  saveSportsActivity,
  suspendSchoolPickup,
  suspendSportsActivity,
  upsertActivityException,
} from './services/activities-db.js';
import { WEEKDAYS, resolvePickupBy } from './domain/activities.js';
import { resolveActiveHouseholdState } from './domain/household.js';
import {
  cancelHouseholdInvitation,
  createHouseholdInvitation,
  getHouseholdAccessOverview,
  getHouseholdAvailabilitySummary,
  getHouseholdSharedCalendarShifts,
  lookupHouseholdInvitation,
  respondHouseholdInvitation,
  revokeHouseholdMember,
  switchToIndividualMode,
  updateShiftSharingMode,
} from './services/household-db.js';
import { renderBottomNav, renderSidebar, renderTopBar } from './ui/components/navigation.js';
import { showToast } from './ui/components/toast.js';
import { renderAuthView } from './ui/views/auth-view.js';
import { renderHomeView } from './ui/views/home-view.js';
import { renderShiftsView } from './ui/views/shifts-view.js';
import { renderCalendarView } from './ui/views/calendar-view.js';
import { renderVisitsView } from './ui/views/visits-view.js';
import { renderActivitiesView } from './ui/views/activities-view.js';
import { renderSettingsView } from './ui/views/settings-view.js';
import { renderInviteModal } from './ui/views/invite-modal.js';
import { renderNotificationsModal } from './ui/views/notifications-modal.js';
import {
  buildCalendarExportData,
  buildCalendarWhatsAppSummary,
  buildConfirmedVisitsWhatsAppSummary,
} from './domain/export.js';
import {
  renderCalendarToPdf,
  renderCalendarToPng,
  shareExportedFileOrFallback,
  triggerFileDownload,
} from './services/calendar-export.js';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_CATEGORIES,
} from './domain/notifications.js';
import {
  dispatchLocalBrowserNotification,
  markAllNotificationsRead,
  markNotificationRead,
  requestBrowserNotificationPermission,
  saveNotificationPreferences,
  syncNotificationsWorkspace,
} from './services/notifications-db.js';
import {
  getPatternLockStatus,
  markAppLocked,
  markAppUnlocked,
  removePatternLock,
  savePatternLock,
  setPatternAutoLock,
  setPatternInactivityMinutes,
  shouldLockOnBootstrap,
  validatePatternPoints,
  verifyPatternLock,
} from './services/pattern-lock.js';
import { bindPatternPad } from './ui/components/pattern-pad.js';
import { renderLockView } from './ui/views/lock-view.js';
import { preloadSamiSprites } from './ui/components/sami-companion.js';
import { createSamiBehaviorController } from './services/sami-behavior.js';

function hasActiveModalOrEditing() {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('.modal-backdrop')) return true;
  const activeTag = document.activeElement?.tagName;
  return activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
}

const samiController = createSamiBehaviorController({
  onChange: () => {
    const st = getState();
    if (!st.ready || !st.session || st.appLock?.locked) return;
    if (st.route !== 'inicio' && st.route !== 'calendario') return;
    if (hasActiveModalOrEditing()) return;
    render(st);
  },
});

const PENDING_INVITE_KEY = 'samitime.pending_invite_token';

const VALID_ROUTES = new Set(['inicio', 'calendario', 'visitas', 'turnos', 'actividades', 'configuracion']);

let authUiState = {
  mode: 'login',
  busy: false,
  feedback: null,
  email: '',
  canResend: false,
  hasPendingInvite: false,
};

function createDefaultCalendarUi({ preservePreferences = false } = {}) {
  const todayStr = toLocalDateString();
  const [year, month] = todayStr.split('-').map(Number);
  return {
    viewMode: preservePreferences && calendarUiState?.viewMode ? calendarUiState.viewMode : 'month',
    year,
    month,
    selectedDate: todayStr,
    filters: preservePreferences && calendarUiState?.filters ? calendarUiState.filters : readStoredCalendarFilters(),
    legendOpen: preservePreferences && typeof calendarUiState?.legendOpen === 'boolean'
      ? calendarUiState.legendOpen
      : readLegendOpenPreference(),
    activeEventId: null,
    activeEventDate: null,
  };
}

const SHIFT_TIMES_STORAGE_KEY = 'samitime.shift_times';

function readStoredShiftTimes() {
  const defaults = {
    morning: { startTime: SHIFT_TYPES.morning.defaultStart, endTime: SHIFT_TYPES.morning.defaultEnd },
    afternoon: { startTime: SHIFT_TYPES.afternoon.defaultStart, endTime: SHIFT_TYPES.afternoon.defaultEnd },
    night: { startTime: SHIFT_TYPES.night.defaultStart, endTime: SHIFT_TYPES.night.defaultEnd },
  };
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(SHIFT_TIMES_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      morning: parsed?.morning?.startTime && parsed?.morning?.endTime ? parsed.morning : defaults.morning,
      afternoon: parsed?.afternoon?.startTime && parsed?.afternoon?.endTime ? parsed.afternoon : defaults.afternoon,
      night: parsed?.night?.startTime && parsed?.night?.endTime ? parsed.night : defaults.night,
    };
  } catch {
    return defaults;
  }
}

function saveStoredShiftTimes(times) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SHIFT_TIMES_STORAGE_KEY, JSON.stringify(times));
    }
  } catch {
    // Ignore storage error
  }
}

const initialTodayParts = toLocalDateString().split('-').map(Number);

let shiftsUiState = {
  editorYear: initialTodayParts[0],
  editorMonth: initialTodayParts[1],
  activeBrush: 'morning',
  showDefaultTimes: false,
  quickOpen: false,
  quickStartDay: 1,
  quickShiftType: 'morning',
  quickPosition: 1,
  quickRotation: 'forward',
  shiftTimes: readStoredShiftTimes(),
  customBrush: { label: 'Especial', startTime: '08:00', endTime: '17:00' },
  draftMonthKey: null,
  draftMonthEntries: null,
  draftDirty: false,
  editingCycle: false,
  editingCycleId: null,
  busy: false,
  draftStartDate: '',
  draftRotationMode: 'forward',
  draftPattern: null,
  editMode: 'exception',
  exceptionDate: null,
  existingException: null,
  existingCorrection: null,
  formKind: null,
  formShiftType: null,
  formStartTime: null,
  formEndTime: null,
  formCustomLabel: null,
  formNotes: null,
  corrShiftType: null,
  corrStartTime: null,
  corrEndTime: null,
  corrCustomLabel: null,
  corrNotes: null,
};

let calendarUiState = createDefaultCalendarUi();

let visitsUiState = {
  busy: false,
  formMode: null, // 'proposal' | 'external' | 'change'
  formDraft: null,
  detailVisitId: null,
  shareVisitId: null,
  shareConfirmedOpen: false,
  historyFilter: 'all',
};

let exportUiState = {
  open: false,
  period: 'week',
  customStart: '',
  customEnd: '',
  audience: 'family',
  busy: false,
  lastFallbackNotice: '',
};

let notificationsUiState = {
  open: false,
  busy: false,
};

let activitiesUiState = {
  busy: false,
  schoolModalOpen: false,
  pickupModalOpen: false,
  pickupDraft: null,
  sportModalOpen: false,
  sportModalScope: null,
  sportDraft: null,
  exceptionContext: null,
};

let settingsUiState = {
  busy: false,
  selectedMode: null,
  lastCreatedInvite: null,
  patternModalOpen: false,
  patternStep: 1,
  patternFirstDraft: [],
  patternFeedback: null,
};

let lockUiState = {
  busy: false,
  feedback: null,
  drawnPoints: [],
  reason: 'manual',
};

let inactivityTimerId = null;

function resetInactivityLockTimer() {
  if (typeof window === 'undefined') return;
  if (inactivityTimerId) {
    clearTimeout(inactivityTimerId);
    inactivityTimerId = null;
  }
  const st = getState();
  const minutes = Number(st.appLock?.inactivityMinutes || 0);
  if (!st.session || !st.appLock?.configured || st.appLock?.locked || minutes <= 0) {
    return;
  }
  inactivityTimerId = setTimeout(() => {
    const cur = getState();
    const uid = cur.session?.user?.id;
    if (!uid || !cur.appLock?.configured || cur.appLock?.locked) return;
    markAppLocked(uid);
    lockUiState = { busy: false, feedback: null, drawnPoints: [], reason: 'inactivity' };
    setState({
      appLock: {
        ...getPatternLockStatus(uid),
        locked: true,
      },
    });
  }, minutes * 60 * 1000);
}

function getCurrentHouseholdId() {
  const st = getState();
  return st.activeHousehold?.id || st.households?.[0]?.id || null;
}

function isCurrentUserOwner() {
  return getState().isHouseholdOwner !== false;
}

function capturePendingInviteFromUrl() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search || '');
  const rawToken = params.get('invite');
  if (rawToken && rawToken.trim()) {
    try {
      sessionStorage.setItem(PENDING_INVITE_KEY, rawToken.trim());
    } catch {
      // Ignore storage error
    }
    params.delete('invite');
    const qs = params.toString();
    window.history.replaceState({}, document.title, window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    return rawToken.trim();
  }
  try {
    return sessionStorage.getItem(PENDING_INVITE_KEY) || null;
  } catch {
    return null;
  }
}

function clearPendingInviteToken() {
  try {
    sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // Ignore
  }
}

function getRouteFromHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
  return VALID_ROUTES.has(raw) ? raw : 'inicio';
}

function navigateTo(route) {
  const target = VALID_ROUTES.has(route) ? route : 'inicio';
  if (window.location.hash !== `#/${target}`) {
    window.history.replaceState({}, '', `#/${target}`);
  }
  setState({ route: target });
  if (target === 'calendario' && !isCurrentUserOwner() && getState().isSharedActive) {
    refreshAvailabilityForVisibleRange();
  }
}

async function loadUserShifts(session, householdId = null, isSharedActive = false) {
  try {
    const todayStr = toLocalDateString();
    const startAvail = addDays(todayStr, -35);
    const endAvail = addDays(todayStr, 55);
    const [cycles, corrections, exceptions, visitsData, activitiesData, accessData, sharedShiftsData, availData] = await Promise.all([
      getShiftCycles(session),
      getShiftCorrections(session).catch(() => []),
      getShiftExceptions(session),
      getVisitsWorkspaceData(session, { householdId }).catch(() => ({
        visits: [],
        versionsByVisit: {},
        eventsByVisit: {},
        actorNames: {},
      })),
      getActivitiesWorkspaceData(session, { householdId }).catch(() => ({
        school: null,
        pickups: [],
        sportsActivities: [],
        activityExceptions: [],
      })),
      getHouseholdAccessOverview(session, householdId).catch(() => ({
        members: [],
        invitations: [],
      })),
      isSharedActive
        ? getHouseholdSharedCalendarShifts(session, {
            householdId,
            startDate: startAvail,
            endDate: endAvail,
          }).catch(() => [])
        : Promise.resolve([]),
      isSharedActive
        ? getHouseholdAvailabilitySummary(session, {
            householdId,
            startDate: startAvail,
            endDate: endAvail,
          }).catch(() => [])
        : Promise.resolve([]),
    ]);
    let finalCycles = cycles;
    let finalCorrections = corrections;
    if (
      isCurrentUserOwner() &&
      Array.isArray(finalCycles) &&
      finalCycles.some((c) => !isManualCycle(c))
    ) {
      const migrated = await migrateLegacyCycleToManualMode(session, {
        householdId,
        todayStr,
        cycles: finalCycles,
        corrections: finalCorrections,
        exceptions,
      }).catch(() => null);
      if (migrated) {
        finalCycles = migrated.cycles;
        finalCorrections = migrated.corrections;
      }
    }

    const activeCycle =
      finalCycles.find(isManualCycle) ||
      resolveCycleForDate(todayStr, finalCycles) ||
      finalCycles[finalCycles.length - 1] ||
      null;
    shiftsUiState = {
      ...shiftsUiState,
      draftMonthKey: null,
      draftMonthEntries: null,
      draftDirty: false,
    };
    setState({
      shifts: {
        loaded: true,
        cycle: activeCycle,
        cycles: finalCycles,
        corrections: finalCorrections,
        exceptions,
      },
      visits: {
        loaded: true,
        items: visitsData.visits || [],
        versionsByVisit: visitsData.versionsByVisit || {},
        eventsByVisit: visitsData.eventsByVisit || {},
        actorNames: visitsData.actorNames || {},
      },
      activities: {
        loaded: true,
        school: activitiesData.school || null,
        pickups: activitiesData.pickups || [],
        sportsActivities: activitiesData.sportsActivities || [],
        activityExceptions: activitiesData.activityExceptions || [],
      },
      householdAccess: {
        loaded: true,
        members: accessData.members || [],
        invitations: accessData.invitations || [],
      },
      calendarSources: {
        loaded: true,
        visits: visitsData.visits || [],
        activities: [],
        school: activitiesData.school || null,
        pickups: activitiesData.pickups || [],
        sportsActivities: activitiesData.sportsActivities || [],
        activityExceptions: activitiesData.activityExceptions || [],
        sharedShifts: sharedShiftsData || [],
        availability: availData || [],
      },
    });
    await refreshNotificationsState();
  } catch {
    setState({
      shifts: {
        loaded: true,
        cycle: null,
        corrections: [],
        exceptions: [],
      },
      visits: {
        loaded: true,
        items: [],
        versionsByVisit: {},
        eventsByVisit: {},
        actorNames: {},
      },
      activities: {
        loaded: true,
        school: null,
        pickups: [],
        sportsActivities: [],
        activityExceptions: [],
      },
      householdAccess: {
        loaded: true,
        members: [],
        invitations: [],
      },
      calendarSources: {
        loaded: true,
        visits: [],
        activities: [],
        sharedShifts: [],
        availability: [],
      },
    });
  }
}

async function refreshActivitiesState() {
  const { session } = getState();
  if (!session?.access_token) return;
  const householdId = getCurrentHouseholdId();
  const data = await getActivitiesWorkspaceData(session, { householdId });
  setState({
    activities: {
      loaded: true,
      school: data.school || null,
      pickups: data.pickups || [],
      sportsActivities: data.sportsActivities || [],
      activityExceptions: data.activityExceptions || [],
    },
    calendarSources: {
      ...getState().calendarSources,
      school: data.school || null,
      pickups: data.pickups || [],
      sportsActivities: data.sportsActivities || [],
      activityExceptions: data.activityExceptions || [],
    },
  });
  await refreshNotificationsState();
}

async function refreshVisitsState() {
  const { session } = getState();
  if (!session?.access_token) return;
  const householdId = getCurrentHouseholdId();
  const visitsData = await getVisitsWorkspaceData(session, { householdId });
  setState({
    visits: {
      loaded: true,
      items: visitsData.visits || [],
      versionsByVisit: visitsData.versionsByVisit || {},
      eventsByVisit: visitsData.eventsByVisit || {},
      actorNames: visitsData.actorNames || {},
    },
    calendarSources: {
      ...getState().calendarSources,
      visits: visitsData.visits || [],
    },
  });
  await refreshNotificationsState();
}

async function refreshNotificationsState() {
  const st = getState();
  const session = st.session;
  if (!session?.access_token) return;
  const householdId = getCurrentHouseholdId();
  try {
    const res = await syncNotificationsWorkspace(session, {
      householdId,
      visits: st.visits?.items || [],
      school: st.activities?.school || null,
      pickups: st.activities?.pickups || [],
      sportsActivities: st.activities?.sportsActivities || [],
      activityExceptions: st.activities?.activityExceptions || [],
      todayStr: toLocalDateString(),
    });
    setState({
      notifications: {
        loaded: true,
        items: res.items || [],
        preferences: res.preferences || { ...DEFAULT_NOTIFICATION_PREFERENCES },
      },
    });
    const newestUnread = (res.items || []).find((n) => !n.read_at);
    if (newestUnread) {
      await dispatchLocalBrowserNotification(newestUnread, res.preferences);
    }
  } catch {
    // Keep existing notification state if sync temporarily unavailable
  }
}

let lastMemberSyncAt = 0;

async function refreshAvailabilityForVisibleRange({ showFeedback = false, includeSharedData = false } = {}) {
  const { session, isSharedActive, isHouseholdOwner, calendarSources } = getState();
  const householdId = getCurrentHouseholdId();
  if (!session || !householdId || !isSharedActive || isHouseholdOwner !== false) {
    return;
  }
  const baseDate = `${calendarUiState.year}-${String(calendarUiState.month).padStart(2, '0')}-15`;
  const startDate = addDays(baseDate, -25);
  const endDate = addDays(baseDate, 35);
  lastMemberSyncAt = Date.now();
  try {
    const [sharedShiftsData, availData, visitsData, activitiesData] = await Promise.all([
      getHouseholdSharedCalendarShifts(session, {
        householdId,
        startDate,
        endDate,
      }),
      getHouseholdAvailabilitySummary(session, {
        householdId,
        startDate,
        endDate,
      }).catch(() => null),
      includeSharedData
        ? getVisitsWorkspaceData(session, { householdId }).catch(() => null)
        : Promise.resolve(null),
      includeSharedData
        ? getActivitiesWorkspaceData(session, { householdId }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const prevShifts = Array.isArray(calendarSources?.sharedShifts) ? calendarSources.sharedShifts : [];
    const mergedShifts = Array.isArray(sharedShiftsData)
      ? [
          ...prevShifts.filter((s) => s.shift_date < startDate || s.shift_date > endDate),
          ...sharedShiftsData,
        ]
      : prevShifts;

    const prevAvail = Array.isArray(calendarSources?.availability) ? calendarSources.availability : [];
    const mergedAvail = Array.isArray(availData)
      ? [
          ...prevAvail.filter((a) => a.availability_date < startDate || a.availability_date > endDate),
          ...availData,
        ]
      : prevAvail;

    const patch = {
      calendarSources: {
        ...calendarSources,
        sharedShifts: mergedShifts,
        availability: mergedAvail,
        ...(visitsData ? { visits: visitsData.visits || [] } : {}),
        ...(activitiesData
          ? {
              school: activitiesData.school || null,
              pickups: activitiesData.pickups || [],
              sportsActivities: activitiesData.sportsActivities || [],
              activityExceptions: activitiesData.activityExceptions || [],
            }
          : {}),
      },
    };
    if (visitsData) {
      patch.visits = {
        loaded: true,
        items: visitsData.visits || [],
        versionsByVisit: visitsData.versionsByVisit || {},
        eventsByVisit: visitsData.eventsByVisit || {},
        actorNames: visitsData.actorNames || {},
      };
    }
    if (activitiesData) {
      patch.activities = {
        loaded: true,
        school: activitiesData.school || null,
        pickups: activitiesData.pickups || [],
        sportsActivities: activitiesData.sportsActivities || [],
        activityExceptions: activitiesData.activityExceptions || [],
      };
    }
    setState(patch);
    if (showFeedback) {
      showToast('Calendario actualizado con los últimos cambios.');
    }
  } catch (err) {
    if (showFeedback) {
      showToast(err.message || 'No se pudo sincronizar el calendario.', { variant: 'error' });
    }
  }
}

async function hydrateAuthenticatedUser(session) {
  try {
    const { profile, households } = await ensureIndividualWorkspace(session);
    const preferredTheme = profile?.theme_preference;
    if (preferredTheme === 'light' || preferredTheme === 'dark') {
      applyTheme(preferredTheme);
      setState({ theme: preferredTheme });
    }
    const hhState = resolveActiveHouseholdState(session.user?.id, profile, households);
    const patternStatus = getPatternLockStatus(session.user?.id);
    const locked = shouldLockOnBootstrap(session.user?.id);
    setState({
      session,
      profile,
      households,
      activeHousehold: hhState.activeHousehold,
      isSharedActive: hhState.isSharedActive,
      isHouseholdOwner: hhState.isOwner,
      householdRole: hhState.myRole,
      activeMode: hhState.effectiveMode,
      appLock: {
        ...patternStatus,
        locked,
      },
    });
    await loadUserShifts(session, hhState.activeHousehold?.id || null, hhState.isSharedActive);

    if (typeof window !== 'undefined') {
      const doPreload = () => preloadSamiSprites();
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(doPreload, { timeout: 1500 });
      } else {
        setTimeout(doPreload, 300);
      }
    }
    if (!locked) {
      samiController.triggerContextualEvent('app_enter');
    }

    const pendingToken = capturePendingInviteFromUrl();
    if (pendingToken) {
      try {
        const preview = await lookupHouseholdInvitation(session, pendingToken);
        setState({ pendingInvite: { ...preview, raw_token: pendingToken } });
      } catch (err) {
        setState({
          pendingInvite: { found: false, reason: err.message, raw_token: pendingToken },
        });
      }
    }
  } catch (err) {
    setState({
      session,
      profile: {
        id: session.user?.id,
        email: session.user?.email,
        display_name: session.user?.email?.split('@')[0] || 'Usuario',
        active_mode: 'individual',
      },
      households: [],
      activeHousehold: null,
      isSharedActive: false,
      isHouseholdOwner: true,
      householdRole: 'owner',
      activeMode: 'individual',
    });
    showToast(err.message || 'Sesión iniciada, pero faltó sincronizar perfil.', { variant: 'error' });
  }
}

async function refreshConnectionStatus() {
  const status = await testSupabaseConnection();
  setState({ supabaseStatus: status });
  return status;
}

async function handleThemeChange(nextTheme) {
  const applied = applyTheme(nextTheme);
  setState({ theme: applied });
  const { session } = getState();
  if (session?.access_token) {
    try {
      const profile = await upsertMyProfile(session, { theme_preference: applied });
      setState({ profile });
    } catch {
      // Local theme remains applied even if offline
    }
  }
}

function render(state) {
  const root = document.getElementById('app');
  if (!root) return;

  if (!state.ready) {
    return;
  }

  if (!state.session || state.recoveryMode) {
    root.innerHTML = renderAuthView(state, authUiState);
    bindEvents();
    return;
  }

  if (state.appLock?.locked) {
    root.innerHTML = renderLockView(state, lockUiState);
    bindEvents();
    return;
  }

  const samiSnapshot = samiController.getSnapshot();
  let viewHtml = '';
  if (state.route === 'inicio') {
    viewHtml = renderHomeView(state, samiSnapshot);
  } else if (state.route === 'turnos') {
    viewHtml = renderShiftsView(state, shiftsUiState);
  } else if (state.route === 'calendario') {
    viewHtml = renderCalendarView(state, calendarUiState, shiftsUiState, exportUiState, samiSnapshot);
  } else if (state.route === 'visitas') {
    viewHtml = renderVisitsView(state, visitsUiState);
  } else if (state.route === 'actividades') {
    viewHtml = renderActivitiesView(state, activitiesUiState);
  } else if (state.route === 'configuracion') {
    viewHtml = renderSettingsView(state, settingsUiState, samiSnapshot);
  } else {
    viewHtml = renderHomeView(state, samiSnapshot);
  }

  root.innerHTML = `
    <div class="app-shell">
      ${renderSidebar(state)}
      <div class="main-column">
        ${renderTopBar(state)}
        <main id="main-content">${viewHtml}</main>
      </div>
      ${renderBottomNav(state)}
      ${renderInviteModal(state, settingsUiState.busy)}
      ${renderNotificationsModal(state, notificationsUiState)}
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      samiController.noteUserActivity();
      navigateTo(btn.getAttribute('data-nav'));
    });
  });

  document.querySelectorAll('[data-open-pending-visit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const visitId = btn.getAttribute('data-open-pending-visit');
      if (!visitId) return;
      samiController.noteUserActivity();
      visitsUiState = {
        ...visitsUiState,
        detailVisitId: visitId,
        formMode: null,
        formDraft: null,
      };
      navigateTo('visitas');
    });
  });

  document.querySelectorAll('[data-sami-tap="true"]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      samiController.triggerManualReaction();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        samiController.triggerManualReaction();
      }
    });
  });

  document.getElementById('btn-sami-toggle-anim')?.addEventListener('click', () => {
    const cur = samiController.getSnapshot();
    const next = samiController.updatePreferences({ animationsEnabled: !cur.userAnimationsSetting });
    render(getState());
    showToast(next.userAnimationsSetting ? 'Animaciones de Sami activadas.' : 'Animaciones de Sami pausadas.');
  });

  document.getElementById('btn-sami-hide')?.addEventListener('click', () => {
    samiController.updatePreferences({ visible: false });
    render(getState());
  });

  document.getElementById('btn-sami-show')?.addEventListener('click', () => {
    samiController.updatePreferences({ visible: true });
    samiController.triggerContextualEvent('app_enter');
    render(getState());
  });

  document.getElementById('chk-sami-visible')?.addEventListener('change', (e) => {
    samiController.updatePreferences({ visible: Boolean(e.currentTarget.checked) });
    render(getState());
  });

  document.getElementById('chk-sami-animations')?.addEventListener('change', (e) => {
    samiController.updatePreferences({ animationsEnabled: Boolean(e.currentTarget.checked) });
    render(getState());
  });

  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    const next = getState().theme === 'dark' ? 'light' : 'dark';
    handleThemeChange(next);
  });

  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleThemeChange(btn.getAttribute('data-theme-choice'));
    });
  });

  document.querySelectorAll('[data-auth-mode]').forEach((tab) => {
    tab.addEventListener('click', () => {
      authUiState = {
        ...authUiState,
        mode: tab.getAttribute('data-auth-mode'),
        busy: false,
        feedback: null,
      };
      render(getState());
    });
  });

  document.getElementById('form-supabase-config')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      saveSupabaseConfig({
        supabaseUrl: form.get('supabaseUrl'),
        supabaseAnonKey: form.get('supabaseAnonKey'),
      });
      const status = await refreshConnectionStatus();
      authUiState = {
        ...authUiState,
        feedback: {
          type: status.ok ? 'success' : 'warning',
          text: status.ok
            ? 'Configuración guardada y conexión verificada con Supabase.'
            : `Configuración guardada, pero la prueba respondió: ${status.message}`,
        },
      };
      render(getState());
    } catch (err) {
      authUiState = {
        ...authUiState,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = form.get('email');
    const password = form.get('password');
    const remember = Boolean(document.getElementById('login-remember')?.checked);

    authUiState = { ...authUiState, busy: true, feedback: null, email: String(email || '') };
    render(getState());

    try {
      const session = await signInWithPassword({ email, password, remember });
      authUiState = { mode: 'login', busy: false, feedback: null, email: '', canResend: false };
      if (session?.user?.id) {
        markAppUnlocked(session.user.id);
      }
      navigateTo('inicio');
      await hydrateAuthenticatedUser(session);
      logAuditEvent(session, {
        householdId: getCurrentHouseholdId(),
        action: 'auth.login',
        entityType: 'session',
      }).catch(() => {});
      showToast('Sesión iniciada correctamente.');
    } catch (err) {
      const needsConfirm = err.message.toLowerCase().includes('confirmar tu correo');
      authUiState = {
        ...authUiState,
        busy: false,
        canResend: needsConfirm,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('btn-resend-confirmation')?.addEventListener('click', async () => {
    const emailInput = document.getElementById('login-email');
    const email = String(emailInput?.value || authUiState.email || '').trim();
    if (!email) {
      authUiState = {
        ...authUiState,
        feedback: { type: 'warning', text: 'Escribe tu correo arriba para reenviar la confirmación.' },
      };
      render(getState());
      return;
    }

    authUiState = { ...authUiState, busy: true, email };
    render(getState());

    try {
      await resendSignupConfirmation({ email });
      authUiState = {
        ...authUiState,
        busy: false,
        canResend: true,
        feedback: {
          type: 'success',
          text: 'Reenviamos el correo de confirmación. Revisa tu bandeja de entrada o spam.',
        },
      };
      render(getState());
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-signup')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fullName = form.get('fullName');
    const email = form.get('email');
    const password = form.get('password');

    authUiState = { ...authUiState, busy: true, feedback: null, email: String(email || '') };
    render(getState());

    try {
      const result = await signUp({ email, password, fullName });
      if (result.session) {
        authUiState = { mode: 'login', busy: false, feedback: null, email: '', canResend: false };
        await hydrateAuthenticatedUser(result.session);
        navigateTo('inicio');
        showToast('Cuenta creada en modo individual.');
      } else {
        authUiState = {
          mode: 'login',
          busy: false,
          email: String(email || ''),
          canResend: true,
          feedback: {
            type: 'success',
            text: 'Cuenta creada. Revisa tu correo para confirmar tu acceso antes de entrar.',
          },
        };
        render(getState());
      }
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-recover')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = form.get('email');

    authUiState = { ...authUiState, busy: true, feedback: null };
    render(getState());

    try {
      await sendPasswordRecovery({ email });
      authUiState = {
        mode: 'recover',
        busy: false,
        feedback: {
          type: 'success',
          text: 'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.',
        },
      };
      render(getState());
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-update-password')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const newPassword = form.get('newPassword');
    const session = getState().session;

    authUiState = { ...authUiState, busy: true, feedback: null };
    render(getState());

    try {
      await updatePassword({ accessToken: session.access_token, newPassword });
      authUiState = { mode: 'login', busy: false, feedback: null };
      setState({ recoveryMode: false });
      await hydrateAuthenticatedUser(session);
      navigateTo('inicio');
      showToast('Contraseña actualizada correctamente.');
    } catch (err) {
      authUiState = {
        ...authUiState,
        busy: false,
        feedback: { type: 'error', text: err.message },
      };
      render(getState());
    }
  });

  document.getElementById('form-profile')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fullName = String(form.get('fullName') || '').trim();
    const displayName = String(form.get('displayName') || '').trim();
    const { session, households } = getState();
    if (!session) return;

    try {
      const profile = await upsertMyProfile(session, {
        full_name: fullName,
        display_name: displayName || fullName.split(/\s+/)[0] || '',
      });
      await logAuditEvent(session, {
        householdId: getCurrentHouseholdId(),
        action: 'profile.updated',
        entityType: 'profile',
        entityId: session.user?.id || null,
      }).catch(() => {});
      setState({ profile });
      showToast('Perfil actualizado.');
    } catch (err) {
      showToast(err.message || 'No se pudo guardar el perfil.', { variant: 'error' });
    }
  });

  document.getElementById('btn-test-supabase')?.addEventListener('click', async () => {
    const status = await refreshConnectionStatus();
    showToast(status.message, { variant: status.ok ? 'info' : 'error' });
  });

  document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
    const choice = await promptPwaInstall();
    if (choice.outcome === 'accepted') {
      showToast('SamiTime instalado en tu dispositivo.');
    }
  });

  async function performLogout() {
    const { session } = getState();
    if (session) {
      await logAuditEvent(session, {
        householdId: getCurrentHouseholdId(),
        action: 'auth.logout',
        entityType: 'session',
      }).catch(() => {});
      if (session.user?.id) {
        markAppUnlocked(session.user.id);
      }
    }
    await signOut({ session });
    authUiState = { mode: 'login', busy: false, feedback: null, email: '', canResend: false };
    shiftsUiState = {
      editingCycle: false,
      busy: false,
      draftStartDate: '',
      draftPattern: null,
      editMode: 'exception',
      exceptionDate: null,
      existingException: null,
      existingCorrection: null,
      formKind: null,
      formShiftType: null,
      formStartTime: null,
      formEndTime: null,
      formCustomLabel: null,
      formNotes: null,
      corrShiftType: null,
      corrStartTime: null,
      corrEndTime: null,
      corrCustomLabel: null,
      corrNotes: null,
    };
    calendarUiState = createDefaultCalendarUi();
    visitsUiState = {
      busy: false,
      formMode: null,
      formDraft: null,
      detailVisitId: null,
      shareVisitId: null,
      shareConfirmedOpen: false,
      historyFilter: 'all',
    };
    exportUiState = {
      open: false,
      period: 'week',
      customStart: '',
      customEnd: '',
      audience: 'family',
      busy: false,
      lastFallbackNotice: '',
    };
    notificationsUiState = {
      open: false,
      busy: false,
    };
    activitiesUiState = {
      busy: false,
      schoolModalOpen: false,
      pickupModalOpen: false,
      pickupDraft: null,
      sportModalOpen: false,
      sportDraft: null,
      exceptionContext: null,
    };
    settingsUiState = {
      busy: false,
      selectedMode: null,
      lastCreatedInvite: null,
      patternModalOpen: false,
      patternStep: 1,
      patternFirstDraft: [],
      patternFeedback: null,
    };
    lockUiState = {
      busy: false,
      feedback: null,
      drawnPoints: [],
      reason: 'manual',
    };
    if (inactivityTimerId) {
      clearTimeout(inactivityTimerId);
      inactivityTimerId = null;
    }
    setState({
      session: null,
      profile: null,
      households: [],
      activeHousehold: null,
      isSharedActive: false,
      isHouseholdOwner: true,
      householdRole: 'owner',
      activeMode: 'individual',
      householdAccess: { loaded: false, members: [], invitations: [] },
      pendingInvite: null,
      shifts: { loaded: false, cycle: null, corrections: [], exceptions: [] },
      visits: { loaded: false, items: [], versionsByVisit: {}, eventsByVisit: {}, actorNames: {} },
      activities: { loaded: false, school: null, pickups: [], sportsActivities: [], activityExceptions: [] },
      calendarSources: { loaded: false, visits: [], activities: [], sharedShifts: [], availability: [] },
      notifications: { loaded: false, items: [], preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES } },
      appLock: { configured: false, locked: false, autoLockOnStart: false, inactivityMinutes: 0, failedAttempts: 0, lockedUntilMs: 0 },
      recoveryMode: false,
      route: 'inicio',
    });
    window.history.replaceState({}, '', window.location.pathname);
    showToast('Sesión cerrada de forma segura.');
  }

  document.getElementById('btn-logout')?.addEventListener('click', performLogout);
  document.getElementById('btn-lock-logout')?.addEventListener('click', performLogout);

  bindPatternLockEvents();
  bindShiftsAndCalendarEvents();
  bindExportAndShareEvents();
  bindVisitsEvents();
  bindActivitiesEvents();
  bindSettingsAndInviteEvents();
  bindNotificationsEvents();
}

function bindPatternLockEvents() {
  const lockBoard = document.getElementById('lock-pattern-board');
  if (lockBoard) {
    let latestPoints = [...(lockUiState.drawnPoints || [])];
    const tryUnlock = async (pts) => {
      const { session } = getState();
      const userId = session?.user?.id;
      if (!userId) return;
      lockUiState = { ...lockUiState, busy: true, drawnPoints: pts };
      const result = await verifyPatternLock({ userId, points: pts });
      if (result.ok) {
        lockUiState = { busy: false, feedback: null, drawnPoints: [], reason: 'manual' };
        setState({
          appLock: {
            ...getPatternLockStatus(userId),
            locked: false,
          },
        });
        resetInactivityLockTimer();
        showToast('SamiTime desbloqueado.');
        samiController.triggerContextualEvent('app_enter');
      } else {
        lockUiState = {
          ...lockUiState,
          busy: false,
          drawnPoints: [],
          feedback: { type: 'error', text: result.reason },
        };
        setState({
          appLock: {
            ...getPatternLockStatus(userId),
            locked: true,
          },
        });
      }
    };

    bindPatternPad({
      idPrefix: 'lock-pattern',
      minNodes: 4,
      onChange: (pts) => {
        latestPoints = pts;
        lockUiState.drawnPoints = pts;
      },
      onComplete: (pts, ctrl) => {
        const validation = validatePatternPoints(pts);
        if (!validation.valid) {
          ctrl?.markError?.();
          lockUiState = {
            ...lockUiState,
            drawnPoints: [],
            feedback: { type: 'error', text: validation.reason },
          };
          render(getState());
          return;
        }
        tryUnlock(validation.points);
      },
    });

    document.getElementById('btn-verify-pattern')?.addEventListener('click', () => {
      tryUnlock(latestPoints);
    });
  }

  const triggerManualLock = () => {
    const userId = getState().session?.user?.id;
    if (!userId) return;
    const status = getPatternLockStatus(userId);
    if (!status.configured) {
      showToast('Configura primero tu patrón 3×3.', { variant: 'warning' });
      return;
    }
    markAppLocked(userId);
    lockUiState = { busy: false, feedback: null, drawnPoints: [] };
    setState({
      appLock: {
        ...status,
        locked: true,
      },
    });
  };

  document.getElementById('btn-lock-app')?.addEventListener('click', triggerManualLock);
  document.getElementById('btn-lock-now')?.addEventListener('click', triggerManualLock);

  document.getElementById('btn-open-pattern-setup')?.addEventListener('click', () => {
    settingsUiState = {
      ...settingsUiState,
      patternModalOpen: true,
      patternStep: 1,
      patternFirstDraft: [],
      patternFeedback: null,
    };
    render(getState());
  });

  document.getElementById('btn-close-pattern-setup')?.addEventListener('click', () => {
    settingsUiState = {
      ...settingsUiState,
      patternModalOpen: false,
      patternStep: 1,
      patternFirstDraft: [],
      patternFeedback: null,
    };
    render(getState());
  });

  document.getElementById('pattern-setup-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'pattern-setup-backdrop') {
      settingsUiState = {
        ...settingsUiState,
        patternModalOpen: false,
        patternStep: 1,
        patternFirstDraft: [],
        patternFeedback: null,
      };
      render(getState());
    }
  });

  document.getElementById('chk-pattern-autolock')?.addEventListener('change', (e) => {
    const userId = getState().session?.user?.id;
    if (!userId) return;
    const status = setPatternAutoLock({
      userId,
      autoLockOnStart: Boolean(e.currentTarget.checked),
    });
    setState({
      appLock: {
        ...status,
        locked: false,
      },
    });
    showToast(status.autoLockOnStart ? 'Pedirá patrón al abrir SamiTime.' : 'Bloqueo automático al iniciar desactivado.');
  });

  document.getElementById('select-pattern-inactivity')?.addEventListener('change', (e) => {
    const userId = getState().session?.user?.id;
    if (!userId) return;
    const mins = Number(e.currentTarget.value || 0);
    const status = setPatternInactivityMinutes({
      userId,
      inactivityMinutes: mins,
    });
    setState({
      appLock: {
        ...status,
        locked: false,
      },
    });
    resetInactivityLockTimer();
    showToast(
      mins > 0
        ? `Bloqueo por inactividad configurado a ${mins} minuto${mins === 1 ? '' : 's'}.`
        : 'Bloqueo automático por inactividad desactivado.'
    );
  });

  document.getElementById('btn-disable-pattern')?.addEventListener('click', () => {
    const userId = getState().session?.user?.id;
    if (!userId) return;
    removePatternLock(userId);
    setState({
      appLock: {
        configured: false,
        locked: false,
        autoLockOnStart: false,
        failedAttempts: 0,
        lockedUntilMs: 0,
      },
    });
    showToast('Patrón de bloqueo desactivado.');
  });

  const setupBoard = document.getElementById('setup-pattern-board');
  if (setupBoard) {
    let setupPoints = [];
    bindPatternPad({
      idPrefix: 'setup-pattern',
      minNodes: 4,
      onChange: (pts) => {
        setupPoints = pts;
      },
    });

    document.getElementById('btn-setup-pattern-back')?.addEventListener('click', () => {
      settingsUiState = {
        ...settingsUiState,
        patternStep: 1,
        patternFirstDraft: [],
        patternFeedback: null,
      };
      render(getState());
    });

    document.getElementById('btn-setup-pattern-confirm')?.addEventListener('click', async () => {
      const userId = getState().session?.user?.id;
      if (!userId) return;
      const check = validatePatternPoints(setupPoints);
      if (!check.valid) {
        settingsUiState = {
          ...settingsUiState,
          patternFeedback: { type: 'error', text: check.reason },
        };
        render(getState());
        return;
      }

      if (settingsUiState.patternStep !== 2) {
        settingsUiState = {
          ...settingsUiState,
          patternStep: 2,
          patternFirstDraft: check.points,
          patternFeedback: { type: 'success', text: 'Patrón capturado. Ahora dibújalo otra vez para confirmar.' },
        };
        render(getState());
        return;
      }

      if (check.points.join('-') !== (settingsUiState.patternFirstDraft || []).join('-')) {
        settingsUiState = {
          ...settingsUiState,
          patternFeedback: { type: 'error', text: 'Los dos patrones no coinciden. Vuelve a intentarlo.' },
        };
        render(getState());
        return;
      }

      try {
        const status = await savePatternLock({
          userId,
          points: check.points,
          autoLockOnStart: true,
        });
        settingsUiState = {
          ...settingsUiState,
          patternModalOpen: false,
          patternStep: 1,
          patternFirstDraft: [],
          patternFeedback: null,
        };
        setState({
          appLock: {
            ...status,
            locked: false,
          },
        });
        showToast('Patrón 3×3 guardado y activado de forma segura.');
      } catch (err) {
        settingsUiState = {
          ...settingsUiState,
          patternFeedback: { type: 'error', text: err.message || 'No se pudo guardar el patrón.' },
        };
        render(getState());
      }
    });
  }
}

function readCycleDraftFromForm() {
  const startDate = document.getElementById('cycle-start-date')?.value || toLocalDateString();
  const rotationMode = document.getElementById('cycle-rotation-mode')?.value || 'forward';
  const pattern = [];
  for (let i = 0; i < 6; i += 1) {
    const type = document.getElementById(`day-type-${i}`)?.value || 'morning';
    const isOff = isOffShiftType(type);
    const startTime = isOff ? '' : document.getElementById(`day-start-${i}`)?.value || SHIFT_TYPES[type]?.defaultStart || '07:00';
    const endTime = isOff ? '' : document.getElementById(`day-end-${i}`)?.value || SHIFT_TYPES[type]?.defaultEnd || '15:00';
    const customLabel = document.getElementById(`day-label-${i}`)?.value || '';
    pattern.push({
      dayIndex: i + 1,
      shiftType: type,
      label: type === 'custom' ? customLabel : SHIFT_TYPES[type]?.label || 'Turno',
      startTime,
      endTime,
    });
  }
  return { startDate, rotationMode, pattern };
}

function openShiftModalForDate(dateStr, editMode = 'exception') {
  if (!isCurrentUserOwner()) {
    showToast('Solo el propietario puede modificar turnos laborales.', { variant: 'error' });
    return;
  }
  const exceptions = getState().shifts?.exceptions || [];
  const corrections = getState().shifts?.corrections || [];
  const existing = exceptions.find((e) => e.exception_date === dateStr) || null;
  const existingCorr = corrections.find((c) => c.correction_date === dateStr) || null;
  calendarUiState = {
    ...calendarUiState,
    activeEventId: null,
    activeEventDate: null,
  };
  shiftsUiState = {
    ...shiftsUiState,
    editMode,
    exceptionDate: dateStr,
    existingException: existing,
    existingCorrection: existingCorr,
    formKind: existing?.kind || 'replacement',
    formShiftType: existing?.shift_type && existing.shift_type !== 'off' ? existing.shift_type : 'morning',
    formStartTime: existing?.start_time || null,
    formEndTime: existing?.end_time || null,
    formCustomLabel: existing?.custom_label || '',
    formNotes: existing?.notes || '',
    corrShiftType: existingCorr?.shift_type || 'morning',
    corrStartTime: existingCorr?.start_time || null,
    corrEndTime: existingCorr?.end_time || null,
    corrCustomLabel: existingCorr?.custom_label || '',
    corrNotes: existingCorr?.notes || '',
  };
  render(getState());
}

function openExceptionModalForDate(dateStr) {
  openShiftModalForDate(dateStr, 'exception');
}

function openCorrectionModalForDate(dateStr) {
  openShiftModalForDate(dateStr, 'correction');
}

function closeExceptionModal() {
  shiftsUiState = {
    ...shiftsUiState,
    editMode: 'exception',
    exceptionDate: null,
    existingException: null,
    existingCorrection: null,
    formKind: null,
    formShiftType: null,
    formStartTime: null,
    formEndTime: null,
    formCustomLabel: null,
    formNotes: null,
    corrShiftType: null,
    corrStartTime: null,
    corrEndTime: null,
    corrCustomLabel: null,
    corrNotes: null,
  };
  render(getState());
}

function ensureMonthDraftEntries(year, month) {
  const ymKey = `${year}-${String(month).padStart(2, '0')}`;
  if (shiftsUiState.draftMonthKey === ymKey && shiftsUiState.draftMonthEntries instanceof Map) {
    return shiftsUiState.draftMonthEntries;
  }
  const map = new Map();
  const corrections = getState().shifts?.corrections || [];
  for (const c of corrections) {
    if (c?.correction_date && c.correction_date.startsWith(`${ymKey}-`)) {
      map.set(c.correction_date, {
        date: c.correction_date,
        shiftType: c.shift_type,
        label:
          c.shift_type === 'custom'
            ? c.custom_label || 'Turno especial'
            : SHIFT_TYPES[c.shift_type]?.label || 'Turno',
        customLabel: c.custom_label || '',
        startTime: c.start_time || '',
        endTime: c.end_time || '',
        notes: c.notes || '',
      });
    }
  }
  shiftsUiState = {
    ...shiftsUiState,
    draftMonthKey: ymKey,
    draftMonthEntries: map,
    draftDirty: false,
  };
  return map;
}

function bindShiftsAndCalendarEvents() {
  const switchPlannerMonth = (nextYear, nextMonth) => {
    shiftsUiState = {
      ...shiftsUiState,
      editorYear: nextYear,
      editorMonth: nextMonth,
      draftMonthKey: null,
      draftMonthEntries: null,
      draftDirty: false,
      quickStartDay: 1,
    };
    render(getState());
  };

  document.getElementById('btn-shift-month-prev')?.addEventListener('click', () => {
    let year = shiftsUiState.editorYear;
    let month = shiftsUiState.editorMonth - 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    switchPlannerMonth(year, month);
  });

  document.getElementById('btn-shift-month-next')?.addEventListener('click', () => {
    let year = shiftsUiState.editorYear;
    let month = shiftsUiState.editorMonth + 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    switchPlannerMonth(year, month);
  });

  document.getElementById('btn-shift-month-today')?.addEventListener('click', () => {
    const [y, m] = toLocalDateString().split('-').map(Number);
    switchPlannerMonth(y, m);
  });

  document.querySelectorAll('[data-shift-brush]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const brush = btn.getAttribute('data-shift-brush') || 'morning';
      shiftsUiState = { ...shiftsUiState, activeBrush: brush };
      render(getState());
    });
  });

  document.getElementById('btn-toggle-shift-times')?.addEventListener('click', () => {
    shiftsUiState = { ...shiftsUiState, showDefaultTimes: !shiftsUiState.showDefaultTimes };
    render(getState());
  });

  document.querySelectorAll('.default-shift-time').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const key = e.currentTarget.getAttribute('data-default-shift');
      const bound = e.currentTarget.getAttribute('data-bound');
      const val = e.currentTarget.value;
      if (!key || !bound || !val) return;
      const nextTimes = {
        ...shiftsUiState.shiftTimes,
        [key]: {
          ...shiftsUiState.shiftTimes[key],
          [bound === 'start' ? 'startTime' : 'endTime']: val,
        },
      };
      saveStoredShiftTimes(nextTimes);
      shiftsUiState = { ...shiftsUiState, shiftTimes: nextTimes };
      render(getState());
    });
  });

  document.getElementById('brush-custom-label')?.addEventListener('input', (e) => {
    shiftsUiState = {
      ...shiftsUiState,
      customBrush: { ...shiftsUiState.customBrush, label: e.currentTarget.value },
    };
  });

  document.getElementById('brush-custom-start')?.addEventListener('change', (e) => {
    shiftsUiState = {
      ...shiftsUiState,
      customBrush: { ...shiftsUiState.customBrush, startTime: e.currentTarget.value },
    };
  });

  document.getElementById('brush-custom-end')?.addEventListener('change', (e) => {
    shiftsUiState = {
      ...shiftsUiState,
      customBrush: { ...shiftsUiState.customBrush, endTime: e.currentTarget.value },
    };
  });

  document.querySelectorAll('[data-manual-day]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isCurrentUserOwner()) return;
      const dateStr = btn.getAttribute('data-manual-day');
      if (!dateStr) return;
      const map = ensureMonthDraftEntries(shiftsUiState.editorYear, shiftsUiState.editorMonth);
      const brush = shiftsUiState.activeBrush || 'morning';
      if (brush === 'clear') {
        map.delete(dateStr);
      } else if (isOffShiftType(brush)) {
        map.set(dateStr, {
          date: dateStr,
          shiftType: brush,
          label: SHIFT_TYPES[brush]?.label || 'Libre',
          customLabel: '',
          startTime: '',
          endTime: '',
          notes: '',
        });
      } else if (brush === 'custom') {
        const c = shiftsUiState.customBrush || { label: 'Especial', startTime: '08:00', endTime: '17:00' };
        const check = validateTimePair(c.startTime, c.endTime);
        if (!check.valid) {
          showToast(check.reason, { variant: 'error' });
          return;
        }
        map.set(dateStr, {
          date: dateStr,
          shiftType: 'custom',
          label: String(c.label || '').trim() || 'Turno especial',
          customLabel: String(c.label || '').trim() || 'Turno especial',
          startTime: c.startTime,
          endTime: c.endTime,
          notes: '',
        });
      } else {
        const times = shiftsUiState.shiftTimes?.[brush] || {
          startTime: SHIFT_TYPES[brush]?.defaultStart || '07:00',
          endTime: SHIFT_TYPES[brush]?.defaultEnd || '15:00',
        };
        const check = validateTimePair(times.startTime, times.endTime);
        if (!check.valid) {
          showToast(check.reason, { variant: 'error' });
          return;
        }
        map.set(dateStr, {
          date: dateStr,
          shiftType: brush,
          label: SHIFT_TYPES[brush]?.label || 'Turno',
          customLabel: '',
          startTime: times.startTime,
          endTime: times.endTime,
          notes: '',
        });
      }
      shiftsUiState = {
        ...shiftsUiState,
        draftDirty: true,
      };
      render(getState());
    });
  });

  document.getElementById('btn-apply-quick-6x2')?.addEventListener('click', () => {
    if (!isCurrentUserOwner()) return;
    const startDay = Number(document.getElementById('quick-start-day')?.value || 1);
    const shiftType = document.getElementById('quick-shift-type')?.value || 'morning';
    const cyclePosition = Number(document.getElementById('quick-position')?.value || 1);
    const rotationMode = document.getElementById('quick-rotation')?.value || 'forward';

    const map = ensureMonthDraftEntries(shiftsUiState.editorYear, shiftsUiState.editorMonth);
    const generated = buildMonthManual6x2Plan({
      year: shiftsUiState.editorYear,
      month: shiftsUiState.editorMonth,
      startDay,
      shiftType,
      cyclePosition,
      rotationMode,
      shiftTimes: shiftsUiState.shiftTimes,
    });
    for (const item of generated) {
      map.set(item.date, {
        ...item,
        customLabel: '',
        notes: '',
      });
    }
    shiftsUiState = {
      ...shiftsUiState,
      quickOpen: true,
      quickStartDay: startDay,
      quickShiftType: shiftType,
      quickPosition: cyclePosition,
      quickRotation: rotationMode,
      draftDirty: true,
    };
    render(getState());
    showToast(`Bloque 6×2 aplicado solo a ${formatMonthTitle(shiftsUiState.editorYear, shiftsUiState.editorMonth)}. Presiona Guardar.`);
  });

  document.getElementById('btn-clear-manual-month')?.addEventListener('click', () => {
    if (!isCurrentUserOwner()) return;
    const map = ensureMonthDraftEntries(shiftsUiState.editorYear, shiftsUiState.editorMonth);
    map.clear();
    shiftsUiState = { ...shiftsUiState, draftDirty: true };
    render(getState());
    showToast('Mes limpiado en borrador. Presiona Guardar para confirmar.');
  });

  document.getElementById('btn-save-manual-month')?.addEventListener('click', async () => {
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede guardar turnos laborales.', { variant: 'error' });
      return;
    }
    const { session } = getState();
    if (!session) return;

    const year = shiftsUiState.editorYear;
    const month = shiftsUiState.editorMonth;
    const map = ensureMonthDraftEntries(year, month);
    const entries = [...map.values()];

    shiftsUiState = { ...shiftsUiState, busy: true };
    render(getState());

    try {
      await saveMonthManualShifts(session, {
        householdId: getCurrentHouseholdId(),
        year,
        month,
        entries,
      });
      const [cycles, corrections] = await Promise.all([
        getShiftCycles(session),
        getShiftCorrections(session),
      ]);
      const activeCycle =
        cycles.find(isManualCycle) ||
        resolveCycleForDate(toLocalDateString(), cycles) ||
        cycles[cycles.length - 1] ||
        null;
      shiftsUiState = {
        ...shiftsUiState,
        busy: false,
        draftMonthKey: null,
        draftMonthEntries: null,
        draftDirty: false,
      };
      setState({
        shifts: {
          ...getState().shifts,
          loaded: true,
          cycle: activeCycle,
          cycles,
          corrections,
        },
      });
      showToast(`Turnos de ${formatMonthTitle(year, month)} guardados.`);
      samiController.triggerContextualEvent('task_completed', {
        verified: true,
        isBusyOrModalOpen: hasActiveModalOrEditing(),
      });
    } catch (err) {
      shiftsUiState = { ...shiftsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudieron guardar los turnos del mes.', { variant: 'error' });
    }
  });
  document.getElementById('btn-edit-cycle')?.addEventListener('click', () => {
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede configurar turnos laborales.', { variant: 'error' });
      return;
    }
    const { cycle, cycles } = getState().shifts || {};
    const targetCycle = cycle || cycles?.[cycles.length - 1] || null;
    shiftsUiState = {
      ...shiftsUiState,
      editingCycle: true,
      editingCycleId: targetCycle?.id || null,
      draftStartDate: targetCycle?.start_date || toLocalDateString(),
      draftRotationMode: targetCycle?.rotation_mode || 'forward',
      draftPattern: targetCycle?.pattern_days ? structuredClone(targetCycle.pattern_days) : createDefaultPattern('morning'),
    };
    render(getState());
  });

  document.getElementById('btn-new-cycle-tramo')?.addEventListener('click', () => {
    if (!isCurrentUserOwner()) return;
    const { cycle } = getState().shifts || {};
    shiftsUiState = {
      ...shiftsUiState,
      editingCycle: true,
      editingCycleId: null,
      draftStartDate: toLocalDateString(),
      draftRotationMode: cycle?.rotation_mode || 'forward',
      draftPattern: createDefaultPattern('morning'),
    };
    render(getState());
  });

  document.querySelectorAll('[data-edit-cycle-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isCurrentUserOwner()) return;
      const cid = btn.getAttribute('data-edit-cycle-id');
      const target = (getState().shifts?.cycles || []).find((c) => c.id === cid);
      if (!target) return;
      shiftsUiState = {
        ...shiftsUiState,
        editingCycle: true,
        editingCycleId: target.id,
        draftStartDate: target.start_date,
        draftRotationMode: target.rotation_mode || 'forward',
        draftPattern: structuredClone(target.pattern_days || createDefaultPattern('morning')),
      };
      render(getState());
    });
  });

  document.querySelectorAll('[data-delete-cycle-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isCurrentUserOwner()) return;
      const cid = btn.getAttribute('data-delete-cycle-id');
      const { session } = getState();
      if (!session || !cid) return;
      try {
        await deleteShiftCycle(session, { cycleId: cid, householdId: getCurrentHouseholdId() });
        const cycles = await getShiftCycles(session);
        const todayStr = toLocalDateString();
        const activeCycle = resolveCycleForDate(todayStr, cycles) || cycles[cycles.length - 1] || null;
        setState({
          shifts: {
            ...getState().shifts,
            cycle: activeCycle,
            cycles,
          },
        });
        showToast('Tramo eliminado del historial de turnos.');
      } catch (err) {
        showToast(err.message || 'No se pudo eliminar el tramo.', { variant: 'error' });
      }
    });
  });

  document.getElementById('btn-cancel-cycle-config')?.addEventListener('click', () => {
    shiftsUiState = { ...shiftsUiState, editingCycle: false, editingCycleId: null, draftPattern: null };
    render(getState());
  });

  const applyPresetSelection = () => {
    const presetType = document.getElementById('cycle-first-preset')?.value || 'morning';
    if (presetType === 'mixed') return;
    const startDate = document.getElementById('cycle-start-date')?.value || toLocalDateString();
    const rotationMode = document.getElementById('cycle-rotation-mode')?.value || 'forward';
    shiftsUiState = {
      ...shiftsUiState,
      draftStartDate: startDate,
      draftRotationMode: rotationMode,
      draftPattern: createDefaultPattern(presetType),
    };
    render(getState());
  };

  document.getElementById('cycle-start-date')?.addEventListener('change', () => {
    const { startDate, rotationMode, pattern } = readCycleDraftFromForm();
    shiftsUiState = {
      ...shiftsUiState,
      draftStartDate: startDate,
      draftRotationMode: rotationMode,
      draftPattern: pattern,
    };
    render(getState());
  });

  document.getElementById('btn-apply-cycle-preset')?.addEventListener('click', applyPresetSelection);
  document.getElementById('cycle-first-preset')?.addEventListener('change', applyPresetSelection);

  document.querySelectorAll('.cycle-day-type').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const idx = Number(e.currentTarget.getAttribute('data-day-idx'));
      const newType = e.currentTarget.value;
      const { startDate, rotationMode, pattern } = readCycleDraftFromForm();
      const preset = SHIFT_TYPES[newType] || SHIFT_TYPES.morning;
      pattern[idx] = {
        dayIndex: idx + 1,
        shiftType: newType,
        label: newType === 'custom' ? pattern[idx].label || 'Turno especial' : preset.label,
        startTime: preset.defaultStart,
        endTime: preset.defaultEnd,
      };
      shiftsUiState = {
        ...shiftsUiState,
        draftStartDate: startDate,
        draftRotationMode: rotationMode,
        draftPattern: pattern,
      };
      render(getState());
    });
  });

  document.getElementById('form-cycle-config')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session, isSharedActive, isHouseholdOwner } = getState();
    if (!session) return;
    if (isSharedActive && isHouseholdOwner === false) {
      showToast('Solo el administrador del hogar puede configurar turnos laborales.', { variant: 'error' });
      return;
    }
    const { startDate, rotationMode, pattern } = readCycleDraftFromForm();

    shiftsUiState = {
      ...shiftsUiState,
      busy: true,
      draftStartDate: startDate,
      draftRotationMode: rotationMode,
      draftPattern: pattern,
    };
    render(getState());

    try {
      const replaceFutureCycles = Boolean(
        document.getElementById('chk-replace-future-cycles')?.checked
      );
      const saved = await saveShiftCycle(session, {
        id: shiftsUiState.editingCycleId || null,
        householdId: getCurrentHouseholdId(),
        startDate,
        patternDays: pattern,
        rotationMode,
        replaceFutureCycles,
      });
      const cycles = await getShiftCycles(session).catch(() => [saved].filter(Boolean));
      const todayStr = toLocalDateString();
      const activeCycle = resolveCycleForDate(todayStr, cycles) || cycles[cycles.length - 1] || saved;
      shiftsUiState = {
        ...shiftsUiState,
        busy: false,
        editingCycle: false,
        editingCycleId: null,
        draftPattern: null,
      };
      setState({
        shifts: {
          ...getState().shifts,
          loaded: true,
          cycle: activeCycle,
          cycles,
        },
      });
      showToast('Ciclo 6×2 guardado desde la fecha seleccionada en adelante.');
      samiController.triggerContextualEvent('task_completed', { verified: true, isBusyOrModalOpen: hasActiveModalOrEditing() });
    } catch (err) {
      shiftsUiState = { ...shiftsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar el ciclo.', { variant: 'error' });
    }
  });

  document.querySelectorAll('[data-open-correction]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openCorrectionModalForDate(btn.getAttribute('data-open-correction'));
    });
  });

  document.querySelectorAll('[data-open-exception]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openExceptionModalForDate(btn.getAttribute('data-open-exception'));
    });
  });

  document.querySelectorAll('[data-shift-edit-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isCurrentUserOwner()) return;
      shiftsUiState = {
        ...shiftsUiState,
        editMode: btn.getAttribute('data-shift-edit-mode') === 'correction' ? 'correction' : 'exception',
      };
      render(getState());
    });
  });

  document.getElementById('corr-shift-type')?.addEventListener('change', (e) => {
    const nextType = e.currentTarget.value;
    const preset = SHIFT_TYPES[nextType] || SHIFT_TYPES.morning;
    shiftsUiState = {
      ...shiftsUiState,
      corrShiftType: nextType,
      corrStartTime: preset.defaultStart,
      corrEndTime: preset.defaultEnd,
      corrNotes: document.getElementById('corr-notes')?.value ?? shiftsUiState.corrNotes,
    };
    render(getState());
  });

  document.getElementById('form-shift-correction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede modificar turnos.', { variant: 'error' });
      return;
    }
    const { session, shifts } = getState();
    if (!session) return;

    const form = new FormData(e.currentTarget);
    const correctionDate = String(form.get('correctionDate') || '');
    const shiftType = String(form.get('shiftType') || 'morning');
    const isOff = isOffShiftType(shiftType);
    const startTime = isOff ? '' : String(form.get('startTime') || '');
    const endTime = isOff ? '' : String(form.get('endTime') || '');
    const customLabel = String(form.get('customLabel') || '');
    const notes = String(form.get('notes') || '');

    if (!isOff) {
      const check = validateTimePair(startTime, endTime);
      if (!check.valid) {
        showToast(check.reason, { variant: 'error' });
        return;
      }
    }

    shiftsUiState = { ...shiftsUiState, busy: true };
    render(getState());

    try {
      const anchor = shifts?.cycle?.id
        ? shifts.cycle
        : await ensureManualAnchorCycle(session, { householdId: getCurrentHouseholdId() });
      await upsertShiftCorrection(session, {
        cycleId: anchor.id,
        householdId: getCurrentHouseholdId(),
        correctionDate,
        shiftType,
        customLabel,
        startTime,
        endTime,
        notes,
      });
      const [cycles, corrections] = await Promise.all([
        getShiftCycles(session),
        getShiftCorrections(session),
      ]);
      shiftsUiState = {
        ...shiftsUiState,
        busy: false,
        draftMonthKey: null,
        draftMonthEntries: null,
        draftDirty: false,
      };
      setState({
        shifts: {
          ...getState().shifts,
          cycle: cycles.find(isManualCycle) || anchor,
          cycles,
          corrections,
        },
      });
      closeExceptionModal();
      showToast('Turno guardado para esa fecha.');
    } catch (err) {
      shiftsUiState = { ...shiftsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar el turno.', { variant: 'error' });
    }
  });

  document.getElementById('btn-delete-correction')?.addEventListener('click', async (e) => {
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede modificar turnos.', { variant: 'error' });
      return;
    }
    const correctionDate = e.currentTarget.getAttribute('data-correction-date');
    const { session } = getState();
    if (!session || !correctionDate) return;

    shiftsUiState = { ...shiftsUiState, busy: true };
    render(getState());

    try {
      await deleteShiftCorrection(session, {
        correctionDate,
        householdId: getCurrentHouseholdId(),
      });
      const corrections = await getShiftCorrections(session);
      shiftsUiState = {
        ...shiftsUiState,
        busy: false,
        draftMonthKey: null,
        draftMonthEntries: null,
        draftDirty: false,
      };
      setState({
        shifts: {
          ...getState().shifts,
          corrections,
        },
      });
      closeExceptionModal();
      showToast('El día quedó en blanco.');
    } catch (err) {
      shiftsUiState = { ...shiftsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo limpiar el día.', { variant: 'error' });
    }
  });

  document.getElementById('btn-new-exception-picker')?.addEventListener('click', () => {
    openExceptionModalForDate(toLocalDateString());
  });

  document.getElementById('btn-close-exception-modal')?.addEventListener('click', closeExceptionModal);

  document.getElementById('exception-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'exception-modal-backdrop') {
      closeExceptionModal();
    }
  });

  document.getElementById('ex-kind')?.addEventListener('change', (e) => {
    shiftsUiState = {
      ...shiftsUiState,
      formKind: e.currentTarget.value,
      formNotes: document.getElementById('ex-notes')?.value ?? shiftsUiState.formNotes,
    };
    render(getState());
  });

  document.getElementById('ex-shift-type')?.addEventListener('change', (e) => {
    const nextType = e.currentTarget.value;
    const preset = SHIFT_TYPES[nextType] || SHIFT_TYPES.morning;
    shiftsUiState = {
      ...shiftsUiState,
      formShiftType: nextType,
      formStartTime: preset.defaultStart,
      formEndTime: preset.defaultEnd,
      formNotes: document.getElementById('ex-notes')?.value ?? shiftsUiState.formNotes,
    };
    render(getState());
  });

  document.getElementById('form-shift-exception')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede guardar excepciones de turno.', { variant: 'error' });
      return;
    }
    const { session, shifts } = getState();
    if (!session) return;

    const form = new FormData(e.currentTarget);
    const exceptionDate = String(form.get('exceptionDate') || '');
    const kind = String(form.get('kind') || 'shift_change');
    const kindMeta = EXCEPTION_KINDS[kind] || EXCEPTION_KINDS.shift_change;
    const shiftType = kindMeta.isOff ? 'off' : String(form.get('shiftType') || 'morning');
    const startTime = kindMeta.isOff ? '' : String(form.get('startTime') || '');
    const endTime = kindMeta.isOff ? '' : String(form.get('endTime') || '');
    const customLabel = String(form.get('customLabel') || '');
    const notes = String(form.get('notes') || '');

    if (!kindMeta.isOff) {
      const check = validateTimePair(startTime, endTime);
      if (!check.valid) {
        showToast(check.reason, { variant: 'error' });
        return;
      }
    }

    shiftsUiState = { ...shiftsUiState, busy: true };
    render(getState());

    try {
      const anchor = shifts?.cycle?.id
        ? shifts.cycle
        : await ensureManualAnchorCycle(session, { householdId: getCurrentHouseholdId() });
      await upsertShiftException(session, {
        cycleId: anchor.id,
        householdId: getCurrentHouseholdId(),
        exceptionDate,
        kind,
        shiftType,
        customLabel,
        startTime,
        endTime,
        notes,
      });
      const [cycles, exceptions] = await Promise.all([
        getShiftCycles(session),
        getShiftExceptions(session),
      ]);
      shiftsUiState = { ...shiftsUiState, busy: false };
      setState({
        shifts: {
          ...getState().shifts,
          cycle: cycles.find(isManualCycle) || anchor,
          cycles,
          exceptions,
        },
      });
      closeExceptionModal();
      showToast('Excepción guardada para esa fecha.');
    } catch (err) {
      shiftsUiState = { ...shiftsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar la excepción.', { variant: 'error' });
    }
  });

  document.getElementById('btn-delete-exception')?.addEventListener('click', async (e) => {
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede eliminar excepciones de turno.', { variant: 'error' });
      return;
    }
    const exceptionDate = e.currentTarget.getAttribute('data-exception-date');
    const { session } = getState();
    if (!session || !exceptionDate) return;

    shiftsUiState = { ...shiftsUiState, busy: true };
    render(getState());

    try {
      await deleteShiftException(session, {
        exceptionDate,
        householdId: getCurrentHouseholdId(),
      });
      const [cycles, exceptions] = await Promise.all([
        getShiftCycles(session),
        getShiftExceptions(session),
      ]);
      shiftsUiState = { ...shiftsUiState, busy: false };
      setState({
        shifts: {
          ...getState().shifts,
          cycle: cycles.find(isManualCycle) || anchor,
          cycles,
          exceptions,
        },
      });
      closeExceptionModal();
      showToast('Excepción eliminada. Se recuperó el turno original.');
    } catch (err) {
      shiftsUiState = { ...shiftsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo eliminar la excepción.', { variant: 'error' });
    }
  });

  // Calendar navigation, modes, filters, legend, and event details
  document.getElementById('btn-cal-refresh')?.addEventListener('click', () => {
    refreshAvailabilityForVisibleRange({ showFeedback: true, includeSharedData: true });
  });

  document.querySelectorAll('[data-cal-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      calendarUiState = {
        ...calendarUiState,
        viewMode: btn.getAttribute('data-cal-mode'),
        activeEventId: null,
      };
      render(getState());
      refreshAvailabilityForVisibleRange();
    });
  });

  document.querySelectorAll('[data-cal-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-cal-filter');
      const nextFilters = {
        ...calendarUiState.filters,
        [key]: calendarUiState.filters?.[key] === false,
      };
      saveCalendarFilters(nextFilters);
      calendarUiState = {
        ...calendarUiState,
        filters: nextFilters,
      };
      render(getState());
    });
  });

  document.getElementById('btn-toggle-legend')?.addEventListener('click', () => {
    const nextOpen = !calendarUiState.legendOpen;
    saveLegendOpenPreference(nextOpen);
    calendarUiState = {
      ...calendarUiState,
      legendOpen: nextOpen,
    };
    render(getState());
  });

  document.getElementById('btn-cal-prev')?.addEventListener('click', () => {
    if (calendarUiState.viewMode === 'week' || calendarUiState.viewMode === 'day') {
      const delta = calendarUiState.viewMode === 'week' ? -7 : -1;
      const nextDate = addDays(calendarUiState.selectedDate, delta);
      const [y, m] = nextDate.split('-').map(Number);
      calendarUiState = { ...calendarUiState, year: y, month: m, selectedDate: nextDate };
      render(getState());
      refreshAvailabilityForVisibleRange();
      return;
    }
    let { year, month } = calendarUiState;
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    calendarUiState = { ...calendarUiState, year, month };
    render(getState());
    refreshAvailabilityForVisibleRange();
  });

  document.getElementById('btn-cal-next')?.addEventListener('click', () => {
    if (calendarUiState.viewMode === 'week' || calendarUiState.viewMode === 'day') {
      const delta = calendarUiState.viewMode === 'week' ? 7 : 1;
      const nextDate = addDays(calendarUiState.selectedDate, delta);
      const [y, m] = nextDate.split('-').map(Number);
      calendarUiState = { ...calendarUiState, year: y, month: m, selectedDate: nextDate };
      render(getState());
      refreshAvailabilityForVisibleRange();
      return;
    }
    let { year, month } = calendarUiState;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    calendarUiState = { ...calendarUiState, year, month };
    render(getState());
    refreshAvailabilityForVisibleRange();
  });

  document.getElementById('btn-cal-today')?.addEventListener('click', () => {
    calendarUiState = createDefaultCalendarUi({ preservePreferences: true });
    render(getState());
    refreshAvailabilityForVisibleRange();
  });

  document.querySelectorAll('[data-cal-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dateStr = btn.getAttribute('data-cal-date');
      const [y, m] = dateStr.split('-').map(Number);
      calendarUiState = {
        ...calendarUiState,
        year: y,
        month: m,
        selectedDate: dateStr,
        activeEventId: null,
      };
      render(getState());
    });
  });

  document.querySelectorAll('[data-open-event]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eventId = btn.getAttribute('data-open-event');
      const weekDate = btn.closest('[data-week-date]')?.getAttribute('data-week-date') || null;
      calendarUiState = {
        ...calendarUiState,
        selectedDate: weekDate || calendarUiState.selectedDate,
        activeEventId: eventId,
        activeEventDate: weekDate || calendarUiState.selectedDate,
      };
      render(getState());
    });
  });

  document.getElementById('btn-close-event-detail')?.addEventListener('click', () => {
    calendarUiState = { ...calendarUiState, activeEventId: null, activeEventDate: null };
    render(getState());
  });

  document.getElementById('event-detail-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'event-detail-backdrop') {
      calendarUiState = { ...calendarUiState, activeEventId: null, activeEventDate: null };
      render(getState());
    }
  });

  document.querySelectorAll('[data-open-visit-from-cal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const visitId = btn.getAttribute('data-open-visit-from-cal');
      calendarUiState = { ...calendarUiState, activeEventId: null, activeEventDate: null };
      visitsUiState = { ...visitsUiState, detailVisitId: visitId };
      navigateTo('visitas');
    });
  });
}

function bindVisitsEvents() {
  document.getElementById('btn-new-proposal')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, formMode: 'proposal', formDraft: {} };
    render(getState());
  });

  document.getElementById('btn-new-external-visit')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, formMode: 'external', formDraft: {} };
    render(getState());
  });

  document.getElementById('btn-close-visit-form')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, formMode: null, formDraft: null };
    render(getState());
  });

  document.getElementById('visit-form-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'visit-form-backdrop') {
      visitsUiState = { ...visitsUiState, formMode: null, formDraft: null };
      render(getState());
    }
  });

  const syncCustomVisibility = (selectId, inputId, otherValue) => {
    const sel = document.getElementById(selectId);
    const inp = document.getElementById(inputId);
    if (!sel || !inp) return;
    sel.addEventListener('change', () => {
      if (sel.value === otherValue) {
        inp.classList.remove('sr-only');
        inp.focus();
      } else {
        inp.classList.add('sr-only');
      }
    });
  };

  syncCustomVisibility('visit-pickup-preset', 'visit-pickup-custom', 'Otro');
  syncCustomVisibility('visit-dropoff-preset', 'visit-dropoff-custom', 'Otro');
  syncCustomVisibility('visit-pickup-by-preset', 'visit-pickup-by-custom', 'Otra persona');
  syncCustomVisibility('visit-dropoff-by-preset', 'visit-dropoff-by-custom', 'Otra persona');

  const updateDurationPreview = () => {
    const dateInput = document.getElementById('visit-date');
    const endDateInput = document.getElementById('visit-end-date');
    const dateVal = dateInput?.value || '';
    if (endDateInput && dateVal) {
      endDateInput.min = dateVal;
      if (!endDateInput.value || endDateInput.value < dateVal) {
        endDateInput.value = dateVal;
      }
    }
    const endDateVal = endDateInput?.value || dateVal;
    const startVal = document.getElementById('visit-start')?.value;
    const endVal = document.getElementById('visit-end')?.value;
    const box = document.getElementById('visit-duration-preview');
    if (box && startVal && endVal) {
      try {
        const dur = calculateVisitDuration(startVal, endVal, dateVal, endDateVal);
        box.className = 'alert-box status-success';
        box.textContent = `Duración estimada: ${dur.formatted}`;
      } catch (err) {
        box.className = 'alert-box status-error';
        box.textContent = err.message;
      }
    }

    const conflictBox = document.getElementById('external-conflict-preview');
    if (conflictBox && dateVal && startVal && endVal) {
      const st = getState();
      const existingVisitId = document.querySelector('#form-visit-proposal [name="existingVisitId"]')?.value || null;
      const warnings = detectExternalAgreementConflicts({
        visitDate: dateVal,
        endDate: endDateVal,
        startTime: startVal,
        endTime: endVal,
        existingVisits: st.visits?.items || [],
        school: st.activities?.school || null,
        pickups: st.activities?.pickups || [],
        sportsActivities: st.activities?.sportsActivities || [],
        activityExceptions: st.activities?.activityExceptions || [],
        excludeVisitId: existingVisitId,
      });
      if (warnings.length > 0) {
        conflictBox.className = 'alert-box status-warning';
        conflictBox.replaceChildren();
        for (const w of warnings) {
          const line = document.createElement('div');
          line.textContent = w;
          conflictBox.appendChild(line);
        }
      } else {
        conflictBox.className = 'sr-only';
        conflictBox.textContent = '';
      }
    }
  };
  document.getElementById('visit-date')?.addEventListener('change', updateDurationPreview);
  document.getElementById('visit-end-date')?.addEventListener('change', updateDurationPreview);
  document.getElementById('visit-start')?.addEventListener('change', updateDurationPreview);
  document.getElementById('visit-end')?.addEventListener('change', updateDurationPreview);

  document.querySelectorAll('[data-visit-days-offset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const offset = Number(btn.getAttribute('data-visit-days-offset') || 0);
      const startInput = document.getElementById('visit-date');
      const endInput = document.getElementById('visit-end-date');
      const baseDate = startInput?.value || toLocalDateString();
      if (endInput && baseDate) {
        endInput.min = baseDate;
        endInput.value = addDays(baseDate, Math.max(0, offset));
        updateDurationPreview();
      }
    });
  });

  document.getElementById('form-visit-proposal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session, visits } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) {
      showToast('No hay espacio familiar activo.', { variant: 'error' });
      return;
    }

    const form = new FormData(e.currentTarget);
    const submitKind = e.submitter?.getAttribute('data-submit-kind') || String(form.get('formMode') || 'send');
    if (submitKind !== 'external' && !isCurrentUserOwner()) {
      showToast('Solo el propietario puede crear o modificar propuestas internas.', { variant: 'error' });
      return;
    }
    const existingVisitId = String(form.get('existingVisitId') || '');
    const existingVisit = existingVisitId
      ? (visits?.items || []).find((v) => v.id === existingVisitId) || null
      : null;

    const visitDateStr = String(form.get('visitDate') || '');
    const endDateStr = String(form.get('endDate') || visitDateStr);
    const input = {
      visitDate: visitDateStr,
      endDate: endDateStr,
      startTime: String(form.get('startTime') || ''),
      endTime: String(form.get('endTime') || ''),
      pickupPlace: resolvePlaceValue(form.get('pickupPlacePreset'), form.get('pickupPlaceCustom')),
      dropoffPlace: resolvePlaceValue(form.get('dropoffPlacePreset'), form.get('dropoffPlaceCustom')),
      pickupBy: resolveTransferPerson(form.get('pickupByPreset'), form.get('pickupByCustom')),
      dropoffBy: resolveTransferPerson(form.get('dropoffByPreset'), form.get('dropoffByCustom')),
      notes: String(form.get('notes') || ''),
    };

    visitsUiState = { ...visitsUiState, busy: true };
    render(getState());

    try {
      if (submitKind === 'external') {
        await registerExternalAgreement(session, {
          householdId,
          visit: existingVisit,
          input: existingVisit ? null : input,
          channel: String(form.get('externalChannel') || 'whatsapp'),
          communicatedBy: String(form.get('externalCommunicatedBy') || ''),
          notes: input.notes,
          isOwner: isCurrentUserOwner(),
        });
        showToast(
          isCurrentUserOwner()
            ? 'Acuerdo externo registrado.'
            : 'Acuerdo externo enviado para que el propietario lo confirme.'
        );
      } else if (submitKind === 'change' && existingVisit) {
        await requestVisitChange(session, {
          visit: existingVisit,
          updatedInput: input,
          changeComment: String(form.get('changeComment') || ''),
        });
        showToast('Nueva versión propuesta y registrada en el historial.');
      } else {
        await createVisitProposal(session, {
          householdId,
          input,
          asDraft: submitKind === 'draft',
        });
        showToast(submitKind === 'draft' ? 'Borrador guardado.' : 'Propuesta enviada.');
      }

      visitsUiState = { ...visitsUiState, busy: false, formMode: null, formDraft: null };
      await refreshVisitsState();
    } catch (err) {
      visitsUiState = { ...visitsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar la visita.', { variant: 'error' });
    }
  });

  document.querySelectorAll('[data-open-visit-detail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visitsUiState = { ...visitsUiState, detailVisitId: btn.getAttribute('data-open-visit-detail') };
      render(getState());
    });
  });

  document.getElementById('btn-close-visit-detail')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, detailVisitId: null };
    render(getState());
  });

  document.getElementById('visit-detail-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'visit-detail-backdrop') {
      visitsUiState = { ...visitsUiState, detailVisitId: null };
      render(getState());
    }
  });

  document.querySelectorAll('[data-share-visit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visitsUiState = { ...visitsUiState, shareVisitId: btn.getAttribute('data-share-visit') };
      render(getState());
    });
  });

  document.getElementById('btn-close-visit-share')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, shareVisitId: null };
    render(getState());
  });

  document.getElementById('visit-share-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'visit-share-backdrop') {
      visitsUiState = { ...visitsUiState, shareVisitId: null };
      render(getState());
    }
  });

  document.getElementById('btn-copy-visit-share')?.addEventListener('click', async () => {
    const text = document.getElementById('visit-share-textarea')?.value || '';
    try {
      await navigator.clipboard?.writeText(text);
      showToast('Resumen copiado al portapapeles.');
    } catch {
      showToast('Selecciona y copia el texto manualmente.', { variant: 'warning' });
    }
  });

  document.getElementById('btn-native-visit-share')?.addEventListener('click', async () => {
    const visit = (getState().visits?.items || []).find((v) => v.id === visitsUiState.shareVisitId);
    const text = visit ? buildVisitShareText(visit) : document.getElementById('visit-share-textarea')?.value || '';
    if (navigator.share) {
      try {
        await navigator.share({ title: 'SamiTime — Propuesta de visita', text });
      } catch {
        // User cancelled share sheet
      }
    } else {
      try {
        await navigator.clipboard?.writeText(text);
        showToast('Resumen copiado (tu navegador no tiene menú compartir nativo).');
      } catch {
        showToast('Usa Copiar texto o Abrir en WhatsApp.');
      }
    }
  });

  document.querySelectorAll('[data-send-draft]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isCurrentUserOwner()) {
        showToast('Solo el propietario puede enviar propuestas de visita.', { variant: 'error' });
        return;
      }
      const id = btn.getAttribute('data-send-draft');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      if (!visit) return;
      try {
        await sendDraftProposal(getState().session, visit);
        await refreshVisitsState();
        showToast('Propuesta enviada.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-accept-digital]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-accept-digital');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      const versions = getState().visits?.versionsByVisit?.[id] || [];
      if (!visit) return;
      try {
        await acceptProposalDigital(getState().session, visit, versions);
        await refreshVisitsState();
        showToast('Visita confirmada digitalmente.');
        samiController.triggerContextualEvent('visit_confirmed', { verified: true, isBusyOrModalOpen: false });
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-open-external-for]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-open-external-for');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      if (!visit) return;
      visitsUiState = {
        ...visitsUiState,
        detailVisitId: null,
        formMode: 'external',
        formDraft: {
          existingVisitId: visit.id,
          visitDate: visit.visit_date,
          endDate: visit.end_date || visit.visit_date,
          startTime: visit.start_time,
          endTime: visit.end_time,
          pickupPlace: visit.pickup_place,
          dropoffPlace: visit.dropoff_place,
          pickupBy: visit.pickup_by,
          dropoffBy: visit.dropoff_by,
          notes: visit.notes,
        },
      };
      render(getState());
    });
  });

  document.querySelectorAll('[data-open-change-for]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isCurrentUserOwner()) {
        showToast('Solo el propietario puede modificar propuestas de visita.', { variant: 'error' });
        return;
      }
      const id = btn.getAttribute('data-open-change-for');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      if (!visit) return;
      visitsUiState = {
        ...visitsUiState,
        detailVisitId: null,
        formMode: 'change',
        formDraft: {
          existingVisitId: visit.id,
          visitDate: visit.visit_date,
          endDate: visit.end_date || visit.visit_date,
          startTime: visit.start_time,
          endTime: visit.end_time,
          pickupPlace: visit.pickup_place,
          dropoffPlace: visit.dropoff_place,
          pickupBy: visit.pickup_by,
          dropoffBy: visit.dropoff_by,
          notes: visit.notes,
        },
      };
      render(getState());
    });
  });

  document.querySelectorAll('[data-reject-visit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-reject-visit');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      const comment = document.getElementById('visit-action-reason')?.value || '';
      if (!visit) return;
      try {
        await rejectProposal(getState().session, { visit, comment });
        await refreshVisitsState();
        showToast('Propuesta rechazada y registrada en el historial.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-cancel-visit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isCurrentUserOwner()) {
        showToast('Solo el propietario puede cancelar visitas.', { variant: 'error' });
        return;
      }
      const id = btn.getAttribute('data-cancel-visit');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      const reason = document.getElementById('visit-action-reason')?.value || '';
      if (!visit) return;
      try {
        await cancelVisit(getState().session, { visit, reason });
        await refreshVisitsState();
        showToast('Visita cancelada. Se conservó el historial.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-delete-visit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isCurrentUserOwner()) {
        showToast('Solo el propietario puede eliminar visitas o propuestas.', { variant: 'error' });
        return;
      }
      const id = btn.getAttribute('data-delete-visit');
      const visit = (getState().visits?.items || []).find((v) => v.id === id);
      if (!visit) return;
      try {
        await deleteVisitProposal(getState().session, { visit });
        visitsUiState = { ...visitsUiState, detailVisitId: null };
        await refreshVisitsState();
        showToast('Visita eliminada correctamente.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-visit-history-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visitsUiState = {
        ...visitsUiState,
        historyFilter: btn.getAttribute('data-visit-history-filter') || 'all',
      };
      render(getState());
    });
  });

  document.getElementById('btn-share-confirmed-visits')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, shareConfirmedOpen: true };
    render(getState());
  });

  document.getElementById('btn-close-confirmed-share')?.addEventListener('click', () => {
    visitsUiState = { ...visitsUiState, shareConfirmedOpen: false };
    render(getState());
  });

  document.getElementById('confirmed-share-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'confirmed-share-backdrop') {
      visitsUiState = { ...visitsUiState, shareConfirmedOpen: false };
      render(getState());
    }
  });

  document.getElementById('btn-copy-confirmed-share')?.addEventListener('click', async () => {
    const text = document.getElementById('confirmed-share-textarea')?.value || '';
    try {
      await navigator.clipboard?.writeText(text);
      showToast('Resumen de visitas confirmadas copiado.');
    } catch {
      showToast('Selecciona y copia el texto manualmente.', { variant: 'warning' });
    }
  });

  document.getElementById('btn-native-confirmed-share')?.addEventListener('click', async () => {
    const st = getState();
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://samitime.pages.dev';
    const text = buildConfirmedVisitsWhatsAppSummary(st.visits?.items || [], {
      actorNames: st.visits?.actorNames || {},
      appUrl: `${origin}/#/visitas`,
    });
    if (navigator.share) {
      try {
        await navigator.share({ title: 'SamiTime — Visitas confirmadas', text });
      } catch {
        // User cancelled share sheet
      }
    } else {
      try {
        await navigator.clipboard?.writeText(text);
        showToast('Resumen copiado (usa Abrir en WhatsApp para enviarlo).');
      } catch {
        showToast('Usa Copiar texto o Abrir en WhatsApp.');
      }
    }
  });
}

function bindActivitiesEvents() {
  document.getElementById('btn-config-school')?.addEventListener('click', () => {
    activitiesUiState = { ...activitiesUiState, schoolModalOpen: true };
    render(getState());
  });

  document.getElementById('btn-close-school-modal')?.addEventListener('click', () => {
    activitiesUiState = { ...activitiesUiState, schoolModalOpen: false };
    render(getState());
  });

  document.getElementById('school-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'school-modal-backdrop') {
      activitiesUiState = { ...activitiesUiState, schoolModalOpen: false };
      render(getState());
    }
  });

  document.getElementById('form-school-config')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) {
      showToast('Debes pertenecer a un hogar activo para gestionar actividades.', { variant: 'error' });
      return;
    }

    const form = new FormData(e.currentTarget);
    const weeklySchedule = WEEKDAYS.map((w) => ({
      weekday: w.weekday,
      label: w.label,
      enabled: Boolean(form.get(`day_enabled_${w.weekday}`)),
      entryTime: String(form.get(`day_entry_${w.weekday}`) || ''),
      exitTime: String(form.get(`day_exit_${w.weekday}`) || ''),
    }));

    activitiesUiState = { ...activitiesUiState, busy: true };
    render(getState());

    try {
      await saveSchoolConfig(session, {
        householdId,
        name: String(form.get('name') || ''),
        address: String(form.get('address') || ''),
        notes: String(form.get('notes') || ''),
        weeklySchedule,
      });
      activitiesUiState = { ...activitiesUiState, busy: false, schoolModalOpen: false };
      await refreshActivitiesState();
      showToast('Colegio y horarios guardados.');
    } catch (err) {
      activitiesUiState = { ...activitiesUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar el colegio.', { variant: 'error' });
    }
  });

  // Retiros del colegio
  document.getElementById('btn-new-pickup')?.addEventListener('click', () => {
    activitiesUiState = { ...activitiesUiState, pickupModalOpen: true, pickupDraft: {} };
    render(getState());
  });

  document.querySelectorAll('[data-edit-pickup]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-pickup');
      const pickup = (getState().activities?.pickups || []).find((p) => p.id === id);
      if (!pickup) return;
      activitiesUiState = { ...activitiesUiState, pickupModalOpen: true, pickupDraft: pickup };
      render(getState());
    });
  });

  document.getElementById('btn-close-pickup-modal')?.addEventListener('click', () => {
    activitiesUiState = { ...activitiesUiState, pickupModalOpen: false, pickupDraft: null };
    render(getState());
  });

  document.getElementById('pickup-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'pickup-modal-backdrop') {
      activitiesUiState = { ...activitiesUiState, pickupModalOpen: false, pickupDraft: null };
      render(getState());
    }
  });

  document.getElementById('pickup-is-recurring')?.addEventListener('change', (e) => {
    const wrap = document.getElementById('pickup-weekday-wrap');
    if (wrap) wrap.classList.toggle('sr-only', !e.currentTarget.checked);
  });

  document.getElementById('pickup-by-preset')?.addEventListener('change', (e) => {
    const inp = document.getElementById('pickup-by-custom');
    if (inp) inp.classList.toggle('sr-only', e.currentTarget.value !== 'Otra persona');
  });

  document.getElementById('form-school-pickup')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) {
      showToast('Debes pertenecer a un hogar activo para gestionar retiros.', { variant: 'error' });
      return;
    }

    const form = new FormData(e.currentTarget);
    const isRecurring = Boolean(document.getElementById('pickup-is-recurring')?.checked);
    activitiesUiState = { ...activitiesUiState, busy: true };
    render(getState());

    try {
      await saveSchoolPickup(session, {
        id: String(form.get('id') || '') || null,
        householdId,
        pickupDate: String(form.get('pickupDate') || ''),
        isRecurring,
        recurrenceWeekday: isRecurring ? Number(form.get('recurrenceWeekday')) : null,
        pickupTime: String(form.get('pickupTime') || ''),
        pickupBy: resolvePickupBy(form.get('pickupByPreset'), form.get('pickupByCustom')),
        pickupPlace: String(form.get('pickupPlace') || 'Colegio'),
        destination: String(form.get('destination') || ''),
        linkedVisitId: String(form.get('linkedVisitId') || '') || null,
        notes: String(form.get('notes') || ''),
      });
      activitiesUiState = { ...activitiesUiState, busy: false, pickupModalOpen: false, pickupDraft: null };
      await refreshActivitiesState();
      showToast('Retiro guardado.');
    } catch (err) {
      activitiesUiState = { ...activitiesUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar el retiro.', { variant: 'error' });
    }
  });

  document.querySelectorAll('[data-suspend-pickup]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-suspend-pickup');
      const pickup = (getState().activities?.pickups || []).find((p) => p.id === id);
      if (!pickup) return;
      try {
        await suspendSchoolPickup(getState().session, { pickup });
        await refreshActivitiesState();
        showToast('Retiro suspendido conservando historial.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  // Colegio, trabajos, estudio y fútbol / recreación
  document.getElementById('btn-new-school-activity')?.addEventListener('click', () => {
    activitiesUiState = {
      ...activitiesUiState,
      sportModalOpen: true,
      sportModalScope: 'school',
      sportDraft: { activity_type: 'school_work', is_recurring: false },
    };
    render(getState());
  });

  document.getElementById('btn-new-sport-activity')?.addEventListener('click', () => {
    activitiesUiState = {
      ...activitiesUiState,
      sportModalOpen: true,
      sportModalScope: 'sport',
      sportDraft: { activity_type: 'training', is_recurring: false },
    };
    render(getState());
  });

  document.querySelectorAll('[data-edit-sport]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-sport');
      const act = (getState().activities?.sportsActivities || []).find((a) => a.id === id);
      if (!act) return;
      const isSchool = ['school_work', 'parent_meeting', 'study', 'school_event'].includes(act.activity_type);
      activitiesUiState = {
        ...activitiesUiState,
        sportModalOpen: true,
        sportModalScope: isSchool ? 'school' : 'sport',
        sportDraft: act,
      };
      render(getState());
    });
  });

  document.getElementById('btn-close-sport-modal')?.addEventListener('click', () => {
    activitiesUiState = { ...activitiesUiState, sportModalOpen: false, sportModalScope: null, sportDraft: null };
    render(getState());
  });

  document.getElementById('sport-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'sport-modal-backdrop') {
      activitiesUiState = { ...activitiesUiState, sportModalOpen: false, sportModalScope: null, sportDraft: null };
      render(getState());
    }
  });

  document.getElementById('sport-is-recurring')?.addEventListener('change', (e) => {
    const wrap = document.getElementById('sport-weekday-wrap');
    if (wrap) wrap.classList.toggle('sr-only', !e.currentTarget.checked);
  });

  document.getElementById('form-sport-activity')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session, activities } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) {
      showToast('Debes pertenecer a un hogar activo para guardar actividades.', { variant: 'error' });
      return;
    }

    const form = new FormData(e.currentTarget);
    const id = String(form.get('id') || '');
    const existing = id
      ? (activities?.sportsActivities || []).find((a) => a.id === id) || null
      : null;
    const isRecurring = Boolean(document.getElementById('sport-is-recurring')?.checked);
    const actDate = String(form.get('activityDate') || '');

    activitiesUiState = { ...activitiesUiState, busy: true };
    render(getState());

    try {
      await saveSportsActivity(session, {
        existing,
        householdId,
        activityType: String(form.get('activityType') || 'training'),
        title: String(form.get('title') || ''),
        activityDate: actDate,
        startTime: String(form.get('startTime') || ''),
        endTime: String(form.get('endTime') || ''),
        location: String(form.get('location') || ''),
        teamCategory: String(form.get('teamCategory') || ''),
        notes: String(form.get('notes') || ''),
        isRecurring,
        recurrenceWeekday: isRecurring ? Number(form.get('recurrenceWeekday')) : null,
        effectiveFrom: actDate,
      });
      activitiesUiState = { ...activitiesUiState, busy: false, sportModalOpen: false, sportModalScope: null, sportDraft: null };
      await refreshActivitiesState();
      showToast('Actividad guardada y sincronizada.');
      samiController.triggerContextualEvent('sports_registered', { verified: true, isBusyOrModalOpen: false });
    } catch (err) {
      activitiesUiState = { ...activitiesUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar la actividad.', { variant: 'error' });
    }
  });

  document.querySelectorAll('[data-suspend-sport]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-suspend-sport');
      const activity = (getState().activities?.sportsActivities || []).find((a) => a.id === id);
      if (!activity) return;
      try {
        await suspendSportsActivity(getState().session, { activity });
        await refreshActivitiesState();
        showToast('Actividad suspendida conservando historial.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  // Excepciones puntuales de actividades o retiros recurrentes
  document.querySelectorAll('[data-ex-sport]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-ex-sport');
      const act = (getState().activities?.sportsActivities || []).find((a) => a.id === id);
      if (!act) return;
      activitiesUiState = {
        ...activitiesUiState,
        exceptionContext: {
          targetKind: 'sports_activity',
          targetId: act.id,
          label: act.title,
          startTime: act.start_time,
          endTime: act.end_time,
          location: act.location,
        },
      };
      render(getState());
    });
  });

  document.querySelectorAll('[data-ex-pickup]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-ex-pickup');
      const pk = (getState().activities?.pickups || []).find((p) => p.id === id);
      if (!pk) return;
      activitiesUiState = {
        ...activitiesUiState,
        exceptionContext: {
          targetKind: 'school_pickup',
          targetId: pk.id,
          label: `Retiro (${pk.pickup_by})`,
          startTime: pk.pickup_time,
          location: pk.pickup_place,
        },
      };
      render(getState());
    });
  });

  document.getElementById('btn-close-act-ex')?.addEventListener('click', () => {
    activitiesUiState = { ...activitiesUiState, exceptionContext: null };
    render(getState());
  });

  document.getElementById('act-exception-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'act-exception-backdrop') {
      activitiesUiState = { ...activitiesUiState, exceptionContext: null };
      render(getState());
    }
  });

  document.getElementById('form-activity-exception')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) {
      showToast('Debes pertenecer a un hogar activo para guardar excepciones.', { variant: 'error' });
      return;
    }

    const form = new FormData(e.currentTarget);
    activitiesUiState = { ...activitiesUiState, busy: true };
    render(getState());

    try {
      await upsertActivityException(session, {
        householdId,
        targetKind: String(form.get('targetKind') || ''),
        targetId: String(form.get('targetId') || ''),
        exceptionDate: String(form.get('exceptionDate') || ''),
        action: String(form.get('action') || 'modified'),
        overrideStartTime: String(form.get('overrideStartTime') || '') || null,
        overrideEndTime: String(form.get('overrideEndTime') || '') || null,
        overrideLocation: String(form.get('overrideLocation') || '') || null,
        overridePickupBy: String(form.get('overridePickupBy') || '') || null,
        notes: String(form.get('notes') || ''),
      });
      activitiesUiState = { ...activitiesUiState, busy: false, exceptionContext: null };
      await refreshActivitiesState();
      showToast('Excepción guardada para esa fecha.');
    } catch (err) {
      activitiesUiState = { ...activitiesUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo guardar la excepción.', { variant: 'error' });
    }
  });
}

function bindSettingsAndInviteEvents() {
  document.getElementById('btn-mode-individual')?.addEventListener('click', () => {
    settingsUiState = { ...settingsUiState, selectedMode: 'individual' };
    render(getState());
  });

  document.getElementById('btn-mode-shared')?.addEventListener('click', () => {
    settingsUiState = { ...settingsUiState, selectedMode: 'family' };
    render(getState());
  });

  document.getElementById('form-create-invitation')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede invitar miembros.', { variant: 'error' });
      return;
    }
    const { session } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) return;

    const form = new FormData(e.currentTarget);
    const invitedEmail = String(form.get('invitedEmail') || '').trim();
    settingsUiState = { ...settingsUiState, busy: true };
    render(getState());

    try {
      const created = await createHouseholdInvitation(session, {
        householdId,
        invitedEmail,
        role: 'member',
        expiresDays: 7,
      });
      const access = await getHouseholdAccessOverview(session, householdId);
      settingsUiState = {
        ...settingsUiState,
        busy: false,
        selectedMode: 'family',
        lastCreatedInvite: created,
      };
      setState({ householdAccess: { loaded: true, ...access } });
      showToast('Enlace de invitación generado.');
    } catch (err) {
      settingsUiState = { ...settingsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo generar la invitación.', { variant: 'error' });
    }
  });

  document.getElementById('btn-copy-invite-link')?.addEventListener('click', async () => {
    const val = document.getElementById('generated-invite-link')?.value || '';
    try {
      await navigator.clipboard?.writeText(val);
      showToast('Enlace copiado al portapapeles.');
    } catch {
      showToast('Copia manualmente el enlace de arriba.', { variant: 'warning' });
    }
  });

  document.querySelectorAll('[data-cancel-invitation]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isCurrentUserOwner()) {
        showToast('Solo el propietario puede cancelar invitaciones.', { variant: 'error' });
        return;
      }
      const invId = btn.getAttribute('data-cancel-invitation');
      const { session } = getState();
      const householdId = getCurrentHouseholdId();
      try {
        await cancelHouseholdInvitation(session, invId);
        const access = await getHouseholdAccessOverview(session, householdId);
        settingsUiState = { ...settingsUiState, lastCreatedInvite: null };
        setState({ householdAccess: { loaded: true, ...access } });
        showToast('Invitación cancelada.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-reinvite-email]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const email = btn.getAttribute('data-reinvite-email') || '';
      const inp = document.getElementById('invite-email');
      if (inp) {
        inp.value = email;
        inp.focus();
      }
    });
  });

  document.querySelectorAll('[data-revoke-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isCurrentUserOwner()) {
        showToast('Solo el propietario puede administrar miembros.', { variant: 'error' });
        return;
      }
      const memberId = btn.getAttribute('data-revoke-member');
      const memberName = btn.getAttribute('data-revoke-name') || 'este miembro';
      const { session } = getState();
      const householdId = getCurrentHouseholdId();
      if (!memberId || !householdId) return;

      if (
        typeof window !== 'undefined' &&
        typeof window.confirm === 'function' &&
        !window.confirm(
          `¿Revocar el acceso compartido de ${memberName}? Se conservarán todas las visitas, actividades e historial.`
        )
      ) {
        return;
      }

      try {
        await revokeHouseholdMember(session, { householdId, memberUserId: memberId });
        await hydrateAuthenticatedUser(session);
        showToast('Acceso revocado. El historial se conservó intacto.');
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    });
  });

  document.getElementById('btn-switch-individual')?.addEventListener('click', async () => {
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede cambiar la modalidad del hogar.', { variant: 'error' });
      return;
    }
    const { session } = getState();
    const householdId = getCurrentHouseholdId();
    if (!session || !householdId) return;

    if (
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function' &&
      !window.confirm(
        '¿Volver al modo individual? Se revocará el acceso compartido de la otra persona, pero conservarás todas tus visitas, turnos, actividades e historial.'
      )
    ) {
      return;
    }

    try {
      await switchToIndividualMode(session, householdId);
      settingsUiState = { ...settingsUiState, selectedMode: 'individual', lastCreatedInvite: null };
      await hydrateAuthenticatedUser(session);
      showToast('SamiTime volvió al modo individual conservando todos tus datos.');
    } catch (err) {
      showToast(err.message, { variant: 'error' });
    }
  });

  document.getElementById('form-shift-privacy')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isCurrentUserOwner()) {
      showToast('Solo el propietario puede cambiar la privacidad de sus turnos.', { variant: 'error' });
      return;
    }
    const { session, shifts } = getState();
    if (!session) return;
    const mode = document.getElementById('select-shift-sharing')?.value || 'none';
    try {
      const updated = await updateShiftSharingMode(session, {
        cycleId: shifts.cycle.id,
        shiftSharingMode: mode,
      });
      const nextCycles = (shifts.cycles || []).map((c) => ({ ...c, shift_sharing_mode: mode }));
      setState({
        shifts: {
          ...shifts,
          cycle: updated || { ...shifts.cycle, shift_sharing_mode: mode },
          cycles: nextCycles,
        },
      });
      showToast('Privacidad de tus turnos laborales actualizada.');
    } catch (err) {
      showToast(err.message, { variant: 'error' });
    }
  });

  // Modal de respuesta a invitación
  const dismissInvite = () => {
    clearPendingInviteToken();
    setState({ pendingInvite: null });
  };
  document.getElementById('btn-close-invite-modal')?.addEventListener('click', dismissInvite);
  document.getElementById('btn-dismiss-invite')?.addEventListener('click', dismissInvite);

  document.getElementById('btn-accept-invite')?.addEventListener('click', async () => {
    const { session, pendingInvite } = getState();
    if (!session || !pendingInvite?.raw_token) return;
    settingsUiState = { ...settingsUiState, busy: true };
    render(getState());

    try {
      await respondHouseholdInvitation(session, {
        rawToken: pendingInvite.raw_token,
        decision: 'accept',
      });
      clearPendingInviteToken();
      await hydrateAuthenticatedUser(session);
      settingsUiState = { ...settingsUiState, busy: false };
      setState({ pendingInvite: null });
      navigateTo('inicio');
      showToast('¡Invitación aceptada! Modo compartido activo.');
    } catch (err) {
      settingsUiState = { ...settingsUiState, busy: false };
      render(getState());
      showToast(err.message, { variant: 'error' });
    }
  });

  document.getElementById('btn-reject-invite')?.addEventListener('click', async () => {
    const { session, pendingInvite } = getState();
    if (!session || !pendingInvite?.raw_token) return;
    settingsUiState = { ...settingsUiState, busy: true };
    render(getState());

    try {
      await respondHouseholdInvitation(session, {
        rawToken: pendingInvite.raw_token,
        decision: 'reject',
      });
      clearPendingInviteToken();
      settingsUiState = { ...settingsUiState, busy: false };
      setState({ pendingInvite: null });
      showToast('Invitación rechazada.');
    } catch (err) {
      settingsUiState = { ...settingsUiState, busy: false };
      render(getState());
      showToast(err.message, { variant: 'error' });
    }
  });
}

function getCalendarExportSourcesFromState(state) {
  const ownerCycles = state.shifts?.cycles?.length ? state.shifts.cycles : state.shifts?.cycle || null;
  return {
    cycle: ownerCycles,
    corrections: state.shifts?.corrections || [],
    exceptions: state.shifts?.exceptions || [],
    visits: state.visits?.items?.length ? state.visits.items : state.calendarSources?.visits || [],
    activities: state.calendarSources?.activities || [],
    school: state.activities?.school || state.calendarSources?.school || null,
    pickups: state.activities?.pickups?.length
      ? state.activities.pickups
      : state.calendarSources?.pickups || [],
    sportsActivities: state.activities?.sportsActivities?.length
      ? state.activities.sportsActivities
      : state.calendarSources?.sportsActivities || [],
    activityExceptions: state.activities?.activityExceptions?.length
      ? state.activities.activityExceptions
      : state.calendarSources?.activityExceptions || [],
    availability: state.calendarSources?.availability || [],
  };
}

function buildCurrentExportPayload({ forceFamilySafe = false } = {}) {
  const st = getState();
  const todayStr = toLocalDateString();
  const [tYear, tMonth] = todayStr.split('-').map(Number);
  const isOwner = st.isHouseholdOwner !== false;

  return buildCalendarExportData({
    period: exportUiState.period || 'week',
    anchorDate: calendarUiState.selectedDate || todayStr,
    year: calendarUiState.year || tYear,
    month: calendarUiState.month || tMonth,
    customStart: exportUiState.customStart || todayStr,
    customEnd: exportUiState.customEnd || todayStr,
    audience: forceFamilySafe ? 'family' : exportUiState.audience || 'family',
    isHouseholdOwner: forceFamilySafe ? false : isOwner,
    householdName: st.activeHousehold?.name || 'SamiTime',
    sources: getCalendarExportSourcesFromState(st),
  });
}

function bindExportAndShareEvents() {
  document.getElementById('btn-open-calendar-export')?.addEventListener('click', () => {
    const todayStr = toLocalDateString();
    exportUiState = {
      ...exportUiState,
      open: true,
      customStart: exportUiState.customStart || calendarUiState.selectedDate || todayStr,
      customEnd: exportUiState.customEnd || addDays(calendarUiState.selectedDate || todayStr, 6),
      lastFallbackNotice: '',
    };
    render(getState());
  });

  const closeExport = () => {
    exportUiState = { ...exportUiState, open: false, busy: false, lastFallbackNotice: '' };
    render(getState());
  };

  document.getElementById('btn-close-export-modal')?.addEventListener('click', closeExport);
  document.getElementById('export-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'export-modal-backdrop') closeExport();
  });

  document.getElementById('export-period-select')?.addEventListener('change', (e) => {
    exportUiState = { ...exportUiState, period: e.currentTarget.value, lastFallbackNotice: '' };
    render(getState());
  });

  document.getElementById('export-custom-start')?.addEventListener('change', (e) => {
    exportUiState = { ...exportUiState, customStart: e.currentTarget.value, lastFallbackNotice: '' };
    render(getState());
  });

  document.getElementById('export-custom-end')?.addEventListener('change', (e) => {
    exportUiState = { ...exportUiState, customEnd: e.currentTarget.value, lastFallbackNotice: '' };
    render(getState());
  });

  document.getElementById('export-audience-select')?.addEventListener('change', (e) => {
    exportUiState = { ...exportUiState, audience: e.currentTarget.value, lastFallbackNotice: '' };
    render(getState());
  });

  document.getElementById('btn-export-pdf')?.addEventListener('click', async () => {
    exportUiState = { ...exportUiState, busy: 'pdf', lastFallbackNotice: '' };
    render(getState());
    try {
      const data = buildCurrentExportPayload();
      const result = await renderCalendarToPdf(data);
      triggerFileDownload(result.blob, result.fileName);
      exportUiState = { ...exportUiState, busy: false };
      render(getState());
      showToast('Calendario PDF descargado.');
    } catch (err) {
      exportUiState = { ...exportUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo generar el PDF.', { variant: 'error' });
    }
  });

  document.getElementById('btn-export-png')?.addEventListener('click', async () => {
    exportUiState = { ...exportUiState, busy: 'png', lastFallbackNotice: '' };
    render(getState());
    try {
      const data = buildCurrentExportPayload();
      const result = await renderCalendarToPng(data);
      triggerFileDownload(result.blob, result.fileName);
      exportUiState = { ...exportUiState, busy: false };
      render(getState());
      showToast('Imagen PNG descargada.');
    } catch (err) {
      exportUiState = { ...exportUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo generar la imagen PNG.', { variant: 'error' });
    }
  });

  document.getElementById('btn-share-calendar-wa')?.addEventListener('click', async () => {
    exportUiState = { ...exportUiState, busy: 'share', lastFallbackNotice: '' };
    render(getState());
    try {
      // Nunca comparte turnos laborales privados al compartir el calendario por WhatsApp
      const safeData = buildCurrentExportPayload({ forceFamilySafe: true });
      const png = await renderCalendarToPng(safeData);
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://samitime.pages.dev';
      const summaryText = buildCalendarWhatsAppSummary(safeData, { appUrl: `${origin}/#/calendario` });
      const shareRes = await shareExportedFileOrFallback({
        file: png.file,
        blob: png.blob,
        fileName: png.fileName,
        title: safeData.title,
        text: summaryText,
      });

      if (shareRes.shared) {
        exportUiState = { ...exportUiState, busy: false };
        render(getState());
        showToast('Menú compartir abierto (sin turnos privados).');
      } else if (shareRes.cancelled) {
        exportUiState = { ...exportUiState, busy: false };
        render(getState());
      } else {
        exportUiState = {
          ...exportUiState,
          busy: false,
          lastFallbackNotice:
            'Tu navegador descargó la imagen PNG del calendario (sin turnos privados). Ahora puedes adjuntarla en WhatsApp o pulsar "Abrir resumen en WhatsApp".',
        };
        render(getState());
        showToast('Imagen descargada para enviar por WhatsApp.');
      }
    } catch (err) {
      exportUiState = { ...exportUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudo compartir el calendario.', { variant: 'error' });
    }
  });
}

function bindNotificationsEvents() {
  document.getElementById('btn-open-notifications')?.addEventListener('click', async () => {
    notificationsUiState = { ...notificationsUiState, open: true };
    render(getState());
    await refreshNotificationsState();
  });

  const closeNotifs = () => {
    notificationsUiState = { ...notificationsUiState, open: false };
    render(getState());
  };

  document.getElementById('btn-close-notifications')?.addEventListener('click', closeNotifs);
  document.getElementById('notifications-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'notifications-modal-backdrop') closeNotifs();
  });

  document.getElementById('btn-go-notif-prefs')?.addEventListener('click', () => {
    notificationsUiState = { ...notificationsUiState, open: false };
    navigateTo('configuracion');
    setTimeout(() => {
      document.getElementById('card-notification-preferences')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  });

  document.getElementById('btn-mark-all-notifs-read')?.addEventListener('click', async () => {
    const { session, notifications } = getState();
    if (!session) return;
    try {
      await markAllNotificationsRead(session);
      const nowIso = new Date().toISOString();
      setState({
        notifications: {
          ...notifications,
          items: (notifications?.items || []).map((n) => (n.read_at ? n : { ...n, read_at: nowIso })),
        },
      });
      showToast('Todas las notificaciones marcadas como leídas.');
    } catch (err) {
      showToast(err.message || 'No se pudieron actualizar.', { variant: 'error' });
    }
  });

  document.querySelectorAll('[data-read-notif]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-read-notif');
      const { session, notifications } = getState();
      if (!session || !id) return;
      try {
        await markNotificationRead(session, id);
        const nowIso = new Date().toISOString();
        setState({
          notifications: {
            ...notifications,
            items: (notifications?.items || []).map((n) => (n.id === id ? { ...n, read_at: nowIso } : n)),
          },
        });
      } catch (err) {
        showToast(err.message || 'No se pudo marcar como leída.', { variant: 'error' });
      }
    });
  });

  document.querySelectorAll('[data-open-notif]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-open-notif');
      const { session, notifications } = getState();
      const notif = (notifications?.items || []).find((n) => n.id === id);
      if (!notif) return;

      if (!notif.read_at && session) {
        markNotificationRead(session, id).catch(() => {});
        const nowIso = new Date().toISOString();
        setState({
          notifications: {
            ...notifications,
            items: (notifications?.items || []).map((n) => (n.id === id ? { ...n, read_at: nowIso } : n)),
          },
        });
      }

      notificationsUiState = { ...notificationsUiState, open: false };
      if (notif.entity_type === 'visit' && notif.entity_id) {
        visitsUiState = { ...visitsUiState, detailVisitId: notif.entity_id };
      }
      if (notif.event_date && notif.target_route === 'calendario') {
        const [y, m] = notif.event_date.split('-').map(Number);
        calendarUiState = { ...calendarUiState, year: y, month: m, selectedDate: notif.event_date };
      }
      navigateTo(notif.target_route || 'visitas');
    });
  });

  document.getElementById('form-notification-preferences')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { session, notifications } = getState();
    if (!session) return;

    const form = new FormData(e.currentTarget);
    const nextPrefs = {
      browser_notifications_enabled: Boolean(notifications?.preferences?.browser_notifications_enabled),
    };
    for (const cat of NOTIFICATION_CATEGORIES) {
      nextPrefs[cat.id] = Boolean(form.get(cat.id));
    }

    settingsUiState = { ...settingsUiState, busy: true };
    render(getState());

    try {
      const saved = await saveNotificationPreferences(session, nextPrefs);
      settingsUiState = { ...settingsUiState, busy: false };
      setState({
        notifications: {
          ...getState().notifications,
          preferences: saved,
        },
      });
      await refreshNotificationsState();
      showToast('Preferencias de notificaciones guardadas.');
    } catch (err) {
      settingsUiState = { ...settingsUiState, busy: false };
      render(getState());
      showToast(err.message || 'No se pudieron guardar las preferencias.', { variant: 'error' });
    }
  });

  document.getElementById('btn-enable-browser-notifs')?.addEventListener('click', async () => {
    const { session, notifications } = getState();
    if (!session) return;

    const result = await requestBrowserNotificationPermission();
    try {
      const saved = await saveNotificationPreferences(session, {
        ...(notifications?.preferences || DEFAULT_NOTIFICATION_PREFERENCES),
        browser_notifications_enabled: result.granted,
      });
      setState({
        notifications: {
          ...getState().notifications,
          preferences: saved,
        },
      });
      showToast(result.reason, { variant: result.granted ? 'info' : 'warning' });
    } catch {
      showToast(result.reason, { variant: result.granted ? 'info' : 'warning' });
    }
  });
}

async function bootstrap() {
  const initialTheme = applyTheme(getStoredTheme());
  const pendingToken = capturePendingInviteFromUrl();
  if (pendingToken) {
    authUiState = { ...authUiState, hasPendingInvite: true };
  }
  setState({ theme: initialTheme, route: getRouteFromHash() });

  subscribe((nextState) => render(nextState));

  initPwa({
    onStateChange: (pwa) => setState({ pwa }),
  });

  const callback = await consumeAuthCallbackFromUrl();

  const cfg = getSupabaseConfig();
  if (cfg.configured) {
    await refreshConnectionStatus();
  }

  let recoveryMode = false;
  let activeSession = null;

  if (callback?.error) {
    authUiState = {
      ...authUiState,
      mode: 'login',
      canResend: true,
      feedback: { type: 'error', text: callback.error },
    };
  }

  if (callback?.session) {
    activeSession = callback.session;
    recoveryMode = callback.type === 'recovery';
  } else {
    activeSession = await restoreValidSession();
  }

  if (activeSession && !recoveryMode) {
    await hydrateAuthenticatedUser(activeSession);
  } else if (activeSession && recoveryMode) {
    setState({ session: activeSession, recoveryMode: true });
  }

  setState({ ready: true });

  if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', () => {
      if (getState().session) {
        setState({ route: getRouteFromHash() });
      }
    });
    const touchInactivity = () => resetInactivityLockTimer();
    window.addEventListener('pointerdown', touchInactivity, { passive: true });
    window.addEventListener('keydown', touchInactivity, { passive: true });
    window.addEventListener('touchstart', touchInactivity, { passive: true });
  }

  resetInactivityLockTimer();

  if (typeof document !== 'undefined') {
    const maybeSyncSharedMember = () => {
      const st = getState();
      if (!st.session?.access_token || st.locked) return;
      if (st.isSharedActive && st.isHouseholdOwner === false) {
        if (Date.now() - lastMemberSyncAt > 2500) {
          refreshAvailabilityForVisibleRange({ includeSharedData: true });
        }
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && getState().session?.access_token) {
        refreshNotificationsState();
        resetInactivityLockTimer();
        maybeSyncSharedMember();
      }
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', maybeSyncSharedMember);
      window.setInterval(() => {
        const st = getState();
        if (
          document.visibilityState === 'visible' &&
          st.session?.access_token &&
          !st.locked &&
          st.route === 'calendario' &&
          st.isSharedActive &&
          st.isHouseholdOwner === false
        ) {
          refreshAvailabilityForVisibleRange({ includeSharedData: true });
        }
      }, 20000);
    }
  }
}

bootstrap();
