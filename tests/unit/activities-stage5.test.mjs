import test from 'node:test';
import assert from 'node:assert/strict';

import {
  expandActivitiesForDates,
  normalizeWeeklySchedule,
  timesOverlap,
} from '../../src/domain/activities.js';
import { getCalendarEventsForDates } from '../../src/domain/calendar.js';
import { saveSupabaseConfig, clearSupabaseConfig } from '../../src/config.js';
import { signInWithPassword } from '../../src/services/supabase-auth.js';
import {
  getActivitiesWorkspaceData,
  saveSchoolConfig,
  saveSchoolPickup,
  saveSportsActivity,
  suspendSportsActivity,
  upsertActivityException,
} from '../../src/services/activities-db.js';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';

function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}

globalThis.localStorage = globalThis.localStorage || makeStorage();
globalThis.sessionStorage = globalThis.sessionStorage || makeStorage();

test('School varying daily schedule, pickups, recurring trainings, exceptions, and visit conflict warnings', () => {
  const schedule = normalizeWeeklySchedule([
    { weekday: 1, enabled: true, entryTime: '08:00', exitTime: '15:30' },
    { weekday: 2, enabled: true, entryTime: '08:00', exitTime: '15:30' },
    { weekday: 3, enabled: true, entryTime: '08:00', exitTime: '14:00' },
    { weekday: 4, enabled: true, entryTime: '08:00', exitTime: '15:30' },
    { weekday: 5, enabled: true, entryTime: '08:00', exitTime: '13:30' },
  ]);

  const school = { id: 'sch-1', name: 'Colegio Los Aromos', address: 'Av. Principal 100', weekly_schedule: schedule };
  const pickups = [
    {
      id: 'pk-1',
      pickup_date: '2026-12-16', // Wed
      is_recurring: false,
      pickup_time: '14:00',
      pickup_by: 'Papá',
      pickup_place: 'Colegio Los Aromos',
      destination: 'Casa del papá',
      linked_visit_id: null,
      coordination_status: 'pending_coordination',
    },
  ];
  const sportsActivities = [
    {
      id: 'sp-train',
      activity_type: 'training',
      title: 'Entrenamiento Viernes',
      activity_date: '2026-12-18', // Fri
      start_time: '17:30',
      end_time: '19:00',
      location: 'Cancha Sur',
      is_recurring: true,
      recurrence_weekday: 5,
      recurrence_status: 'active',
    },
    {
      id: 'sp-match',
      activity_type: 'match',
      title: 'Partido Sábado',
      activity_date: '2026-12-19', // Sat
      start_time: '10:30',
      end_time: '12:00',
      location: 'Estadio Norte',
      is_recurring: false,
      recurrence_status: 'active',
    },
  ];

  // Exception cancelling Dec 25 training only, leaving Dec 18 & Jan 1 intact
  const activityExceptions = [
    {
      target_kind: 'sports_activity',
      target_id: 'sp-train',
      exception_date: '2026-12-25',
      action: 'cancelled',
      notes: 'Feriado',
    },
  ];

  // Confirmed visit on Dec 19 overlapping the match (09:00-14:00)
  const visits = [
    {
      id: 'vis-conf',
      visit_date: '2026-12-19',
      status: 'confirmed',
      confirmation_origin: 'external',
      start_time: '09:00',
      end_time: '14:00',
      pickup_place: 'Casa de la mamá',
      dropoff_place: 'Casa de la mamá',
      pickup_by: 'Papá',
      dropoff_by: 'Papá',
    },
  ];

  assert.equal(timesOverlap('10:30', '12:00', '09:00', '14:00'), true);

  const expanded = expandActivitiesForDates({
    dates: ['2026-12-16', '2026-12-18', '2026-12-19', '2026-12-25', '2027-01-01'],
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits,
  });

  // Dec 16 (Wed): school 08:00-14:00 + pickup 14:00 pending coordination
  const dec16 = expanded.filter((e) => e.activity_date === '2026-12-16');
  assert.equal(dec16.length, 2);
  assert.equal(dec16[0].end_time, '14:00');
  assert.match(dec16[1].pickup_info, /Pendiente de coordinación/);

  // Dec 25 training cancelled by exception, Jan 1 training still active
  assert.equal(expanded.some((e) => e.activity_date === '2026-12-25' && e.activity_type === 'training'), false);
  assert.equal(expanded.some((e) => e.activity_date === '2027-01-01' && e.activity_type === 'training'), true);

  // Dec 19 match flags conflict with confirmed visit without modifying the visit!
  const dec19Match = expanded.find((e) => e.activity_date === '2026-12-19' && e.activity_type === 'match');
  assert.match(dec19Match.conflictWarning, /Coincide con visita confirmada/);
  assert.equal(dec19Match.location, 'Estadio Norte');

  // Calendar integrates all with zero duplicates & confirmed visit stays intact
  const cal = getCalendarEventsForDates(['2026-12-19'], {
    school,
    pickups,
    sportsActivities,
    activityExceptions,
    visits,
  });
  const dec19Cal = cal.byDate.get('2026-12-19');
  assert.equal(dec19Cal.length, 2); // Confirmed visit + Match (Sat school disabled)
  assert.equal(dec19Cal.some((e) => e.source === 'visits' && e.meta.isConfirmed), true);
});

test('Supabase sync, recurring modification preserving past history, suspension, and RLS isolation', async () => {
  const mock = await createMockSupabaseServer();
  const famA = mock.seedUser({ email: 'a@samitime.test', password: 'Password123!', fullName: 'Familia A' });
  const famB = mock.seedUser({ email: 'b@samitime.test', password: 'Password123!', fullName: 'Familia B' });

  try {
    const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
    const sessionA = await signInWithPassword({ email: 'a@samitime.test', password: 'Password123!', config: cfg });
    const sessionB = await signInWithPassword({ email: 'b@samitime.test', password: 'Password123!', config: cfg });

    await saveSchoolConfig(
      sessionA,
      {
        householdId: famA.householdId,
        name: 'Colegio A',
        address: 'Dirección A',
        weeklySchedule: normalizeWeeklySchedule([
          { weekday: 1, enabled: true, entryTime: '08:00', exitTime: '15:30' },
          { weekday: 5, enabled: true, entryTime: '08:00', exitTime: '13:30' },
        ]),
      },
      { config: cfg }
    );

    const pk = await saveSchoolPickup(
      sessionA,
      {
        householdId: famA.householdId,
        pickupDate: '2026-12-18',
        pickupTime: '13:30',
        pickupBy: 'Papá',
        pickupPlace: 'Colegio A',
        destination: 'Casa del papá',
      },
      { config: cfg }
    );
    assert.equal(pk.coordination_status, 'pending_coordination');
    // Zero visits auto-created!
    assert.equal(mock.db.visits.length, 0);

    // Create recurring training starting Dec 4 (past), then update from Dec 18 -> preserves Dec 4 & Dec 11!
    const oldTrain = await saveSportsActivity(
      sessionA,
      {
        householdId: famA.householdId,
        activityType: 'training',
        title: 'Entrenamiento Base',
        activityDate: '2026-12-04',
        startTime: '17:00',
        endTime: '18:30',
        location: 'Cancha Vieja',
        isRecurring: true,
        recurrenceWeekday: 5,
      },
      { config: cfg }
    );

    const newTrain = await saveSportsActivity(
      sessionA,
      {
        existing: oldTrain,
        householdId: famA.householdId,
        activityType: 'training',
        title: 'Entrenamiento Nuevo',
        activityDate: '2026-12-18',
        effectiveFrom: '2026-12-18',
        startTime: '18:00',
        endTime: '19:30',
        location: 'Cancha Nueva',
        isRecurring: true,
        recurrenceWeekday: 5,
      },
      { config: cfg }
    );
    assert.equal(newTrain.parent_rule_id, oldTrain.id);

    await upsertActivityException(
      sessionA,
      {
        householdId: famA.householdId,
        targetKind: 'sports_activity',
        targetId: newTrain.id,
        exceptionDate: '2026-12-25',
        action: 'modified',
        overrideStartTime: '10:00',
        overrideEndTime: '11:30',
        overrideLocation: 'Cancha Especial',
      },
      { config: cfg }
    );

    // Suspend newTrain from 2027-01-01 -> Dec 18 & Dec 25 preserved, Jan 1 stopped!
    await suspendSportsActivity(sessionA, { activity: newTrain, cutoffDate: '2027-01-01' }, { config: cfg });

    const wsA = await getActivitiesWorkspaceData(sessionA, { householdId: famA.householdId, config: cfg });
    assert.equal(wsA.school.name, 'Colegio A');
    assert.equal(wsA.sportsActivities.length, 2);

    const expanded = expandActivitiesForDates({
      dates: ['2026-12-11', '2026-12-18', '2026-12-25', '2027-01-01'],
      ...wsA,
    });
    assert.equal(expanded.find((e) => e.activity_date === '2026-12-11' && e.activity_type === 'training').title, 'Entrenamiento Base');
    assert.equal(expanded.find((e) => e.activity_date === '2026-12-18' && e.activity_type === 'training').title, 'Entrenamiento Nuevo');
    assert.equal(expanded.find((e) => e.activity_date === '2026-12-25' && e.activity_type === 'training').location, 'Cancha Especial');
    assert.equal(expanded.some((e) => e.activity_date === '2027-01-01' && e.activity_type === 'training'), false);

    // RLS: Familia B cannot read Familia A's school, pickups, or sports
    const wsB = await getActivitiesWorkspaceData(sessionB, { householdId: famA.householdId, config: cfg });
    assert.equal(wsB.school, null);
    assert.equal(wsB.pickups.length, 0);
    assert.equal(wsB.sportsActivities.length, 0);
    assert.ok(famB.userId);
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});
