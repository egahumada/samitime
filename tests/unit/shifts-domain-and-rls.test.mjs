import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MANUAL_CYCLE_NAME,
  addDays,
  buildCorrectionsMap,
  buildExceptionsMap,
  buildMonthManual6x2Plan,
  computeShiftForDate,
  createDefaultPattern,
  formatTimeRange,
  getMonthGrid,
  getShiftsSummary,
  isOvernightShift,
  normalizePatternDays,
  validateTimePair,
} from '../../src/domain/shifts.js';
import { saveSupabaseConfig, clearSupabaseConfig } from '../../src/config.js';
import { signInWithPassword, signOut } from '../../src/services/supabase-auth.js';
import {
  deleteShiftException,
  getActiveShiftCycle,
  getShiftCorrections,
  getShiftCycles,
  getShiftExceptions,
  migrateLegacyCycleToManualMode,
  saveMonthManualShifts,
  saveShiftCycle,
  upsertShiftException,
} from '../../src/services/shifts-db.js';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

globalThis.localStorage = globalThis.localStorage || makeMemoryStorage();
globalThis.sessionStorage = globalThis.sessionStorage || makeMemoryStorage();

test('6x2 cycle math: 6 same shifts + 2 free days, rotation forward, and start_date applies forward only', () => {
  const morning6 = createDefaultPattern('morning');
  const afternoon6 = createDefaultPattern('afternoon');
  const night6 = createDefaultPattern('night');
  assert.equal(morning6.every((d) => d.shiftType === 'morning'), true);
  assert.equal(afternoon6.every((d) => d.shiftType === 'afternoon'), true);
  assert.equal(night6.every((d) => d.shiftType === 'night'), true);

  // Rotating 6x2 forward: Cycle 1 = 6M+2L, Cycle 2 = 6T+2L, Cycle 3 = 6N+2L
  const rotCycle = {
    id: 'cyc-rot-1',
    start_date: '2026-12-01',
    rotation_mode: 'forward',
    pattern_days: morning6,
  };
  assert.equal(computeShiftForDate('2026-11-30', rotCycle), null); // never overwrites before start_date
  for (let d = 0; d < 6; d += 1) {
    assert.equal(computeShiftForDate(addDays('2026-12-01', d), rotCycle).effective.shiftType, 'morning');
    assert.equal(computeShiftForDate(addDays('2026-12-01', 8 + d), rotCycle).effective.shiftType, 'afternoon');
    assert.equal(computeShiftForDate(addDays('2026-12-01', 16 + d), rotCycle).effective.shiftType, 'night');
    assert.equal(computeShiftForDate(addDays('2026-12-01', 24 + d), rotCycle).effective.shiftType, 'morning');
  }
  assert.equal(computeShiftForDate('2026-12-07', rotCycle).isWorkDay, false);
  assert.equal(computeShiftForDate('2026-12-08', rotCycle).isWorkDay, false);

  // Starting a new segment on Day 5 (2026-12-05 -> Tarde) preserves Dec 1..4 and applies Dec 5 forward!
  const timeline = [
    rotCycle,
    {
      id: 'cyc-rot-2',
      start_date: '2026-12-05',
      rotation_mode: 'forward',
      pattern_days: afternoon6,
    },
  ];
  assert.equal(computeShiftForDate('2026-12-01', timeline).effective.shiftType, 'morning');
  assert.equal(computeShiftForDate('2026-12-04', timeline).effective.shiftType, 'morning');
  assert.equal(computeShiftForDate('2026-12-05', timeline).effective.shiftType, 'afternoon');
  assert.equal(computeShiftForDate('2026-12-10', timeline).effective.shiftType, 'afternoon');
  assert.equal(computeShiftForDate('2026-12-11', timeline).isWorkDay, false);
  assert.equal(computeShiftForDate('2026-12-13', timeline).effective.shiftType, 'night'); // rotates forward

  // Fixed (rotation_mode: 'none') still supports 6 distinct shifts across forward cycles
  const sixDistinctDays = normalizePatternDays([
    { dayIndex: 1, shiftType: 'afternoon', startTime: '14:00', endTime: '22:00' },
    { dayIndex: 2, shiftType: 'morning', startTime: '06:30', endTime: '14:30' },
    { dayIndex: 3, shiftType: 'night', startTime: '23:00', endTime: '07:00' },
    { dayIndex: 4, shiftType: 'custom', label: 'Refuerzo', startTime: '09:00', endTime: '18:00' },
    { dayIndex: 5, shiftType: 'morning', startTime: '07:00', endTime: '15:00' },
    { dayIndex: 6, shiftType: 'night', startTime: '22:00', endTime: '06:00' },
  ]);

  const cycle = {
    id: 'cyc-1',
    start_date: '2026-12-16', // Wednesday
    rotation_mode: 'none',
    pattern_days: sixDistinctDays,
  };

  for (let c = 0; c < 3; c += 1) {
    let workCount = 0;
    let offCount = 0;
    for (let d = 0; d < 8; d += 1) {
      const dateStr = addDays(cycle.start_date, c * 8 + d);
      const info = computeShiftForDate(dateStr, cycle);
      assert.equal(info.cycleDay, d + 1);
      if (d < 6) {
        workCount += 1;
        assert.equal(info.isWorkDay, true);
        assert.equal(info.effective.shiftType, sixDistinctDays[d].shiftType);
      } else {
        offCount += 1;
        assert.equal(info.isWorkDay, false);
        assert.equal(info.effective.shiftType, 'off');
      }
    }
    assert.equal(workCount, 6);
    assert.equal(offCount, 2);
  }
});

test('Overnight night shifts crossing midnight are valid and formatted clearly', () => {
  assert.equal(isOvernightShift('23:00', '07:00'), true);
  assert.equal(validateTimePair('23:00', '07:00').valid, true);
  assert.equal(validateTimePair('23:00', '07:00').crossesMidnight, true);
  assert.equal(formatTimeRange('23:00', '07:00', 'night'), '23:00–07:00 (+1 día)');
  assert.equal(validateTimePair('07:00', '07:00').valid, false);
});

test('Exceptions only alter target date, never modify other cycles, and deletion restores base shift', () => {
  const cycle = {
    id: 'cyc-1',
    start_date: '2026-12-15',
    pattern_days: normalizePatternDays([
      { shiftType: 'morning', startTime: '07:00', endTime: '15:00' },
      { shiftType: 'morning', startTime: '07:00', endTime: '15:00' },
      { shiftType: 'afternoon', startTime: '15:00', endTime: '23:00' },
      { shiftType: 'afternoon', startTime: '15:00', endTime: '23:00' },
      { shiftType: 'night', startTime: '23:00', endTime: '07:00' },
      { shiftType: 'night', startTime: '23:00', endTime: '07:00' },
    ]),
  };

  // Day 1 of cycle 2 = 2026-12-23 (normally morning) -> set vacation
  // Day 7 of cycle 1 = 2026-12-21 (normally off) -> add extra work day
  const exceptions = [
    {
      exception_date: '2026-12-23',
      kind: 'vacation',
      shift_type: 'off',
      notes: 'Vacaciones',
    },
    {
      exception_date: '2026-12-21',
      kind: 'extra_work',
      shift_type: 'afternoon',
      start_time: '14:00',
      end_time: '20:00',
    },
  ];
  const exMap = buildExceptionsMap(exceptions);

  // Cycle 1 Day 1 (2026-12-15) untouched
  const dec15 = computeShiftForDate('2026-12-15', cycle, exMap);
  assert.equal(dec15.hasException, false);
  assert.equal(dec15.effective.shiftType, 'morning');

  // Modified future date 2026-12-23 shows exception + keeps base shift reference
  const dec23 = computeShiftForDate('2026-12-23', cycle, exMap);
  assert.equal(dec23.hasException, true);
  assert.equal(dec23.isWorkDay, false);
  assert.equal(dec23.effective.label, 'Vacaciones');
  assert.equal(dec23.base.shiftType, 'morning');

  // Cycle 3 Day 1 (2026-12-31) remains untouched morning!
  const dec31 = computeShiftForDate('2026-12-31', cycle, exMap);
  assert.equal(dec31.hasException, false);
  assert.equal(dec31.effective.shiftType, 'morning');

  // Removing exception restores original calculated morning shift
  const afterDeleteMap = buildExceptionsMap(exceptions.filter((e) => e.exception_date !== '2026-12-23'));
  const dec23Restored = computeShiftForDate('2026-12-23', cycle, afterDeleteMap);
  assert.equal(dec23Restored.hasException, false);
  assert.equal(dec23Restored.effective.shiftType, 'morning');

  // Summary calculates next free day & next cycle cleanly
  const summary = getShiftsSummary('2026-12-15', cycle, []);
  assert.equal(summary.nextFree.date, '2026-12-21');
  assert.equal(summary.nextFree.daysRemaining, 6);
  assert.equal(summary.nextCycleDate, '2026-12-23');

  // Month grid has unique dates (no duplicate events)
  const grid = getMonthGrid(2026, 12);
  const uniqueDates = new Set(grid.map((c) => c.date));
  assert.equal(uniqueDates.size, grid.length);
});

test('Supabase persistence across logout/login and strict RLS isolation for shifts & exceptions', async () => {
  const mock = await createMockSupabaseServer();
  mock.seedUser({ email: 'user.a@samitime.test', password: 'Password123!', fullName: 'User A' });
  const userB = mock.seedUser({ email: 'user.b@samitime.test', password: 'Password123!', fullName: 'User B' });

  try {
    const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
    const sessionA1 = await signInWithPassword({
      email: 'user.a@samitime.test',
      password: 'Password123!',
      config: cfg,
    });

    const savedCycle = await saveShiftCycle(
      sessionA1,
      {
        startDate: '2026-12-15',
        patternDays: normalizePatternDays([
          { shiftType: 'morning', startTime: '07:00', endTime: '15:00' },
          { shiftType: 'morning', startTime: '07:00', endTime: '15:00' },
          { shiftType: 'afternoon', startTime: '15:00', endTime: '23:00' },
          { shiftType: 'afternoon', startTime: '15:00', endTime: '23:00' },
          { shiftType: 'night', startTime: '23:00', endTime: '07:00' },
          { shiftType: 'night', startTime: '23:00', endTime: '07:00' },
        ]),
      },
      { config: cfg }
    );
    assert.ok(savedCycle.id);

    await upsertShiftException(
      sessionA1,
      {
        cycleId: savedCycle.id,
        exceptionDate: '2026-12-19',
        kind: 'off',
        shiftType: 'off',
        notes: 'Descanso especial',
      },
      { config: cfg }
    );

    // Sign out (device 1) and sign in again (device 2)
    await signOut({ session: sessionA1, config: cfg });
    const sessionA2 = await signInWithPassword({
      email: 'user.a@samitime.test',
      password: 'Password123!',
      config: cfg,
    });

    const loadedCycle = await getActiveShiftCycle(sessionA2, { config: cfg });
    const loadedEx = await getShiftExceptions(sessionA2, { config: cfg });
    assert.equal(loadedCycle.id, savedCycle.id);
    assert.equal(loadedEx.length, 1);
    assert.equal(loadedEx[0].exception_date, '2026-12-19');

    // User B cannot read User A's shift_cycles or shift_exceptions under RLS
    const sessionB = await signInWithPassword({
      email: 'user.b@samitime.test',
      password: 'Password123!',
      config: cfg,
    });
    assert.equal(await getActiveShiftCycle(sessionB, { config: cfg }), null);
    assert.deepEqual(await getShiftExceptions(sessionB, { config: cfg }), []);

    // User B cannot create an exception attached to User A's cycle
    await assert.rejects(
      () =>
        upsertShiftException(
          sessionB,
          {
            cycleId: savedCycle.id,
            exceptionDate: '2026-12-20',
            kind: 'off',
            shiftType: 'off',
          },
          { config: cfg }
        ),
      /row-level security/i
    );

    // Verify User A can delete their own exception and restore base shift
    await deleteShiftException(sessionA2, { exceptionDate: '2026-12-19' }, { config: cfg });
    assert.deepEqual(await getShiftExceptions(sessionA2, { config: cfg }), []);
    assert.ok(userB.userId);
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});

test('Manual month-by-month 6x2 planner fills only target month, leaves future months blank, and migrates legacy cycles cleanly', async () => {
  // 1. Pure 6x2 month helper: starting Dec 1 on Day 4 of Tarde -> 3 Tarde (1..3), 2 Libre (4..5), 6 Mañana (6..11), 2 Libre (12..13)...
  const decPlan = buildMonthManual6x2Plan({
    year: 2026,
    month: 12,
    startDay: 1,
    shiftType: 'afternoon',
    cyclePosition: 4,
    rotationMode: 'forward',
  });
  assert.equal(decPlan.length, 31);
  assert.equal(decPlan[0].date, '2026-12-01');
  assert.equal(decPlan[0].shiftType, 'afternoon');
  assert.equal(decPlan[2].shiftType, 'afternoon');
  assert.equal(decPlan[3].shiftType, 'off'); // Dec 4 Libre 1/2
  assert.equal(decPlan[4].shiftType, 'off'); // Dec 5 Libre 2/2
  assert.equal(decPlan[5].shiftType, 'night'); // rotates afternoon -> night for next 6 days (Dec 6..11)
  assert.equal(decPlan[10].shiftType, 'night');
  assert.equal(decPlan[11].shiftType, 'off'); // Dec 12 Libre
  assert.equal(decPlan[30].date, '2026-12-31');
  assert.equal(decPlan.some((d) => d.date.startsWith('2027-01')), false);

  // 2. Manual anchor cycle: assigned December days show cleanly (without blue correction dot), January 2027 is completely blank
  const manualCycle = {
    id: 'cyc-manual',
    name: MANUAL_CYCLE_NAME,
    start_date: '9999-12-31',
    rotation_mode: 'none',
    pattern_days: createDefaultPattern('off'),
  };
  const corrMap = buildCorrectionsMap(
    decPlan.map((d) => ({
      correction_date: d.date,
      shift_type: d.shiftType,
      start_time: d.startTime,
      end_time: d.endTime,
    }))
  );
  const dec1 = computeShiftForDate('2026-12-01', manualCycle, new Map(), corrMap);
  assert.equal(dec1.effective.shiftType, 'afternoon');
  assert.equal(dec1.hasCorrection, false);
  assert.equal(computeShiftForDate('2027-01-01', manualCycle, new Map(), corrMap), null);
  assert.equal(computeShiftForDate('2027-01-15', manualCycle, new Map(), corrMap), null);

  const summary = getShiftsSummary('2026-12-30', manualCycle, [], [...corrMap.values()]);
  assert.equal(summary.futureCycleStart, null);
  assert.equal(summary.upcomingDays.every((d) => d.date.startsWith('2026-12-')), true);

  // 3. Persistence & legacy migration via Mock Supabase
  const mock = await createMockSupabaseServer();
  mock.seedUser({ email: 'manual@samitime.test', password: 'Password123!', fullName: 'Manual User' });
  try {
    const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
    const session = await signInWithPassword({
      email: 'manual@samitime.test',
      password: 'Password123!',
      config: cfg,
    });

    // Save legacy cycle first -> migrateLegacyCycleToManualMode preserves Dec 2026 and leaves Jan 2027 blank
    const legacy = await saveShiftCycle(
      session,
      {
        startDate: '2026-12-01',
        rotationMode: 'forward',
        patternDays: createDefaultPattern('morning'),
      },
      { config: cfg }
    );
    const mig = await migrateLegacyCycleToManualMode(
      session,
      { todayStr: '2026-12-19', cycles: [legacy], corrections: [], exceptions: [] },
      { config: cfg }
    );
    assert.equal(mig.cycles.length, 1);
    assert.equal(mig.cycles[0].name, MANUAL_CYCLE_NAME);
    const migCorrMap = buildCorrectionsMap(mig.corrections);
    assert.ok(migCorrMap.has('2026-12-19'));
    assert.equal(migCorrMap.has('2027-01-01'), false);

    // Save Jan 2027 partial manual days and clear one day back to blank
    await saveMonthManualShifts(
      session,
      {
        year: 2027,
        month: 1,
        entries: [
          { date: '2027-01-02', shiftType: 'morning', startTime: '07:00', endTime: '15:00' },
          { date: '2027-01-03', shiftType: 'off' },
        ],
      },
      { config: cfg }
    );
    const savedCorrs = await getShiftCorrections(session, { config: cfg });
    assert.equal(savedCorrs.some((c) => c.correction_date === '2027-01-02'), true);
    assert.equal(savedCorrs.some((c) => c.correction_date === '2027-01-01'), false);
    assert.equal(savedCorrs.some((c) => c.correction_date === '2027-02-01'), false);

    // Clearing Jan 2027 leaves all of Jan 2027 blank
    await saveMonthManualShifts(session, { year: 2027, month: 1, entries: [] }, { config: cfg });
    const afterClear = await getShiftCorrections(session, { config: cfg });
    assert.equal(afterClear.some((c) => c.correction_date.startsWith('2027-01-')), false);
    assert.equal((await getShiftCycles(session, { config: cfg }))[0].name, MANUAL_CYCLE_NAME);
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});
