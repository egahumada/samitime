const SAMI_PREFS_KEY = 'samitime.sami.prefs';

export const SAMI_MANUAL_PHRASES = [
  '¡Vamos!',
  '¡Buen trabajo!',
  '¡Tú puedes!',
  '¡A seguir avanzando!',
  '¡Partidazo!',
  '¡Nuevo desafío!',
];

export const SAMI_MANUAL_STATES = [
  'saludo',
  'felicidad',
  'motivacion',
  'futbol',
  'pensativo',
  'corriendo',
];

export const SAMI_DEFAULT_COOLDOWNS = {
  manualMs: 900,
  contextualMs: 4000,
  reactionDurationMs: 3200,
  idleTimeoutMs: 25000,
};

export function prefersReducedMotionDevice() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function readSamiPreferences() {
  const defaults = { visible: true, animationsEnabled: true };
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(SAMI_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      visible: parsed?.visible !== false,
      animationsEnabled: parsed?.animationsEnabled !== false,
    };
  } catch {
    return defaults;
  }
}

export function saveSamiPreferences(nextPrefs) {
  const clean = {
    visible: nextPrefs?.visible !== false,
    animationsEnabled: nextPrefs?.animationsEnabled !== false,
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SAMI_PREFS_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors
    }
  }
  return clean;
}

export function pickNonRepeatingItem(candidates = [], lastValue = null, rng = Math.random) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const filtered = lastValue ? candidates.filter((item) => item !== lastValue) : candidates;
  const pool = filtered.length > 0 ? filtered : candidates;
  const idx = Math.floor(Math.max(0, Math.min(0.999999, Number(rng()) || 0)) * pool.length);
  return pool[idx];
}

export function createSamiBehaviorController({
  onChange = () => {},
  now = () => Date.now(),
  rng = Math.random,
  cooldowns = {},
} = {}) {
  const cfg = { ...SAMI_DEFAULT_COOLDOWNS, ...cooldowns };
  let prefs = readSamiPreferences();
  let lastManualAt = 0;
  let lastContextualAt = 0;
  let greetedSession = false;
  let lastState = null;
  let lastPhrase = null;
  let activeTimer = null;
  let idleTimer = null;

  let runtime = {
    overrideState: null,
    bubbleText: '',
    source: 'default',
    isResting: false,
  };

  function clearActiveTimer() {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function getSnapshot() {
    const reduced = prefersReducedMotionDevice();
    return {
      visible: prefs.visible,
      animationsEnabled: prefs.animationsEnabled && !reduced,
      userAnimationsSetting: prefs.animationsEnabled,
      reducedMotion: reduced,
      overrideState: runtime.overrideState || (runtime.isResting ? 'descanso' : null),
      bubbleText: runtime.bubbleText,
      source: runtime.source,
      isResting: runtime.isResting,
    };
  }

  function scheduleClear(durationMs) {
    clearActiveTimer();
    if (typeof setTimeout !== 'function') return;
    activeTimer = setTimeout(() => {
      activeTimer = null;
      runtime = {
        ...runtime,
        overrideState: null,
        bubbleText: '',
        source: 'default',
      };
      onChange(getSnapshot());
    }, durationMs);
  }

  function scheduleIdleRest() {
    clearIdleTimer();
    if (typeof setTimeout !== 'function' || !prefs.visible) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!runtime.overrideState && prefs.visible) {
        runtime = {
          ...runtime,
          isResting: true,
          source: 'idle',
        };
        onChange(getSnapshot());
      }
    }, cfg.idleTimeoutMs);
  }

  function noteUserActivity() {
    if (runtime.isResting) {
      runtime = { ...runtime, isResting: false, source: 'default' };
    }
    scheduleIdleRest();
  }

  function triggerManualReaction() {
    const ts = now();
    noteUserActivity();
    if (!prefs.visible) return null;
    if (lastManualAt && ts - lastManualAt < cfg.manualMs) {
      return null;
    }

    const nextState = pickNonRepeatingItem(SAMI_MANUAL_STATES, lastState, rng) || 'saludo';
    const nextPhrase = pickNonRepeatingItem(SAMI_MANUAL_PHRASES, lastPhrase, rng) || '¡Vamos!';
    lastManualAt = ts;
    lastState = nextState;
    lastPhrase = nextPhrase;

    runtime = {
      overrideState: nextState,
      bubbleText: nextPhrase,
      source: 'manual',
      isResting: false,
    };
    scheduleClear(cfg.reactionDurationMs);
    const snap = getSnapshot();
    onChange(snap);
    return snap;
  }

  function triggerContextualEvent(eventType, meta = {}) {
    const ts = now();
    if (!prefs.visible) return null;
    if (meta.isBusyOrModalOpen) return null;
    if (runtime.source === 'manual' && activeTimer) {
      return null; // User manual interaction takes priority over automatic reactions
    }
    if (lastContextualAt && ts - lastContextualAt < cfg.contextualMs && eventType !== 'visit_confirmed') {
      return null;
    }

    let nextState = null;
    let bubbleText = '';
    let durationMs = cfg.reactionDurationMs;

    if (eventType === 'app_enter') {
      if (greetedSession) return null;
      greetedSession = true;
      nextState = 'saludo';
      bubbleText = '¡Hola! ¡Vamos!';
      durationMs = 3000;
    } else if (eventType === 'visit_confirmed' || eventType === 'goal_reached' || eventType === 'task_completed') {
      if (meta.verified !== true) return null;
      const pool = ['celebracion', 'felicidad', 'motivacion'].filter((s) => s !== lastState);
      nextState = pool[0] || 'celebracion';
      bubbleText = eventType === 'visit_confirmed' ? '¡Visita confirmada!' : '¡Buen trabajo!';
    } else if (eventType === 'sports_registered') {
      if (meta.verified !== true) return null;
      nextState = 'futbol';
      bubbleText = '¡Partidazo!';
    } else if (eventType === 'calendar_upcoming') {
      if (!meta.label) return null;
      nextState = 'calendario';
      bubbleText = '';
      durationMs = 2600;
    } else if (eventType === 'section_leave') {
      if (lastState === 'despedida') return null;
      nextState = 'despedida';
      bubbleText = '';
      durationMs = 1800;
    } else {
      return null;
    }

    lastContextualAt = ts;
    lastState = nextState;
    if (bubbleText) lastPhrase = bubbleText;

    runtime = {
      overrideState: nextState,
      bubbleText,
      source: 'contextual',
      isResting: false,
    };
    scheduleClear(durationMs);
    scheduleIdleRest();
    const snap = getSnapshot();
    onChange(snap);
    return snap;
  }

  function updatePreferences(partial) {
    prefs = saveSamiPreferences({ ...prefs, ...partial });
    if (!prefs.visible) {
      clearActiveTimer();
      clearIdleTimer();
      runtime = { overrideState: null, bubbleText: '', source: 'default', isResting: false };
    } else {
      scheduleIdleRest();
    }
    const snap = getSnapshot();
    onChange(snap);
    return snap;
  }

  function destroy() {
    clearActiveTimer();
    clearIdleTimer();
  }

  return {
    getSnapshot,
    triggerManualReaction,
    triggerContextualEvent,
    noteUserActivity,
    updatePreferences,
    destroy,
  };
}
