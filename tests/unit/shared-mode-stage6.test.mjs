import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildInvitationLink,
  buildInvitationShareText,
  normalizeAvailabilitySummaryToCalendarEvents,
  resolveActiveHouseholdState,
} from '../../src/domain/household.js';
import { getCalendarEventsForDates } from '../../src/domain/calendar.js';
import { normalizePatternDays } from '../../src/domain/shifts.js';
import { saveSupabaseConfig, clearSupabaseConfig } from '../../src/config.js';
import { signInWithPassword } from '../../src/services/supabase-auth.js';
import { ensureIndividualWorkspace } from '../../src/services/supabase-db.js';
import { getActiveShiftCycle, saveShiftCycle } from '../../src/services/shifts-db.js';
import { createVisitProposal, acceptProposalDigital, getVisitsWorkspaceData, registerExternalAgreement } from '../../src/services/visits-db.js';
import {
  cancelHouseholdInvitation,
  createHouseholdInvitation,
  getHouseholdAccessOverview,
  getHouseholdAvailabilitySummary,
  lookupHouseholdInvitation,
  respondHouseholdInvitation,
  revokeHouseholdMember,
  switchToIndividualMode,
  updateShiftSharingMode,
} from '../../src/services/household-db.js';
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

test('Invitation link/share formatting and availability summary strips all work shift details', () => {
  const link = buildInvitationLink('abc123token', 'https://samitime.pages.dev');
  assert.equal(link, 'https://samitime.pages.dev/?invite=abc123token');

  const msg = buildInvitationShareText({
    inviterName: 'Enzo',
    householdName: 'Familia Muñoz',
    inviteLink: link,
    expiresAt: '2026-12-22T00:00:00Z',
  });
  assert.match(msg, /abc123token/);
  assert.match(msg, /Enzo/);

  const availEvents = normalizeAvailabilitySummaryToCalendarEvents([
    { availability_date: '2026-12-21', availability_status: 'available' },
    { availability_date: '2026-12-22', availability_status: 'unavailable' },
  ]);
  assert.equal(availEvents[0].title, 'Disponible · Día libre (Propietario)');
  assert.equal(availEvents[1].title, 'No disponible · Día laboral (Propietario)');
  assert.equal(availEvents[0].startTime, '');
  assert.equal(availEvents[1].startTime, '');
});

test('Full Etapa 6 lifecycle: invitations, security checks, shared visits, shift privacy, and reversible individual mode', async () => {
  const mock = await createMockSupabaseServer();
  const papa = mock.seedUser({ email: 'papa@samitime.test', password: 'Password123!', fullName: 'Papá Enzo' });
  const mama = mock.seedUser({ email: 'mama@samitime.test', password: 'Password123!', fullName: 'Mamá' });
  const otro = mock.seedUser({ email: 'otro@samitime.test', password: 'Password123!', fullName: 'Intruso' });

  try {
    const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
    const sessionPapa = await signInWithPassword({ email: 'papa@samitime.test', password: 'Password123!', config: cfg });
    const sessionMama = await signInWithPassword({ email: 'mama@samitime.test', password: 'Password123!', config: cfg });
    const sessionOtro = await signInWithPassword({ email: 'otro@samitime.test', password: 'Password123!', config: cfg });

    // Papá configures private 6x2 cycle + creates a visit
    const cycle = await saveShiftCycle(
      sessionPapa,
      {
        householdId: papa.householdId,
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

    const visit1 = await createVisitProposal(
      sessionPapa,
      {
        householdId: papa.householdId,
        input: {
          visitDate: '2026-12-21',
          startTime: '10:00',
          endTime: '18:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );

    // 1. Invitation creation -> reject flow keeps individual mode
    const inv1 = await createHouseholdInvitation(
      sessionPapa,
      { householdId: papa.householdId, invitedEmail: 'mama@samitime.test' },
      { config: cfg }
    );
    // Token is hashed in DB, never stored in plaintext!
    const dbInv1 = mock.db.invitations.find((i) => i.id === inv1.invitation_id);
    assert.notEqual(dbInv1.token_hash, inv1.raw_token);

    // Otro user with wrong email cannot accept!
    const previewOtro = await lookupHouseholdInvitation(sessionOtro, inv1.raw_token, { config: cfg });
    assert.equal(previewOtro.email_matches, false);
    await assert.rejects(
      () => respondHouseholdInvitation(sessionOtro, { rawToken: inv1.raw_token, decision: 'accept' }, { config: cfg }),
      /destinatario/i
    );

    // Mamá rejects inv1 -> Papá remains in individual mode
    await respondHouseholdInvitation(sessionMama, { rawToken: inv1.raw_token, decision: 'reject' }, { config: cfg });
    const wsPapaAfterReject = await ensureIndividualWorkspace(sessionPapa, { config: cfg });
    const hhStateAfterReject = resolveActiveHouseholdState(papa.userId, wsPapaAfterReject.profile, wsPapaAfterReject.households);
    assert.equal(hhStateAfterReject.isSharedActive, false);
    assert.equal(hhStateAfterReject.effectiveMode, 'individual');

    // 2. Cancel & expire check
    const invCancel = await createHouseholdInvitation(
      sessionPapa,
      { householdId: papa.householdId, invitedEmail: 'mama@samitime.test' },
      { config: cfg }
    );
    await cancelHouseholdInvitation(sessionPapa, invCancel.invitation_id, { config: cfg });
    await assert.rejects(
      () => respondHouseholdInvitation(sessionMama, { rawToken: invCancel.raw_token, decision: 'accept' }, { config: cfg }),
      /utilizada o cancelada/i
    );

    const invExpired = await createHouseholdInvitation(
      sessionPapa,
      { householdId: papa.householdId, invitedEmail: 'mama@samitime.test' },
      { config: cfg }
    );
    mock.db.invitations.find((i) => i.id === invExpired.invitation_id).expires_at = '2020-01-01T00:00:00Z';
    await assert.rejects(
      () => respondHouseholdInvitation(sessionMama, { rawToken: invExpired.raw_token, decision: 'accept' }, { config: cfg }),
      /expiró/i
    );

    // 3. Valid re-invite -> Mamá accepts -> single household activated, token single-use
    const inv2 = await createHouseholdInvitation(
      sessionPapa,
      { householdId: papa.householdId, invitedEmail: 'mama@samitime.test' },
      { config: cfg }
    );
    const totalHouseholdsBefore = mock.db.households.length;
    await respondHouseholdInvitation(sessionMama, { rawToken: inv2.raw_token, decision: 'accept' }, { config: cfg });
    // No second family household created!
    assert.equal(mock.db.households.length, totalHouseholdsBefore);

    // Reusing token fails
    await assert.rejects(
      () => respondHouseholdInvitation(sessionMama, { rawToken: inv2.raw_token, decision: 'accept' }, { config: cfg }),
      /utilizada o cancelada/i
    );

    // Mamá resolves active household to Papá's shared household
    const wsMama = await ensureIndividualWorkspace(sessionMama, { config: cfg });
    const hhStateMama = resolveActiveHouseholdState(mama.userId, wsMama.profile, wsMama.households);
    assert.equal(hhStateMama.isSharedActive, true);
    assert.equal(hhStateMama.activeHousehold.id, papa.householdId);
    assert.equal(hhStateMama.isOwner, false);

    // Both read visits & Mamá accepts visit1 digitally
    const mamaVisitsBefore = await getVisitsWorkspaceData(sessionMama, { householdId: papa.householdId, config: cfg });
    assert.equal(mamaVisitsBefore.visits.length, 1);
    const accepted = await acceptProposalDigital(sessionMama, visit1, [], { config: cfg });
    assert.equal(accepted.confirmation_origin, 'digital');
    assert.equal(accepted.confirmed_by, mama.userId);

    // Miembro NO puede crear propuestas internas; pero SÍ puede registrar acuerdos externos
    await assert.rejects(
      () =>
        createVisitProposal(
          sessionMama,
          {
            householdId: papa.householdId,
            input: {
              visitDate: '2026-12-23',
              startTime: '14:00',
              endTime: '19:00',
              pickupPlace: 'Casa de la mamá',
              dropoffPlace: 'Casa de la mamá',
              pickupBy: 'Papá',
              dropoffBy: 'Papá',
            },
          },
          { config: cfg }
        ),
      /propietario/i
    );

    const extFromMember = await registerExternalAgreement(
      sessionMama,
      {
        householdId: papa.householdId,
        channel: 'whatsapp',
        communicatedBy: 'Acordado por WhatsApp',
        input: {
          visitDate: '2026-12-23',
          startTime: '14:00',
          endTime: '19:00',
          pickupPlace: 'Casa de la mamá',
          dropoffPlace: 'Casa de la mamá',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );
    assert.equal(extFromMember.status, 'proposed');
    assert.equal(extFromMember.confirmation_origin, 'external');
    assert.equal(extFromMember.external_recorded_by, mama.userId);

    // 4. Privacy of work shifts: Mamá sees 0 rows in Papá's shift_cycles & 0 availability when 'none'
    assert.equal(await getActiveShiftCycle(sessionMama, { config: cfg }), null);
    const availNone = await getHouseholdAvailabilitySummary(
      sessionMama,
      { householdId: papa.householdId, startDate: '2026-12-15', endDate: '2026-12-22' },
      { config: cfg }
    );
    assert.deepEqual(availNone, []);

    // Papá opts into 'availability_only' -> Mamá sees only available/unavailable (ZERO hours/shift names)
    await updateShiftSharingMode(sessionPapa, { cycleId: cycle.id, shiftSharingMode: 'availability_only' }, { config: cfg });
    const availOnly = await getHouseholdAvailabilitySummary(
      sessionMama,
      { householdId: papa.householdId, startDate: '2026-12-15', endDate: '2026-12-22' },
      { config: cfg }
    );
    assert.equal(availOnly.length, 8);
    assert.equal(availOnly[0].availability_status, 'unavailable'); // Dec 15 = Day 1
    assert.equal(availOnly[6].availability_status, 'available'); // Dec 21 = Day 7 (Libre)
    assert.equal(availOnly[0].start_time, undefined);

    const calMama = getCalendarEventsForDates(['2026-12-21'], {
      visits: [accepted],
      availability: availOnly,
    });
    // Day 21 has confirmed visit + available summary, ZERO duplicate events
    assert.equal(calMama.byDate.get('2026-12-21').length, 2);

    // 5. Revoke member & switch back to individual mode -> history preserved, Mamá loses access
    await revokeHouseholdMember(sessionPapa, { householdId: papa.householdId, memberUserId: mama.userId }, { config: cfg });
    const mamaVisitsAfterRevoke = await getVisitsWorkspaceData(sessionMama, {
      householdId: papa.householdId,
      config: cfg,
    });
    assert.equal(mamaVisitsAfterRevoke.visits.length, 0);

    // Re-invite & accept -> switchToIndividualMode directly -> preserves all visits & history
    const inv3 = await createHouseholdInvitation(
      sessionPapa,
      { householdId: papa.householdId, invitedEmail: 'mama@samitime.test' },
      { config: cfg }
    );
    await respondHouseholdInvitation(sessionMama, { rawToken: inv3.raw_token, decision: 'accept' }, { config: cfg });
    await switchToIndividualMode(sessionPapa, papa.householdId, { config: cfg });

    const accessAfter = await getHouseholdAccessOverview(sessionPapa, papa.householdId, { config: cfg });
    assert.equal(accessAfter.members.filter((m) => m.status === 'active').length, 1);

    const papaVisitsAfter = await getVisitsWorkspaceData(sessionPapa, { householdId: papa.householdId, config: cfg });
    assert.equal(papaVisitsAfter.visits.length, 2); // Both historical confirmed visits preserved!
    assert.ok(otro.userId);
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});
