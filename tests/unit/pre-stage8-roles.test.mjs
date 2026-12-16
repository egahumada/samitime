import test from 'node:test';
import assert from 'node:assert/strict';

import { saveSupabaseConfig, clearSupabaseConfig } from '../../src/config.js';
import { addDays, normalizePatternDays, toLocalDateString } from '../../src/domain/shifts.js';
import { detectExternalAgreementConflicts, getConfirmationOriginBadge } from '../../src/domain/visits.js';
import {
  createHouseholdInvitation,
  getHouseholdAvailabilitySummary,
  respondHouseholdInvitation,
  revokeHouseholdMember,
  updateShiftSharingMode,
} from '../../src/services/household-db.js';
import { saveSchoolConfig, saveSportsActivity } from '../../src/services/activities-db.js';
import { saveShiftCycle } from '../../src/services/shifts-db.js';
import { signInWithPassword } from '../../src/services/supabase-auth.js';
import {
  acceptProposalDigital,
  cancelVisit,
  createVisitProposal,
  getVisitsWorkspaceData,
  registerExternalAgreement,
  rejectProposal,
  requestVisitChange,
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

test('Pre-Stage 8 Roles & Permissions: Owner (egahumada@gmail.com) vs Invited Member strict RLS and external agreements', async () => {
  const mock = await createMockSupabaseServer();
  const owner = mock.seedUser({
    email: 'egahumada@gmail.com',
    password: 'ClaveOwner123',
    fullName: 'Enzo Ahumada',
  });
  const member = mock.seedUser({
    email: 'familiar.invitado@samitime.test',
    password: 'ClaveMember123',
    fullName: 'Familiar Invitado',
  });

  const cfg = saveSupabaseConfig({ supabaseUrl: mock.url, supabaseAnonKey: mock.anonKey });
  const todayStr = toLocalDateString();

  try {
    const ownerSession = await signInWithPassword({
      email: 'egahumada@gmail.com',
      password: 'ClaveOwner123',
      config: cfg,
    });
    const memberSession = await signInWithPassword({
      email: 'familiar.invitado@samitime.test',
      password: 'ClaveMember123',
      config: cfg,
    });

    // 1. Owner invites member -> member always receives limited 'member' role (even if p_role attempted as 'admin')
    const inv = await createHouseholdInvitation(
      ownerSession,
      { householdId: owner.householdId, invitedEmail: 'familiar.invitado@samitime.test', role: 'admin' },
      { config: cfg }
    );
    const dbInv = mock.db.invitations.find((i) => i.id === inv.invitation_id);
    assert.equal(dbInv.role, 'member');

    await respondHouseholdInvitation(
      memberSession,
      { rawToken: inv.raw_token, decision: 'accept' },
      { config: cfg }
    );
    const memberRow = mock.db.household_members.find(
      (m) => m.household_id === owner.householdId && m.user_id === member.userId
    );
    assert.equal(memberRow.role, 'member');

    // 2. Owner manages 6x2 cycle & shares availability; Member CANNOT create or modify shifts (even via direct API)
    const cycle = await saveShiftCycle(
      ownerSession,
      {
        householdId: owner.householdId,
        startDate: todayStr,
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
    await updateShiftSharingMode(
      ownerSession,
      { cycleId: cycle.id, shiftSharingMode: 'availability_only' },
      { config: cfg }
    );

    const memberAvail = await getHouseholdAvailabilitySummary(
      memberSession,
      { householdId: owner.householdId, startDate: todayStr, endDate: addDays(todayStr, 7) },
      { config: cfg }
    );
    assert.equal(memberAvail.length, 8);
    assert.equal(memberAvail[0].availability_status, 'unavailable');
    assert.equal(memberAvail[6].availability_status, 'available');

    await assert.rejects(
      () =>
        saveShiftCycle(
          memberSession,
          {
            householdId: owner.householdId,
            startDate: todayStr,
            patternDays: cycle.pattern_days,
          },
          { config: cfg }
        ),
      /row-level security/i
    );

    // 3. Both Owner and active Member manage shared school & sports activities (isolated per household)
    await saveSchoolConfig(
      ownerSession,
      {
        householdId: owner.householdId,
        name: 'Colegio Sami',
        weeklySchedule: [{ weekday: 1, label: 'Lunes', enabled: true, entryTime: '08:00', exitTime: '15:30' }],
      },
      { config: cfg }
    );
    await saveSportsActivity(
      ownerSession,
      {
        householdId: owner.householdId,
        activityType: 'match',
        title: 'Partido Sábado',
        activityDate: addDays(todayStr, 2),
        startTime: '11:00',
        endTime: '12:30',
        location: 'Cancha 1',
      },
      { config: cfg }
    );
    const memberMeeting = await saveSportsActivity(
      memberSession,
      {
        householdId: owner.householdId,
        activityType: 'parent_meeting',
        title: 'Reunión de apoderados 4° Básico',
        activityDate: addDays(todayStr, 3),
        startTime: '18:30',
        endTime: '19:30',
        location: 'Sala 4',
      },
      { config: cfg }
    );
    assert.equal(memberMeeting.activity_type, 'parent_meeting');
    assert.equal(memberMeeting.created_by, member.userId);

    // 4. Owner creates proposals & modifies pending proposals; Member can accept/reject ONLY (cannot create/modify/cancel)
    const prop1 = await createVisitProposal(
      ownerSession,
      {
        householdId: owner.householdId,
        input: {
          visitDate: addDays(todayStr, 1),
          startTime: '10:00',
          endTime: '18:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );

    const prop2 = await createVisitProposal(
      ownerSession,
      {
        householdId: owner.householdId,
        input: {
          visitDate: addDays(todayStr, 3),
          startTime: '09:00',
          endTime: '17:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );

    await assert.rejects(
      () =>
        createVisitProposal(
          memberSession,
          {
            householdId: owner.householdId,
            input: {
              visitDate: addDays(todayStr, 4),
              startTime: '10:00',
              endTime: '18:00',
              pickupPlace: 'Colegio',
              dropoffPlace: 'Casa',
              pickupBy: 'Papá',
              dropoffBy: 'Papá',
            },
          },
          { config: cfg }
        ),
      /propietario/i
    );

    await assert.rejects(
      () =>
        requestVisitChange(
          memberSession,
          {
            visit: prop1,
            updatedInput: {
              visitDate: addDays(todayStr, 1),
              startTime: '12:00',
              endTime: '18:00',
              pickupPlace: 'Colegio',
              dropoffPlace: 'Casa',
              pickupBy: 'Papá',
              dropoffBy: 'Papá',
            },
            changeComment: 'Intento de modificar',
          },
          { config: cfg }
        ),
      /miembros no pueden/i
    );

    await assert.rejects(
      () => cancelVisit(memberSession, { visit: prop1, reason: 'Intento cancelar' }, { config: cfg }),
      /miembro solo puedes|no permitida/i
    );

    const acceptedProp1 = await acceptProposalDigital(memberSession, prop1, [], { config: cfg });
    assert.equal(acceptedProp1.status, 'confirmed');
    const rejectedProp2 = await rejectProposal(
      memberSession,
      { visit: prop2, comment: 'No disponible ese día' },
      { config: cfg }
    );
    assert.equal(rejectedProp2.status, 'rejected');

    // 5. External agreements: BOTH roles can register them, synced across accounts, attributed, and conflict-checked
    const conflicts = detectExternalAgreementConflicts({
      visitDate: addDays(todayStr, 1),
      startTime: '14:00',
      endTime: '19:00',
      existingVisits: [acceptedProp1],
    });
    assert.ok(conflicts.length >= 1, 'Must warn when external agreement overlaps confirmed visit');

    const extByMember = await registerExternalAgreement(
      memberSession,
      {
        householdId: owner.householdId,
        channel: 'whatsapp',
        communicatedBy: 'Acordado con Enzo por WhatsApp',
        notes: 'Retiro en plaza',
        input: {
          visitDate: addDays(todayStr, 5),
          startTime: '15:00',
          endTime: '20:00',
          pickupPlace: 'Colegio',
          dropoffPlace: 'Casa',
          pickupBy: 'Papá',
          dropoffBy: 'Otra persona',
        },
      },
      { config: cfg }
    );
    assert.equal(extByMember.status, 'proposed');
    assert.equal(extByMember.confirmation_origin, 'external');
    assert.equal(extByMember.external_recorded_by, member.userId);

    // Owner confirms Member's pending external agreement
    const wsPreConfirm = await getVisitsWorkspaceData(ownerSession, { householdId: owner.householdId, config: cfg });
    const confirmedByOwner = await acceptProposalDigital(
      ownerSession,
      extByMember,
      wsPreConfirm.versionsByVisit[extByMember.id] || [],
      { config: cfg }
    );
    assert.equal(confirmedByOwner.status, 'confirmed');

    const extByOwner = await registerExternalAgreement(
      ownerSession,
      {
        householdId: owner.householdId,
        channel: 'call',
        communicatedBy: 'Conversado por teléfono',
        input: {
          visitDate: addDays(todayStr, 6),
          startTime: '10:00',
          endTime: '16:00',
          pickupPlace: 'Casa',
          dropoffPlace: 'Casa',
          pickupBy: 'Papá',
          dropoffBy: 'Papá',
        },
      },
      { config: cfg }
    );

    // Synced on both accounts with exact actor attribution
    const wsOwner = await getVisitsWorkspaceData(ownerSession, { householdId: owner.householdId, config: cfg });
    const wsMember = await getVisitsWorkspaceData(memberSession, { householdId: owner.householdId, config: cfg });
    assert.equal(wsOwner.visits.length, 4);
    assert.equal(wsMember.visits.length, 4);

    const badgeMemberExt = getConfirmationOriginBadge(extByMember, wsOwner.actorNames);
    assert.match(badgeMemberExt.detail, /Registrado por Familiar/);
    const badgeOwnerExt = getConfirmationOriginBadge(extByOwner, wsMember.actorNames);
    assert.match(badgeOwnerExt.detail, /Registrado por Enzo/);

    // 6. Member CANNOT administer household (cannot invite or revoke)
    await assert.rejects(
      () =>
        createHouseholdInvitation(
          memberSession,
          { householdId: owner.householdId, invitedEmail: 'tercero@samitime.test' },
          { config: cfg }
        ),
      /administrador|propietario/i
    );
    await assert.rejects(
      () =>
        revokeHouseholdMember(
          memberSession,
          { householdId: owner.householdId, memberUserId: owner.userId },
          { config: cfg }
        ),
      /autorizado/i
    );
  } finally {
    clearSupabaseConfig();
    await mock.close();
  }
});
