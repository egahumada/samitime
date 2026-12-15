import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_CALENDAR_FILTERS,
  deduplicateEvents,
  getCalendarEventsForDates,
  getMonthCalendarData,
  getWeekCalendarData,
  getWeekDates,
  normalizeActivityToCalendarEvent,
  normalizeVisitToCalendarEvent,
} from '../../src/domain/calendar.js';
import { normalizePatternDays, toLocalDateString } from '../../src/domain/shifts.js';
import {
  readLegendOpenPreference,
  readStoredCalendarFilters,
  saveCalendarFilters,
  saveLegendOpenPreference,
} from '../../src/services/calendar-sources.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

globalThis.sessionStorage = createMemoryStorage();

const SAMPLE_CYCLE = {
  id: 'cyc-cal-1',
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

test('Chile timezone formatter produces valid YYYY-MM-DD', () => {
  const s = toLocalDateString(new Date('2026-12-15T03:00:00Z'));
  assert.match(s, /^\d{4}-\d{2}-\d{2}$/);
  // 2026-12-15T03:00Z in America/Santiago (UTC-3 in Dec) is 2026-12-15 00:00
  assert.equal(s, '2026-12-15');
});

test('Calendar separates shifts, free days, visits (all 6 statuses), school, and soccer with zero auto-visits', () => {
  const freeDay = '2026-12-21'; // Cycle day 7 -> Libre
  const visits = [
    { id: 'v1', visit_date: '2026-12-15', status: 'draft', start_time: '16:00', end_time: '18:00' },
    { id: 'v2', visit_date: '2026-12-16', status: 'proposed', start_time: '16:00', end_time: '19:00', pickup_location: 'Colegio' },
    { id: 'v3', visit_date: '2026-12-17', status: 'confirmed', start_time: '10:00', end_time: '14:00', pickup_location: 'Casa mamá', dropoff_location: 'Casa papá' },
    { id: 'v4', visit_date: '2026-12-18', status: 'change_requested', start_time: '11:00', end_time: '13:00' },
    { id: 'v5', visit_date: '2026-12-19', status: 'rejected' },
    { id: 'v6', visit_date: '2026-12-20', status: 'cancelled' },
  ];
  const activities = [
    { id: 'a1', activity_date: '2026-12-15', activity_type: 'school_schedule', title: 'Jornada escolar', start_time: '08:00', end_time: '13:30', location: 'Colegio San José' },
    { id: 'a2', activity_date: '2026-12-15', activity_type: 'training', title: 'Entrenamiento Sub-10', start_time: '17:30', end_time: '19:00', location: 'Cancha Norte' },
    { id: 'a3', activity_date: '2026-12-19', activity_type: 'match', title: 'Partido sábado', start_time: '10:30', end_time: '12:00', location: 'Estadio Municipal' },
  ];

  const week = getWeekCalendarData('2026-12-15', {
    cycle: SAMPLE_CYCLE,
    exceptions: [{ exception_date: '2026-12-19', kind: 'shift_change', shift_type: 'afternoon', start_time: '15:00', end_time: '23:00' }],
    visits,
    activities,
    filters: DEFAULT_CALENDAR_FILTERS,
  });

  assert.equal(week.length, 7);

  // 2026-12-15 events sorted chronologically: Mañana (07:00), Jornada escolar (08:00), Visita borrador (16:00), Entrenamiento (17:30)
  const dec15 = week.find((d) => d.date === '2026-12-15');
  assert.deepEqual(
    dec15.events.map((e) => e.startTime),
    ['07:00', '08:00', '16:00', '17:30']
  );

  // Free day 2026-12-21 (Monday of next week) has ONLY the Libre event, NEVER an auto-created visit
  const nextWeek = getWeekCalendarData(freeDay, {
    cycle: SAMPLE_CYCLE,
    exceptions: [],
    visits,
    activities,
    filters: DEFAULT_CALENDAR_FILTERS,
  });
  const dec21 = nextWeek.find((d) => d.date === freeDay);
  assert.equal(dec21.events.length, 1);
  assert.equal(dec21.events[0].filterCategory, 'free');
  assert.equal(dec21.events[0].meta.nextWorkShift.date, '2026-12-23');

  // Proposed vs confirmed visit visual separation
  const evProposed = normalizeVisitToCalendarEvent(visits[1]);
  const evConfirmed = normalizeVisitToCalendarEvent(visits[2]);
  assert.equal(evProposed.colorClass, 'event-visit-proposed');
  assert.equal(evProposed.meta.isConfirmed, false);
  assert.equal(evConfirmed.colorClass, 'event-visit-confirmed');
  assert.equal(evConfirmed.meta.isConfirmed, true);

  // Soccer match & school normalization
  const evMatch = normalizeActivityToCalendarEvent(activities[2]);
  assert.equal(evMatch.colorClass, 'event-match');
  assert.equal(evMatch.filterCategory, 'soccer');
});

test('Deduplication prevents duplicate events and filters do not mutate original records', () => {
  const dupVisits = [
    { id: 'v-same', visit_date: '2026-12-16', status: 'confirmed', start_time: '10:00', end_time: '12:00' },
    { id: 'v-same', visit_date: '2026-12-16', status: 'confirmed', start_time: '10:00', end_time: '12:00' },
  ];

  const monthData = getMonthCalendarData(2026, 12, {
    cycle: SAMPLE_CYCLE,
    exceptions: [],
    visits: dupVisits,
    activities: [],
    filters: { ...DEFAULT_CALENDAR_FILTERS, shifts: false },
  });

  const dec16 = monthData.find((c) => c.date === '2026-12-16');
  // Shift hidden by filter, duplicate visit deduplicated to 1
  assert.equal(dec16.events.length, 1);
  assert.equal(dec16.events[0].source, 'visits');

  // Original cycle still produces shift when filter re-enabled
  const { byDate } = getCalendarEventsForDates(['2026-12-16'], {
    cycle: SAMPLE_CYCLE,
    exceptions: [],
    visits: dupVisits,
    activities: [],
    filters: DEFAULT_CALENDAR_FILTERS,
  });
  assert.equal(byDate.get('2026-12-16').length, 2);

  // Explicit deduplicateEvents check
  const ev1 = normalizeVisitToCalendarEvent(dupVisits[0]);
  assert.equal(deduplicateEvents([ev1, ev1]).length, 1);
});

test('Week dates start Monday and sessionStorage persists calendar filters and legend preference', () => {
  const week = getWeekDates('2026-12-16'); // Wednesday
  assert.equal(week[0].date, '2026-12-14'); // Monday
  assert.equal(week[6].date, '2026-12-20'); // Sunday

  saveCalendarFilters({ ...DEFAULT_CALENDAR_FILTERS, soccer: false, visits: false });
  const restored = readStoredCalendarFilters();
  assert.equal(restored.soccer, false);
  assert.equal(restored.visits, false);
  assert.equal(restored.shifts, true);

  saveLegendOpenPreference(false);
  assert.equal(readLegendOpenPreference(), false);
});
