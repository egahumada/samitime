import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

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
} from '../../src/services/pattern-lock.js';
import {
  SHIFT_TYPES,
  buildCorrectionsMap,
  buildExceptionsMap,
  computeShiftForDate,
  createDefaultPattern,
  normalizePatternDays,
} from '../../src/domain/shifts.js';
import { SAMI_STATES } from '../../src/ui/components/sami-companion.js';
import {
  SAMI_MANUAL_PHRASES,
  SAMI_MANUAL_STATES,
  createSamiBehaviorController,
  readSamiPreferences,
} from '../../src/services/sami-behavior.js';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';
import { saveSupabaseConfig, clearSupabaseConfig } from '../../src/config.js';
import { signInWithPassword } from '../../src/services/supabase-auth.js';
import {
  deleteShiftCorrection,
  deleteShiftException,
  saveShiftCycle,
  upsertShiftCorrection,
  upsertShiftException,
} from '../../src/services/shifts-db.js';
import {
  createHouseholdInvitation,
  getHouseholdSharedCalendarShifts,
  respondHouseholdInvitation,
} from '../../src/services/household-db.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function installMockStorage() {
  const localMap = new Map();
  const sessionMap = new Map();

  globalThis.localStorage = {
    getItem: (k) => (localMap.has(k) ? localMap.get(k) : null),
    setItem: (k, v) => localMap.set(k, String(v)),
    removeItem: (k) => localMap.delete(k),
  };

  globalThis.sessionStorage = {
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: (k) => sessionMap.delete(k),
  };

  return { localMap, sessionMap };
}

test('validatePatternPoints requiere al menos 4 nodos únicos entre 0 y 8', () => {
  assert.equal(validatePatternPoints(null).valid, false);
  assert.equal(validatePatternPoints([0, 1, 2]).valid, false);
  assert.equal(validatePatternPoints([0, 1, 1, 2]).valid, false);
  assert.equal(validatePatternPoints([0, 1, 2, 9]).valid, false);

  const ok = validatePatternPoints([0, 1, 2, 5, 8]);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.points, [0, 1, 2, 5, 8]);
});

test('Pattern lock guarda hash SHA-256 con salt (nunca patrón plano) y aplica bloqueo tras 5 fallos', async () => {
  const { localMap, sessionMap } = installMockStorage();
  const userId = 'user-owner-123';

  const saved = await savePatternLock({
    userId,
    points: [0, 1, 2, 5, 8],
    autoLockOnStart: true,
  });
  assert.equal(saved.configured, true);
  assert.equal(saved.autoLockOnStart, true);

  // Never stores plaintext points array or sequence
  const rawStored = localMap.get(`samitime.pattern_lock.${userId}`);
  assert.ok(rawStored);
  assert.equal(rawStored.includes('0-1-2-5-8'), false);
  const parsed = JSON.parse(rawStored);
  assert.equal(typeof parsed.salt, 'string');
  assert.equal(parsed.salt.length, 32);
  assert.equal(typeof parsed.hash, 'string');
  assert.equal(parsed.hash.length, 64);

  // Fresh browser session (cleared sessionStorage) with autoLockOnStart -> locks on bootstrap
  sessionMap.clear();
  assert.equal(shouldLockOnBootstrap(userId), true);

  // Wrong attempts decrement counter and lock at 5
  for (let i = 1; i <= 4; i += 1) {
    const res = await verifyPatternLock({ userId, points: [0, 4, 8, 6], nowMs: 1000 });
    assert.equal(res.ok, false);
    assert.equal(res.remainingAttempts, 5 - i);
    assert.equal(res.cooldownSeconds, 0);
  }

  const fifth = await verifyPatternLock({ userId, points: [0, 4, 8, 6], nowMs: 1000 });
  assert.equal(fifth.ok, false);
  assert.equal(fifth.remainingAttempts, 0);
  assert.equal(fifth.cooldownSeconds, 30);

  // Even correct pattern during cooldown must be rejected
  const duringCooldown = await verifyPatternLock({ userId, points: [0, 1, 2, 5, 8], nowMs: 5000 });
  assert.equal(duringCooldown.ok, false);
  assert.ok(duringCooldown.cooldownSeconds > 0);

  // After cooldown expires, correct pattern unlocks cleanly
  const afterCooldown = await verifyPatternLock({ userId, points: [0, 1, 2, 5, 8], nowMs: 32000 });
  assert.equal(afterCooldown.ok, true);
  assert.equal(shouldLockOnBootstrap(userId), false);

  // Manual lock persists across page reload until unlocked or logged out
  markAppLocked(userId);
  assert.equal(shouldLockOnBootstrap(userId), true);
  markAppUnlocked(userId);
  assert.equal(shouldLockOnBootstrap(userId), false);

  // Disable autoLockOnStart, configure inactivity minutes & remove pattern
  const toggled = setPatternAutoLock({ userId, autoLockOnStart: false });
  assert.equal(toggled.autoLockOnStart, false);
  const inact = setPatternInactivityMinutes({ userId, inactivityMinutes: 10 });
  assert.equal(inact.inactivityMinutes, 10);
  removePatternLock(userId);
  assert.equal(getPatternLockStatus(userId).configured, false);
});

test('Corrección de turno programado vs excepción temporal conserva ciclo 6x2 y orden de precedencia', () => {
  const cycle = {
    id: 'cyc-1',
    start_date: '2026-12-01',
    rotation_mode: 'forward',
    pattern_days: createDefaultPattern('morning'), // Days 1-6 Mañana, 7-8 Libre; Cycle 2 rotates to Tarde
  };

  // Day 3 (2026-12-03) base is morning -> correct scheduled shift to afternoon WITHOUT creating exception
  const corrections = [
    {
      correction_date: '2026-12-03',
      shift_type: 'afternoon',
      start_time: '15:00',
      end_time: '23:00',
      notes: 'Corregido al turno real',
    },
  ];
  const corrMap = buildCorrectionsMap(corrections);
  const corrected = computeShiftForDate('2026-12-03', cycle, new Map(), corrMap);
  assert.equal(corrected.hasCorrection, true);
  assert.equal(corrected.hasException, false);
  assert.equal(corrected.effective.shiftType, 'afternoon');
  assert.equal(corrected.effective.label, 'Tarde');

  // Days 7 & 8 remain Libre (6x2 intact) and Cycle 2 (Dec 9+) rotates to Tarde
  assert.equal(computeShiftForDate('2026-12-07', cycle, new Map(), corrMap).isWorkDay, false);
  assert.equal(computeShiftForDate('2026-12-08', cycle, new Map(), corrMap).isWorkDay, false);
  assert.equal(computeShiftForDate('2026-12-09', cycle, new Map(), corrMap).effective.shiftType, 'afternoon');

  // Add temporary replacement exception over the corrected date -> restores corrected scheduled shift when removed
  const exMap = buildExceptionsMap([
    {
      exception_date: '2026-12-03',
      kind: 'replacement',
      shift_type: 'night',
      start_time: '23:00',
      end_time: '07:00',
      notes: 'Reemplazo compañero',
    },
  ]);
  const withException = computeShiftForDate('2026-12-03', cycle, exMap, corrMap);
  assert.equal(withException.hasCorrection, true);
  assert.equal(withException.hasException, true);
  assert.equal(withException.effective.shiftType, 'night');
  assert.equal(withException.base.shiftType, 'afternoon'); // scheduled correction preserved underneath

  // Cycle pattern supports Libre (off) and Feriado (holiday) without requiring times
  assert.ok(SHIFT_TYPES.off && SHIFT_TYPES.holiday);
  const customCycleDays = createDefaultPattern('morning');
  customCycleDays[1] = { dayIndex: 2, shiftType: 'holiday', startTime: '', endTime: '' };
  customCycleDays[4] = { dayIndex: 5, shiftType: 'off', startTime: '', endTime: '' };
  const normalizedWithRest = normalizePatternDays(customCycleDays);
  assert.equal(normalizedWithRest[1].label, 'Feriado');
  assert.equal(normalizedWithRest[1].startTime, '');
  assert.equal(normalizedWithRest[4].label, 'Libre');
  const holidayDay = computeShiftForDate('2026-12-02', {
    start_date: '2026-12-01',
    pattern_days: normalizedWithRest,
  });
  assert.equal(holidayDay.isWorkDay, false);
  assert.equal(holidayDay.effective.label, 'Feriado');
});

test('Sami companion cubre los 8 estados requeridos y RLS protege shift_corrections y calendario compartido', async () => {
  for (const key of ['idle', 'saludo', 'felicidad', 'pensando', 'calendario', 'esperando', 'corriendo', 'sentado']) {
    assert.ok(SAMI_STATES[key], `Missing Sami state: ${key}`);
    assert.ok(SAMI_STATES[key].img.startsWith('/assets/character/'));
    assert.ok(SAMI_STATES[key].motionClass.startsWith('sami-motion-'));
  }

  installMockStorage();
  const mock = await createMockSupabaseServer();
  const owner = mock.seedUser({
    email: 'egahumada@gmail.com',
    password: 'Password123',
    fullName: 'Enzo',
  });
  mock.seedUser({
    email: 'miembro@samitime.test',
    password: 'Password123',
    fullName: 'Familiar',
  });
  const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
  try {
    const ownerSession = await signInWithPassword({
      email: 'egahumada@gmail.com',
      password: 'Password123',
      config: cfg,
    });
    const memberSession = await signInWithPassword({
      email: 'miembro@samitime.test',
      password: 'Password123',
      config: cfg,
    });
    const hhId = owner.householdId;

    const cycle = await saveShiftCycle(
      ownerSession,
      {
        householdId: hhId,
        startDate: '2026-12-01',
        patternDays: createDefaultPattern('morning'),
      },
      { config: cfg }
    );

    await upsertShiftCorrection(
      ownerSession,
      {
        cycleId: cycle.id,
        householdId: hhId,
        correctionDate: '2026-12-03',
        shiftType: 'afternoon',
        startTime: '15:00',
        endTime: '23:00',
        notes: 'Corrección programada',
      },
      { config: cfg }
    );

    await upsertShiftException(
      ownerSession,
      {
        cycleId: cycle.id,
        householdId: hhId,
        exceptionDate: '2026-12-04',
        kind: 'replacement',
        shiftType: 'night',
        startTime: '23:00',
        endTime: '07:00',
      },
      { config: cfg }
    );

    const inv = await createHouseholdInvitation(
      ownerSession,
      { householdId: hhId, invitedEmail: 'miembro@samitime.test' },
      { config: cfg }
    );
    await respondHouseholdInvitation(
      memberSession,
      { rawToken: inv.raw_token, decision: 'accept' },
      { config: cfg }
    );

    // Member can read full shared calendar (Mañana, Tarde, Noche, Libre + correction/exception flags)
    const shared = await getHouseholdSharedCalendarShifts(
      memberSession,
      { householdId: hhId, startDate: '2026-12-01', endDate: '2026-12-08' },
      { config: cfg }
    );
    assert.equal(shared.length, 8);
    assert.equal(shared[2].shift_type, 'afternoon'); // corrected day 3
    assert.equal(shared[2].has_correction, true);
    assert.equal(shared[2].has_exception, false);
    assert.equal(shared[3].shift_type, 'night'); // exception day 4
    assert.equal(shared[3].has_exception, true);
    assert.equal(shared[6].shift_type, 'off'); // day 7 Libre

    // Owner adds a 2nd timeline segment from 2026-12-09 (Tarde, rotativo) -> Member RPC reflects EXACT same schedule
    const cycle2 = await saveShiftCycle(
      ownerSession,
      {
        householdId: hhId,
        startDate: '2026-12-09',
        rotationMode: 'forward',
        patternDays: createDefaultPattern('afternoon'),
      },
      { config: cfg }
    );
    const sharedTimeline = await getHouseholdSharedCalendarShifts(
      memberSession,
      { householdId: hhId, startDate: '2026-12-01', endDate: '2026-12-24' },
      { config: cfg }
    );
    const ownerCycles = [cycle, cycle2];
    const ownerCorrMap = buildCorrectionsMap([
      { correction_date: '2026-12-03', shift_type: 'afternoon', start_time: '15:00', end_time: '23:00' },
    ]);
    const ownerExMap = buildExceptionsMap([
      {
        exception_date: '2026-12-04',
        kind: 'replacement',
        shift_type: 'night',
        start_time: '23:00',
        end_time: '07:00',
      },
    ]);
    for (const row of sharedTimeline) {
      const ownerShift = computeShiftForDate(row.shift_date, ownerCycles, ownerExMap, ownerCorrMap);
      assert.equal(row.shift_type, ownerShift.effective.shiftType, `Mismatch on ${row.shift_date}`);
      assert.equal(row.label, ownerShift.effective.label, `Label mismatch on ${row.shift_date}`);
      assert.equal(row.has_correction, ownerShift.hasCorrection, `Correction flag mismatch on ${row.shift_date}`);
      assert.equal(row.has_exception, ownerShift.hasException, `Exception flag mismatch on ${row.shift_date}`);
    }

    // Member is blocked by RLS from writing/deleting shift_corrections or exceptions
    await assert.rejects(
      () =>
        upsertShiftCorrection(
          memberSession,
          {
            cycleId: cycle.id,
            householdId: hhId,
            correctionDate: '2026-12-05',
            shiftType: 'morning',
            startTime: '07:00',
            endTime: '15:00',
          },
          { config: cfg }
        ),
      /row-level security|propietario/i
    );
    await assert.rejects(
      () => deleteShiftCorrection(memberSession, { correctionDate: '2026-12-03', householdId: hhId }, { config: cfg }),
      /propietario/i
    );
    await deleteShiftException(ownerSession, { exceptionDate: '2026-12-04', householdId: hhId }, { config: cfg });

    // Replacing future tramos when configuring 6x2 from an earlier start_date removes leftover future overrides
    const cycleNight = await saveShiftCycle(
      ownerSession,
      {
        householdId: hhId,
        startDate: '2026-12-05',
        rotationMode: 'forward',
        patternDays: createDefaultPattern('night'),
        replaceFutureCycles: true,
      },
      { config: cfg }
    );
    const cleanedShared = await getHouseholdSharedCalendarShifts(
      memberSession,
      { householdId: hhId, startDate: '2026-12-05', endDate: '2026-12-12' },
      { config: cfg }
    );
    assert.equal(cleanedShared.length, 8);
    assert.equal(cleanedShared.slice(0, 6).every((s) => s.shift_type === 'night'), true);
    assert.equal(cleanedShared.slice(6, 8).every((s) => s.shift_type === 'off'), true);
    assert.ok(cycleNight?.id);
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});

test('Auditoría de seguridad Etapa 8: bloqueo renderizado antes de app-shell y todos los sprites Sami presentes', () => {
  const appSource = fs.readFileSync(path.join(ROOT_DIR, 'src/app.js'), 'utf8');
  const calendarSource = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/views/calendar-view.js'), 'utf8');
  const swSource = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');

  // Lock screen gate occurs before app-shell render
  const lockGatePos = appSource.indexOf('renderLockView(');
  const appShellPos = appSource.indexOf('<div class="app-shell">');
  assert.ok(lockGatePos > 0 && appShellPos > lockGatePos, 'renderLockView must gate app-shell rendering');

  // Owner guards in UI handlers
  assert.ok(appSource.includes("function openShiftModalForDate(dateStr, editMode = 'exception') {\n  if (!isCurrentUserOwner())"));
  assert.ok(appSource.includes('refreshAvailabilityForVisibleRange()'));
  assert.ok(calendarSource.includes('isOwner ? renderExceptionModal(exceptionUi, cycle)'));

  // All 8 Sami character assets exist on disk and are cached in SW
  const poses = [
    'pose-ready.png',
    'pose-celebrating.png',
    'pose-thumbsup.png',
    'pose-pointing.png',
    'pose-cheering.png',
    'pose-diving.png',
    'pose-kicking.png',
    'pose-running.png',
  ];
  for (const pose of poses) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'assets/character', pose)), `Missing sprite ${pose}`);
    assert.ok(swSource.includes(`/assets/character/${pose}`), `SW must cache ${pose}`);
  }
});

test('Sami behavior controller: estados completos, sin repeticiones seguidas, cooldowns y eventos reales', () => {
  installMockStorage();
  for (const key of ['idle', 'saludo', 'celebracion', 'pensativo', 'motivacion', 'futbol', 'descanso', 'despedida']) {
    assert.ok(SAMI_STATES[key], `Missing semantic Sami state: ${key}`);
    assert.ok(SAMI_STATES[key].motionClass.startsWith('sami-motion-'));
  }

  let clock = 10000;
  const ctrl = createSamiBehaviorController({
    now: () => clock,
    rng: () => 0, // always picks first candidate; no-repeat filter guarantees distinct consecutive state/phrase
    cooldowns: { manualMs: 900, contextualMs: 4000, reactionDurationMs: 50000, idleTimeoutMs: 60000 },
  });

  // Unverified contextual tasks must NOT fake congratulations
  assert.equal(ctrl.triggerContextualEvent('task_completed', { verified: false }), null);

  // Verified app_enter triggers greeting once per session
  const enter = ctrl.triggerContextualEvent('app_enter');
  assert.equal(enter.overrideState, 'saludo');
  assert.equal(ctrl.triggerContextualEvent('app_enter'), null);

  // Manual tap cycles without consecutive repeats & respects cooldown
  const tap1 = ctrl.triggerManualReaction();
  assert.ok(SAMI_MANUAL_STATES.includes(tap1.overrideState));
  assert.ok(SAMI_MANUAL_PHRASES.includes(tap1.bubbleText));
  assert.equal(ctrl.triggerManualReaction(), null); // within 900ms cooldown

  clock += 1000;
  const tap2 = ctrl.triggerManualReaction();
  assert.notEqual(tap2.overrideState, tap1.overrideState);
  assert.notEqual(tap2.bubbleText, tap1.bubbleText);

  // Hide / animation toggle persisted safely
  ctrl.updatePreferences({ animationsEnabled: false, visible: false });
  assert.equal(readSamiPreferences().visible, false);
  assert.equal(readSamiPreferences().animationsEnabled, false);
  assert.equal(ctrl.triggerManualReaction(), null);

  ctrl.updatePreferences({ animationsEnabled: true, visible: true });
  clock += 1000;
  assert.ok(ctrl.triggerManualReaction());
  ctrl.destroy();
});
