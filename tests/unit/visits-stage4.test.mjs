import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildVisitShareText,
  calculateVisitDuration,
  canUserDigitallyAccept,
  getConfirmationOriginBadge,
  partitionVisitsForDashboard,
  validateVisitInput,
} from '../../src/domain/visits.js';
import { getCalendarEventsForDates } from '../../src/domain/calendar.js';
import { saveSupabaseConfig, clearSupabaseConfig } from '../../src/config.js';
import { signInWithPassword } from '../../src/services/supabase-auth.js';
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
} from '../../src/services/visits-db.js';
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

test('Visit validation, overnight duration calculation, and WhatsApp share summary', () => {
  const overnight = calculateVisitDuration('20:00', '08:00');
  assert.equal(overnight.crossesMidnight, true);
  assert.equal(overnight.minutes, 720);
  assert.match(overnight.formatted, /12 h.*día siguiente/i);

  assert.throws(() => calculateVisitDuration('10:00', '10:00'), /igual/i);
  assert.throws(
    () =>
      validateVisitInput({
        visitDate: '2026-02-31',
        startTime: '10:00',
        endTime: '18:00',
        pickupPlace: 'Colegio',
        dropoffPlace: 'Casa de la mamá',
        pickupBy: 'Papá',
        dropoffBy: 'Papá',
      }),
    /fecha válida/i
  );

  const shareText = buildVisitShareText({
    visit_date: '2026-12-26',
    start_time: '20:00',
    end_time: '08:00',
    pickup_place: 'Colegio',
    dropoff_place: 'Casa de la mamá',
    pickup_by: 'Papá',
    dropoff_by: 'Mamá',
    notes: 'Llevar polera de fútbol',
    status: 'proposed',
  });
  assert.match(shareText, /20:00–08:00 \(\+1 día\)/);
  assert.match(shareText, /Colegio/);
  assert.match(shareText, /Llevar polera de fútbol/);

  // Multi-day visit (e.g., Friday 18:00 -> Sunday 18:00, 2 days / 3 calendar days)
  const multiDur = calculateVisitDuration('18:00', '18:00', '2026-12-18', '2026-12-20');
  assert.equal(multiDur.isMultiDay, true);
  assert.equal(multiDur.spanDays, 3);
  assert.equal(multiDur.minutes, 2880);
  assert.match(multiDur.formatted, /2 días/);

  assert.throws(
    () =>
      validateVisitInput({
        visitDate: '2026-12-20',
        endDate: '2026-12-18',
        startTime: '10:00',
        endTime: '18:00',
        pickupPlace: 'Casa de la mamá',
        dropoffPlace: 'Casa de la mamá',
        pickupBy: 'Papá',
        dropoffBy: 'Papá',
      }),
    /anterior/i
  );

  const multiCal = getCalendarEventsForDates(['2026-12-18', '2026-12-19', '2026-12-20'], {
    visits: [
      {
        id: 'multi-1',
        visit_date: '2026-12-18',
        end_date: '2026-12-20',
        start_time: '18:00',
        end_time: '18:00',
        status: 'confirmed',
        confirmation_origin: 'digital',
        pickup_place: 'Colegio',
        dropoff_place: 'Casa de la mamá',
      },
    ],
  });
  assert.equal(multiCal.byDate.get('2026-12-18').length, 1);
  assert.equal(multiCal.byDate.get('2026-12-19').length, 1);
  assert.equal(multiCal.byDate.get('2026-12-20').length, 1);
  assert.match(multiCal.byDate.get('2026-12-18')[0].timeText, /Retiro 18:00/);
  assert.match(multiCal.byDate.get('2026-12-19')[0].timeText, /En curso/);
  assert.match(multiCal.byDate.get('2026-12-20')[0].timeText, /Entrega 18:00/);
});

test('Individual mode & Shared mode visit flows, versions, history, external vs digital, and RLS', async () => {
  const mock = await createMockSupabaseServer();
  const papa = mock.seedUser({
    email: 'papa@samitime.test',
    password: 'Password123!',
    fullName: 'Papá Enzo',
  });
  const mama = mock.seedUser({
    email: 'mama@samitime.test',
    password: 'Password123!',
    fullName: 'Mamá',
  });
  const extrano = mock.seedUser({
    email: 'extrano@samitime.test',
    password: 'Password123!',
    fullName: 'Ajeno',
  });

  try {
    const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
    const sessionPapa = await signInWithPassword({
      email: 'papa@samitime.test',
      password: 'Password123!',
      config: cfg,
    });
    const sessionExtrano = await signInWithPassword({
      email: 'extrano@samitime.test',
      password: 'Password123!',
      config: cfg,
    });

    // 1. INDIVIDUAL MODE (no mother account in household yet): draft -> send -> external agreement
    const draft = await createVisitProposal(
      sessionPapa,
      {
        householdId: papa.householdId,
        asDraft: true,
        input: {
          visitDate: '2026-12-22',
          startTime: '15:00',
          endTime: '20:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
          notes: 'Tarde juntos',
        },
      },
      { config: cfg }
    );
    assert.equal(draft.status, 'draft');

    const sent = await sendDraftProposal(sessionPapa, draft, { config: cfg });
    assert.equal(sent.status, 'proposed');

    // Papa CANNOT digitally accept his own proposal in individual mode
    assert.equal(canUserDigitallyAccept(sent, [], papa.userId), false);
    await assert.rejects(
      () => acceptProposalDigital(sessionPapa, sent, [], { config: cfg }),
      /acuerdo externo/i
    );

    // Papa registers external agreement via WhatsApp
    const extConfirmed = await registerExternalAgreement(
      sessionPapa,
      {
        householdId: papa.householdId,
        visit: sent,
        channel: 'whatsapp',
        communicatedBy: 'Mamá de Samuel',
        notes: 'Confirmó por WhatsApp a las 12:15',
      },
      { config: cfg }
    );
    assert.equal(extConfirmed.status, 'confirmed');
    assert.equal(extConfirmed.confirmation_origin, 'external');
    assert.equal(extConfirmed.confirmed_by, null);

    const extBadge = getConfirmationOriginBadge(extConfirmed, { [papa.userId]: 'Papá Enzo' });
    assert.equal(extBadge.origin, 'external');
    assert.match(extBadge.label, /Acuerdo externo/i);
    assert.match(extBadge.detail, /Mamá de Samuel/);

    // Requesting a change on confirmed visit creates v2 and resets status to change_requested
    const v2 = await requestVisitChange(
      sessionPapa,
      {
        visit: extConfirmed,
        changeComment: 'Cambio de horario por entrenamiento',
        updatedInput: {
          visitDate: '2026-12-22',
          startTime: '16:30',
          endTime: '21:00',
          pickupPlace: 'Cancha',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );
    assert.equal(v2.status, 'change_requested');
    assert.equal(v2.current_version_number, 2);

    // 2. SHARED MODE: Mamá joins household -> creates proposal from Papá -> Mamá accepts digitally
    mock.addHouseholdMember(papa.householdId, mama.userId, 'member');
    const sessionMama = await signInWithPassword({
      email: 'mama@samitime.test',
      password: 'Password123!',
      config: cfg,
    });

    const sharedProp = await createVisitProposal(
      sessionPapa,
      {
        householdId: papa.householdId,
        asDraft: false,
        input: {
          visitDate: '2026-12-26',
          startTime: '20:00',
          endTime: '08:00',
          pickupPlace: 'Casa de la mamá',
          dropoffPlace: 'Casa del papá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );
    const digitalConfirmed = await acceptProposalDigital(sessionMama, sharedProp, [], { config: cfg });
    assert.equal(digitalConfirmed.status, 'confirmed');
    assert.equal(digitalConfirmed.confirmation_origin, 'digital');
    assert.equal(digitalConfirmed.confirmed_by, mama.userId);

    const digBadge = getConfirmationOriginBadge(digitalConfirmed, { [mama.userId]: 'Mamá' });
    assert.equal(digBadge.origin, 'digital');
    assert.match(digBadge.label, /Confirmación digital/i);

    // Rejection & cancellation keep history intact and are excluded from active calendar
    const toReject = await createVisitProposal(
      sessionPapa,
      {
        householdId: papa.householdId,
        input: {
          visitDate: '2026-12-28',
          startTime: '10:00',
          endTime: '14:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );
    const rejected = await rejectProposal(sessionMama, { visit: toReject, comment: 'Tiene control médico' }, { config: cfg });
    assert.equal(rejected.status, 'rejected');

    const cancelled = await cancelVisit(
      sessionPapa,
      { visit: digitalConfirmed, reason: 'Reprogramada por viaje' },
      { config: cfg }
    );
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.cancelled_by, papa.userId);

    const ws = await getVisitsWorkspaceData(sessionPapa, { householdId: papa.householdId, config: cfg });
    assert.equal(ws.versionsByVisit[v2.id].length, 2);
    assert.ok(ws.eventsByVisit[v2.id].length >= 4);
    assert.equal(ws.visits.length, 3);

    // Calendar shows v2 (change_requested -> pending orange), hides rejected/cancelled, zero duplicates
    const cal = getCalendarEventsForDates(['2026-12-22', '2026-12-26', '2026-12-28'], {
      visits: ws.visits,
    });
    assert.equal(cal.byDate.get('2026-12-22').length, 1);
    assert.equal(cal.byDate.get('2026-12-22')[0].colorClass, 'event-visit-proposed');
    assert.equal(cal.byDate.get('2026-12-26').length, 0);
    assert.equal(cal.byDate.get('2026-12-28').length, 0);

    // Dashboard partitioning works cleanly
    const dash = partitionVisitsForDashboard(ws.visits, '2026-12-20');
    assert.equal(dash.pendingProposals.length, 1);
    assert.equal(dash.history.length, 3);

    // RLS: Outsider cannot read visits
    const outsiderData = await getVisitsWorkspaceData(sessionExtrano, {
      householdId: papa.householdId,
      config: cfg,
    });
    assert.equal(outsiderData.visits.length, 0);

    // Delete visit: blocked for member, allowed for owner
    await assert.rejects(
      () => deleteVisitProposal(sessionMama, { visit: v2 }, { config: cfg }),
      /propietario/i
    );
    await deleteVisitProposal(sessionPapa, { visit: v2 }, { config: cfg });
    const afterDelete = await getVisitsWorkspaceData(sessionPapa, {
      householdId: papa.householdId,
      config: cfg,
    });
    assert.equal(afterDelete.visits.some((v) => v.id === v2.id), false);
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});
