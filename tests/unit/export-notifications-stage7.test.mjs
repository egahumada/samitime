import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCalendarExportData,
  buildCalendarWhatsAppSummary,
  buildConfirmedVisitsWhatsAppSummary,
  resolveExportDateRange,
} from '../../src/domain/export.js';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_CATEGORIES,
  buildUpcomingNotifications,
  deduplicateNotifications,
  detectBrowserNotificationSupport,
} from '../../src/domain/notifications.js';
import { createDefaultPattern, addDays, toLocalDateString } from '../../src/domain/shifts.js';
import { buildPdfFromJpegPages } from '../../src/services/pdf-generator.js';
import { signInWithPassword } from '../../src/services/supabase-auth.js';
import {
  acceptProposalDigital,
  cancelVisit,
  createVisitProposal,
  getVisitsWorkspaceData,
  rejectProposal,
  requestVisitChange,
} from '../../src/services/visits-db.js';
import {
  getMyNotifications,
  getNotificationPreferences,
  markNotificationRead,
  saveNotificationPreferences,
  syncNotificationsWorkspace,
} from '../../src/services/notifications-db.js';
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

test('Export date ranges, PDF binary container, WhatsApp summaries, and strict shift privacy', () => {
  const todayStr = toLocalDateString();
  const weekRange = resolveExportDateRange({ period: 'week', anchorDate: todayStr });
  assert.equal(weekRange.dates.length, 7);

  const monthRange = resolveExportDateRange({ period: 'month', year: 2026, month: 12 });
  assert.equal(monthRange.dates.length, 31);
  assert.equal(monthRange.startDate, '2026-12-01');
  assert.equal(monthRange.endDate, '2026-12-31');

  const customRange = resolveExportDateRange({
    period: 'custom',
    customStart: todayStr,
    customEnd: addDays(todayStr, 4),
  });
  assert.equal(customRange.dates.length, 5);

  assert.throws(
    () => resolveExportDateRange({ period: 'custom', customStart: '2026-12-10', customEnd: '2026-12-05' }),
    /no puede ser anterior/
  );

  const cycle = {
    id: 'c1',
    start_date: todayStr,
    pattern_days: createDefaultPattern('morning'),
  };
  const visits = [
    {
      id: 'v-conf',
      visit_date: todayStr,
      start_time: '10:00',
      end_time: '18:00',
      status: 'confirmed',
      confirmation_origin: 'digital',
      confirmed_by: 'u-mama',
      pickup_place: 'Colegio',
      dropoff_place: 'Casa de la mamá',
      pickup_by: 'Papá',
      dropoff_by: 'Papá',
      notes: 'Llevar mochila',
    },
    {
      id: 'v-prop',
      visit_date: addDays(todayStr, 1),
      start_time: '09:30',
      end_time: '17:00',
      status: 'proposed',
      pickup_place: 'Casa de la mamá',
      dropoff_place: 'Casa de la mamá',
      pickup_by: 'Papá',
      dropoff_by: 'Mamá',
      notes: '',
    },
  ];
  const sportsActivities = [
    {
      id: 'sp-1',
      activity_type: 'match',
      title: 'Partido Sub-10',
      activity_date: addDays(todayStr, 1),
      start_time: '11:00',
      end_time: '12:30',
      location: 'Cancha Norte',
      team_category: 'Sub-10',
      is_recurring: false,
      recurrence_status: 'active',
    },
  ];

  // Exportación destinada a la madre: NUNCA incluye turnos laborales privados del padre
  const familyExport = buildCalendarExportData({
    period: 'week',
    anchorDate: todayStr,
    audience: 'family',
    isHouseholdOwner: true,
    sources: { cycle, visits, sportsActivities },
  });
  assert.equal(familyExport.includesPrivateShifts, false);
  assert.equal(familyExport.stats.privateShifts, 0);
  assert.equal(familyExport.stats.confirmedVisits, 1);
  assert.equal(familyExport.stats.proposedVisits, 1);
  assert.equal(familyExport.stats.soccerEvents, 1);

  const allSerialized = JSON.stringify(familyExport);
  assert.equal(allSerialized.includes('07:00–15:00'), false);
  assert.equal(allSerialized.includes('23:00–07:00'), false);

  // WhatsApp summaries strip private shifts and do not leak tokens
  const waCal = buildCalendarWhatsAppSummary(familyExport, {
    appUrl: 'https://samitime.pages.dev/#/calendario',
  });
  assert.match(waCal, /\[Confirmada\]/);
  assert.match(waCal, /Partido Sub-10/);
  assert.equal(waCal.includes('07:00–15:00'), false);

  const waVisits = buildConfirmedVisitsWhatsAppSummary(visits, {
    actorNames: { 'u-mama': 'Mamá' },
    appUrl: 'https://samitime.pages.dev/#/visitas',
    todayStr,
  });
  assert.match(waVisits, /Resumen de visitas confirmadas/);
  assert.match(waVisits, /Colegio \(Papá\)/);
  assert.equal(waVisits.includes('v-prop'), false);

  // Pure PDF generator creates valid %PDF-1.4 bytes
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const pdfBytes = buildPdfFromJpegPages([{ width: 1240, height: 1754, jpegBytes: fakeJpeg }], {
    title: 'Test PDF',
  });
  const pdfStr = Buffer.from(pdfBytes).toString('latin1');
  assert.ok(pdfStr.startsWith('%PDF-1.4'));
  assert.match(pdfStr, /\/Type \/Page/);
  assert.match(pdfStr, /\/Filter \/DCTDecode/);
  assert.ok(pdfStr.trimEnd().endsWith('%%EOF'));
});

test('Notifications domain: 7 categories, deduplication, upcoming reminders, and honest browser/push status', () => {
  assert.equal(NOTIFICATION_CATEGORIES.length, 7);
  const todayStr = toLocalDateString();

  const items = buildUpcomingNotifications({
    userId: 'u-papa',
    householdId: 'hh-1',
    visits: [
      {
        id: 'v-1',
        household_id: 'hh-1',
        visit_date: todayStr,
        start_time: '10:00',
        end_time: '18:00',
        status: 'confirmed',
        pickup_place: 'Colegio',
        pickup_by: 'Papá',
      },
    ],
    sportsActivities: [
      {
        id: 'sp-1',
        activity_type: 'match',
        title: 'Partido amistoso',
        activity_date: addDays(todayStr, 1),
        start_time: '11:00',
        end_time: '12:30',
        location: 'Estadio',
        is_recurring: false,
        recurrence_status: 'active',
      },
    ],
    preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    todayStr,
  });
  assert.equal(items.length, 2);

  // Deduplication prevents duplicates
  const existing = new Set(items.map((i) => i.dedupe_key));
  const secondRun = buildUpcomingNotifications({
    userId: 'u-papa',
    householdId: 'hh-1',
    visits: [
      {
        id: 'v-1',
        household_id: 'hh-1',
        visit_date: todayStr,
        start_time: '10:00',
        end_time: '18:00',
        status: 'confirmed',
        pickup_place: 'Colegio',
        pickup_by: 'Papá',
      },
    ],
    preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    todayStr,
    existingDedupeKeys: existing,
  });
  assert.equal(secondRun.length, 0);

  const deduped = deduplicateNotifications([...items, ...items]);
  assert.equal(deduped.length, 2);

  const support = detectBrowserNotificationSupport({ windowObj: null, navigatorObj: null });
  assert.equal(support.webPushConfigured, false);
  assert.equal(support.hasNotificationApi, false);
});

test('Stage 7 Supabase notification triggers, preferences gating, and strict per-user RLS', async () => {
  const mock = await createMockSupabaseServer();
  const papa = mock.seedUser({ email: 'papa@samitime.test', password: 'ClaveSegura123', fullName: 'Papá' });
  const mama = mock.seedUser({ email: 'mama@samitime.test', password: 'ClaveSegura123', fullName: 'Mamá' });
  const intruder = mock.seedUser({ email: 'intruder@samitime.test', password: 'ClaveSegura123', fullName: 'Intruso' });
  mock.addHouseholdMember(papa.householdId, mama.userId, 'member');

  const config = { supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey, configured: true };
  const todayStr = toLocalDateString();

  try {
    const papaSession = await signInWithPassword({ email: 'papa@samitime.test', password: 'ClaveSegura123', config });
    const mamaSession = await signInWithPassword({ email: 'mama@samitime.test', password: 'ClaveSegura123', config });
    const intruderSession = await signInWithPassword({ email: 'intruder@samitime.test', password: 'ClaveSegura123', config });

    // 1. Papá creates proposal -> Mamá receives new_proposal, Papá does NOT get self-notification
    const visit1 = await createVisitProposal(
      papaSession,
      {
        householdId: papa.householdId,
        input: {
          visitDate: addDays(todayStr, 1),
          startTime: '10:00',
          endTime: '18:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config }
    );

    let mamaNotifs = await getMyNotifications(mamaSession, { config });
    assert.equal(mamaNotifs.length, 1);
    assert.equal(mamaNotifs[0].category, 'new_proposal');

    let papaNotifs = await getMyNotifications(papaSession, { config });
    assert.equal(papaNotifs.length, 0);

    // 2. Mamá accepts digitally -> Papá gets visit_confirmed
    const wsMama = await getVisitsWorkspaceData(mamaSession, { householdId: papa.householdId, config });
    await acceptProposalDigital(mamaSession, visit1, wsMama.versionsByVisit[visit1.id], { config });
    papaNotifs = await getMyNotifications(papaSession, { config });
    assert.equal(papaNotifs.some((n) => n.category === 'visit_confirmed'), true);

    // 3. Papá requests change -> Mamá gets change_request
    await requestVisitChange(
      papaSession,
      {
        visit: visit1,
        updatedInput: {
          visitDate: addDays(todayStr, 2),
          startTime: '11:00',
          endTime: '19:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
        changeComment: 'Cambio por partido',
      },
      { config }
    );
    mamaNotifs = await getMyNotifications(mamaSession, { config });
    assert.equal(mamaNotifs.some((n) => n.category === 'change_request'), true);

    // 4. Mamá rejects -> Papá gets proposal_response
    await rejectProposal(mamaSession, { visit: visit1, comment: 'No puedo ese día' }, { config });
    papaNotifs = await getMyNotifications(papaSession, { config });
    assert.equal(papaNotifs.some((n) => n.category === 'proposal_response'), true);

    // 5. Mamá disables visit_cancelled preference, Papá cancels a 2nd proposal -> Mamá does NOT get visit_cancelled
    await saveNotificationPreferences(
      mamaSession,
      { ...DEFAULT_NOTIFICATION_PREFERENCES, visit_cancelled: false },
      { config }
    );
    const savedPrefs = await getNotificationPreferences(mamaSession, { config });
    assert.equal(savedPrefs.visit_cancelled, false);

    const visit2 = await createVisitProposal(
      papaSession,
      {
        householdId: papa.householdId,
        input: {
          visitDate: addDays(todayStr, 4),
          startTime: '10:00',
          endTime: '16:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config }
    );
    await cancelVisit(papaSession, { visit: visit2, reason: 'Viaje' }, { config });
    mamaNotifs = await getMyNotifications(mamaSession, { config });
    assert.equal(mamaNotifs.some((n) => n.category === 'visit_cancelled'), false);

    // 6. Mark notification as read + upcoming sync deduplication
    await markNotificationRead(mamaSession, mamaNotifs[0].id, { config });
    const synced1 = await syncNotificationsWorkspace(
      mamaSession,
      {
        householdId: papa.householdId,
        visits: [],
        todayStr,
      },
      { config }
    );
    assert.equal(synced1.items.find((n) => n.id === mamaNotifs[0].id)?.read_at != null, true);

    // 7. Strict RLS: Intruder cannot see Papá's or Mamá's notifications
    const intruderNotifs = await getMyNotifications(intruderSession, { config });
    assert.equal(intruderNotifs.length, 0);
  } finally {
    await mock.close();
  }
});
