import { getSupabaseConfig } from '../config.js';
import { canUserDigitallyAccept, validateVisitInput } from '../domain/visits.js';
import { logAuditEvent } from './supabase-db.js';

async function visitsRestRequest(
  path,
  { method = 'GET', body = null, headers = {}, session, config = null, fetchImpl = fetch }
) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Supabase no está configurado.');
  }
  if (!session?.access_token) {
    throw new Error('Debes iniciar sesión para acceder a Visitas.');
  }

  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1${path}`, {
    method,
    headers: {
      apikey: cfg.supabaseAnonKey,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const msg =
      (data && (data.message || data.hint || data.details || data.error)) ||
      `Error Supabase (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  return data;
}

export async function getVisitsWorkspaceData(session, { householdId = null, ...options } = {}) {
  const userId = session?.user?.id;
  if (!userId) {
    return { visits: [], versionsByVisit: {}, eventsByVisit: {}, actorNames: {} };
  }

  const hhFilter = householdId ? `household_id=eq.${encodeURIComponent(householdId)}&` : '';
  const [visits, versions, events, profiles] = await Promise.all([
    visitsRestRequest(`/visits?${hhFilter}select=*&order=visit_date.asc,start_time.asc`, {
      method: 'GET',
      session,
      ...options,
    }),
    visitsRestRequest(`/visit_versions?${hhFilter}select=*&order=version_number.asc`, {
      method: 'GET',
      session,
      ...options,
    }),
    visitsRestRequest(`/visit_events?${hhFilter}select=*&order=created_at.asc`, {
      method: 'GET',
      session,
      ...options,
    }),
    visitsRestRequest('/profiles?select=id,display_name,full_name,email', {
      method: 'GET',
      session,
      ...options,
    }).catch(() => []),
  ]);

  const versionsByVisit = {};
  for (const ver of versions || []) {
    if (!versionsByVisit[ver.visit_id]) versionsByVisit[ver.visit_id] = [];
    versionsByVisit[ver.visit_id].push(ver);
  }

  const eventsByVisit = {};
  for (const ev of events || []) {
    if (!eventsByVisit[ev.visit_id]) eventsByVisit[ev.visit_id] = [];
    eventsByVisit[ev.visit_id].push(ev);
  }

  const actorNames = {};
  for (const p of profiles || []) {
    actorNames[p.id] = p.display_name || p.full_name || p.email?.split('@')[0] || 'Usuario';
  }
  if (!actorNames[userId]) {
    actorNames[userId] =
      session.user?.user_metadata?.display_name ||
      session.user?.user_metadata?.full_name ||
      session.user?.email?.split('@')[0] ||
      'Tú';
  }

  return {
    visits: Array.isArray(visits) ? visits : [],
    versionsByVisit,
    eventsByVisit,
    actorNames,
  };
}

async function visitsRestWriteWithEndDateFallback(
  path,
  { method = 'POST', body = null, headers = {}, session, config = null, fetchImpl = fetch, isMultiDay = false }
) {
  try {
    return await visitsRestRequest(path, { method, body, headers, session, config, fetchImpl });
  } catch (err) {
    const msg = String(err?.message || '');
    if (msg.includes('end_date') && (msg.includes('schema cache') || msg.includes('does not exist') || err.status === 400)) {
      if (isMultiDay) {
        throw new Error('Para guardar visitas de varios días ejecuta primero el script 017_visit_multi_day_range.sql en Supabase.');
      }
      const { end_date: _ignored, ...fallbackBody } = body || {};
      return visitsRestRequest(path, { method, body: fallbackBody, headers, session, config, fetchImpl });
    }
    throw err;
  }
}

async function insertVisitVersion(session, payload, options = {}) {
  const isMultiDay = Boolean(payload?.end_date && payload?.visit_date && payload.end_date > payload.visit_date);
  const rows = await visitsRestWriteWithEndDateFallback('/visit_versions', {
    method: 'POST',
    body: payload,
    headers: { Prefer: 'return=representation' },
    session,
    isMultiDay,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || payload : payload;
}

async function insertVisitEvent(session, payload, options = {}) {
  const rows = await visitsRestRequest('/visit_events', {
    method: 'POST',
    body: payload,
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || payload : payload;
}

export async function createVisitProposal(
  session,
  { householdId, input, asDraft = false },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !householdId) {
    throw new Error('Falta sesión o espacio familiar para crear la propuesta.');
  }

  const clean = validateVisitInput(input);
  const initialStatus = asDraft ? 'draft' : 'proposed';
  const isMultiDay = clean.endDate > clean.visitDate;

  const createdRows = await visitsRestWriteWithEndDateFallback('/visits', {
    method: 'POST',
    body: {
      household_id: householdId,
      created_by: userId,
      status: initialStatus,
      current_version_number: 1,
      visit_date: clean.visitDate,
      end_date: clean.endDate,
      start_time: clean.startTime,
      end_time: clean.endTime,
      pickup_place: clean.pickupPlace,
      dropoff_place: clean.dropoffPlace,
      pickup_by: clean.pickupBy,
      dropoff_by: clean.dropoffBy,
      notes: clean.notes,
    },
    headers: { Prefer: 'return=representation' },
    session,
    isMultiDay,
    ...options,
  });

  const visit = Array.isArray(createdRows) ? createdRows[0] : createdRows;

  await insertVisitVersion(
    session,
    {
      visit_id: visit.id,
      household_id: householdId,
      version_number: 1,
      proposed_by: userId,
      visit_date: clean.visitDate,
      end_date: clean.endDate,
      start_time: clean.startTime,
      end_time: clean.endTime,
      pickup_place: clean.pickupPlace,
      dropoff_place: clean.dropoffPlace,
      pickup_by: clean.pickupBy,
      dropoff_by: clean.dropoffBy,
      notes: clean.notes,
      status_at_creation: initialStatus,
    },
    options
  );

  await insertVisitEvent(
    session,
    {
      visit_id: visit.id,
      household_id: householdId,
      version_number: 1,
      actor_id: userId,
      action: asDraft ? 'created_draft' : 'sent_proposal',
      comment: clean.notes,
    },
    options
  );

  await logAuditEvent(
    session,
    {
      householdId,
      action: asDraft ? 'visit.draft_created' : 'visit.proposal_sent',
      entityType: 'visit',
      entityId: visit.id,
      metadata: { visit_date: clean.visitDate },
    },
    options
  ).catch(() => {});

  return visit;
}

export async function sendDraftProposal(session, visit, options = {}) {
  const userId = session?.user?.id;
  if (!userId || !visit?.id) throw new Error('Propuesta inválida.');
  if (visit.status !== 'draft') throw new Error('Solo se pueden enviar propuestas en borrador.');

  const rows = await visitsRestRequest(`/visits?id=eq.${encodeURIComponent(visit.id)}`, {
    method: 'PATCH',
    body: { status: 'proposed' },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });

  await insertVisitEvent(
    session,
    {
      visit_id: visit.id,
      household_id: visit.household_id,
      version_number: visit.current_version_number || 1,
      actor_id: userId,
      action: 'sent_proposal',
      comment: 'Propuesta enviada desde borrador.',
    },
    options
  );

  return Array.isArray(rows) ? rows[0] || visit : visit;
}

export async function acceptProposalDigital(session, visit, versions = [], options = {}) {
  const userId = session?.user?.id;
  if (!userId || !visit?.id) throw new Error('Visita inválida.');
  if (!canUserDigitallyAccept(visit, versions, userId)) {
    throw new Error(
      'No puedes aceptar digitalmente tu propia propuesta. En modo individual registra un acuerdo externo.'
    );
  }

  const nowIso = new Date().toISOString();
  const rows = await visitsRestRequest(`/visits?id=eq.${encodeURIComponent(visit.id)}`, {
    method: 'PATCH',
    body: {
      status: 'confirmed',
      confirmation_origin: 'digital',
      confirmed_by: userId,
      confirmed_at: nowIso,
      responded_by: userId,
      responded_at: nowIso,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });

  await insertVisitEvent(
    session,
    {
      visit_id: visit.id,
      household_id: visit.household_id,
      version_number: visit.current_version_number || 1,
      actor_id: userId,
      action: 'accepted_digital',
      comment: 'Confirmación digital desde cuenta autorizada.',
    },
    options
  );

  return Array.isArray(rows) ? rows[0] || visit : visit;
}

export async function registerExternalAgreement(
  session,
  {
    householdId,
    visit = null,
    input = null,
    channel = 'whatsapp',
    communicatedBy = '',
    notes = '',
    isOwner = null,
  },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión inválida.');
  const cleanCommunicator = String(communicatedBy || '').trim();
  if (!cleanCommunicator) {
    throw new Error('Indica quién comunicó el acuerdo externo.');
  }

  let effectiveIsOwner = isOwner;
  if (effectiveIsOwner === null && (householdId || visit?.household_id)) {
    const hhId = encodeURIComponent(householdId || visit.household_id);
    const uidEnc = encodeURIComponent(userId);
    const memberRows = await visitsRestRequest(
      `/household_members?household_id=eq.${hhId}&user_id=eq.${uidEnc}&status=eq.active&select=user_id,role`,
      { method: 'GET', session, ...options }
    ).catch(() => []);
    const myRow = Array.isArray(memberRows)
      ? memberRows.find((r) => r.user_id === userId) || memberRows[0]
      : null;
    if (myRow) {
      effectiveIsOwner = myRow.role === 'owner';
    } else {
      effectiveIsOwner = true;
    }
  }

  const nowIso = new Date().toISOString();
  let targetVisit = visit;

  if (!targetVisit) {
    const clean = validateVisitInput({ ...input, notes: notes || input?.notes || '' });
    const memberSubmission = effectiveIsOwner === false;
    const initialStatus = memberSubmission ? 'proposed' : 'confirmed';
    const isMultiDay = clean.endDate > clean.visitDate;

    const createdRows = await visitsRestWriteWithEndDateFallback('/visits', {
      method: 'POST',
      body: {
        household_id: householdId,
        created_by: userId,
        status: initialStatus,
        confirmation_origin: 'external',
        external_channel: channel,
        external_communicated_by: cleanCommunicator,
        external_recorded_by: userId,
        confirmed_by: null,
        confirmed_at: memberSubmission ? null : nowIso,
        responded_by: memberSubmission ? null : userId,
        responded_at: memberSubmission ? null : nowIso,
        current_version_number: 1,
        visit_date: clean.visitDate,
        end_date: clean.endDate,
        start_time: clean.startTime,
        end_time: clean.endTime,
        pickup_place: clean.pickupPlace,
        dropoff_place: clean.dropoffPlace,
        pickup_by: clean.pickupBy,
        dropoff_by: clean.dropoffBy,
        notes: clean.notes,
      },
      headers: { Prefer: 'return=representation' },
      session,
      isMultiDay,
      ...options,
    });
    targetVisit = Array.isArray(createdRows) ? createdRows[0] : createdRows;

    await insertVisitVersion(
      session,
      {
        visit_id: targetVisit.id,
        household_id: householdId,
        version_number: 1,
        proposed_by: userId,
        visit_date: clean.visitDate,
        end_date: clean.endDate,
        start_time: clean.startTime,
        end_time: clean.endTime,
        pickup_place: clean.pickupPlace,
        dropoff_place: clean.dropoffPlace,
        pickup_by: clean.pickupBy,
        dropoff_by: clean.dropoffBy,
        notes: clean.notes,
        status_at_creation: initialStatus,
      },
      options
    );

    await insertVisitEvent(
      session,
      {
        visit_id: targetVisit.id,
        household_id: targetVisit.household_id || householdId,
        version_number: 1,
        actor_id: userId,
        action: memberSubmission ? 'sent_proposal' : 'accepted_external',
        comment:
          String(notes || '').trim() ||
          (memberSubmission
            ? `Acuerdo externo (${channel}) registrado para confirmación del propietario (${cleanCommunicator}).`
            : `Acuerdo externo (${channel}) comunicado por ${cleanCommunicator}.`),
        metadata: { channel, communicated_by: cleanCommunicator, pending_owner_confirmation: memberSubmission },
      },
      options
    );

    return targetVisit;
  }

  if (effectiveIsOwner === false) {
    throw new Error('Solo el propietario puede confirmar acuerdos externos sobre una visita existente.');
  }
  if (targetVisit.status === 'confirmed' || targetVisit.status === 'rejected' || targetVisit.status === 'cancelled') {
    throw new Error('Solo puedes registrar acuerdo externo sobre propuestas pendientes o en borrador.');
  }

  const updatedNotes = String(notes || targetVisit.notes || '').trim();
  const rows = await visitsRestRequest(`/visits?id=eq.${encodeURIComponent(targetVisit.id)}`, {
    method: 'PATCH',
    body: {
      status: 'confirmed',
      confirmation_origin: 'external',
      external_channel: channel,
      external_communicated_by: cleanCommunicator,
      external_recorded_by: userId,
      confirmed_by: null,
      confirmed_at: nowIso,
      responded_by: userId,
      responded_at: nowIso,
      notes: updatedNotes,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });
  targetVisit = Array.isArray(rows) ? rows[0] || targetVisit : targetVisit;

  await insertVisitEvent(
    session,
    {
      visit_id: targetVisit.id,
      household_id: targetVisit.household_id || householdId,
      version_number: targetVisit.current_version_number || 1,
      actor_id: userId,
      action: 'accepted_external',
      comment: String(notes || '').trim() || `Acuerdo externo (${channel}) comunicado por ${cleanCommunicator}.`,
      metadata: { channel, communicated_by: cleanCommunicator },
    },
    options
  );

  return targetVisit;
}

export async function rejectProposal(session, { visit, comment = '' }, options = {}) {
  const userId = session?.user?.id;
  if (!userId || !visit?.id) throw new Error('Propuesta inválida.');
  if (visit.status === 'confirmed' || visit.status === 'cancelled') {
    throw new Error('No se puede rechazar una visita ya confirmada o cancelada.');
  }

  const nowIso = new Date().toISOString();
  const rows = await visitsRestRequest(`/visits?id=eq.${encodeURIComponent(visit.id)}`, {
    method: 'PATCH',
    body: {
      status: 'rejected',
      responded_by: userId,
      responded_at: nowIso,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });

  await insertVisitEvent(
    session,
    {
      visit_id: visit.id,
      household_id: visit.household_id,
      version_number: visit.current_version_number || 1,
      actor_id: userId,
      action: 'rejected',
      comment: String(comment || '').trim(),
    },
    options
  );

  return Array.isArray(rows) ? rows[0] || visit : visit;
}

export async function requestVisitChange(
  session,
  { visit, updatedInput, changeComment = '' },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !visit?.id) throw new Error('Visita inválida.');
  if (visit.status === 'rejected' || visit.status === 'cancelled') {
    throw new Error('No se pueden solicitar cambios sobre una visita rechazada o cancelada.');
  }

  const clean = validateVisitInput(updatedInput);
  const nextVersion = Number(visit.current_version_number || 1) + 1;
  const wasConfirmed = visit.status === 'confirmed';
  const nowIso = new Date().toISOString();
  const isMultiDay = clean.endDate > clean.visitDate;

  await insertVisitVersion(
    session,
    {
      visit_id: visit.id,
      household_id: visit.household_id,
      version_number: nextVersion,
      proposed_by: userId,
      visit_date: clean.visitDate,
      end_date: clean.endDate,
      start_time: clean.startTime,
      end_time: clean.endTime,
      pickup_place: clean.pickupPlace,
      dropoff_place: clean.dropoffPlace,
      pickup_by: clean.pickupBy,
      dropoff_by: clean.dropoffBy,
      notes: clean.notes,
      change_comment: String(changeComment || '').trim(),
      status_at_creation: 'change_requested',
    },
    options
  );

  const rows = await visitsRestWriteWithEndDateFallback(`/visits?id=eq.${encodeURIComponent(visit.id)}`, {
    method: 'PATCH',
    body: {
      status: 'change_requested',
      confirmation_origin: null,
      confirmed_by: null,
      confirmed_at: null,
      external_channel: null,
      external_communicated_by: null,
      external_recorded_by: null,
      responded_by: userId,
      responded_at: nowIso,
      current_version_number: nextVersion,
      visit_date: clean.visitDate,
      end_date: clean.endDate,
      start_time: clean.startTime,
      end_time: clean.endTime,
      pickup_place: clean.pickupPlace,
      dropoff_place: clean.dropoffPlace,
      pickup_by: clean.pickupBy,
      dropoff_by: clean.dropoffBy,
      notes: clean.notes,
    },
    headers: { Prefer: 'return=representation' },
    session,
    isMultiDay,
    ...options,
  });

  await insertVisitEvent(
    session,
    {
      visit_id: visit.id,
      household_id: visit.household_id,
      version_number: nextVersion,
      actor_id: userId,
      action: wasConfirmed ? 'new_version_proposed' : 'change_requested',
      comment: String(changeComment || '').trim() || 'Nueva propuesta de fecha u horario.',
      metadata: {
        previous_version: visit.current_version_number || 1,
        was_confirmed: wasConfirmed,
      },
    },
    options
  );

  return Array.isArray(rows) ? rows[0] || visit : visit;
}

export async function cancelVisit(session, { visit, reason = '' }, options = {}) {
  const userId = session?.user?.id;
  if (!userId || !visit?.id) throw new Error('Visita inválida.');
  if (visit.status === 'cancelled') return visit;

  const nowIso = new Date().toISOString();
  const cleanReason = String(reason || '').trim();

  const rows = await visitsRestRequest(`/visits?id=eq.${encodeURIComponent(visit.id)}`, {
    method: 'PATCH',
    body: {
      status: 'cancelled',
      cancelled_by: userId,
      cancelled_at: nowIso,
      cancellation_reason: cleanReason,
    },
    headers: { Prefer: 'return=representation' },
    session,
    ...options,
  });

  await insertVisitEvent(
    session,
    {
      visit_id: visit.id,
      household_id: visit.household_id,
      version_number: visit.current_version_number || 1,
      actor_id: userId,
      action: 'cancelled',
      comment: cleanReason || 'Visita cancelada.',
    },
    options
  );

  return Array.isArray(rows) ? rows[0] || visit : visit;
}

export async function deleteVisitProposal(session, { visit }, options = {}) {
  const userId = session?.user?.id;
  if (!userId || !visit?.id) throw new Error('Visita inválida.');

  try {
    await visitsRestRequest('/rpc/delete_visit_proposal', {
      method: 'POST',
      body: { p_visit_id: visit.id },
      session,
      ...options,
    });
    return true;
  } catch (err) {
    const msg = String(err?.message || '');
    if (err?.status === 404 || msg.includes('delete_visit_proposal') || msg.includes('PGRST202')) {
      throw new Error(
        'Para eliminar visitas definitivamente ejecuta primero el script 018_visit_owner_delete.sql en Supabase; mientras tanto puedes usar Cancelar visita.'
      );
    }
    throw err;
  }
}
