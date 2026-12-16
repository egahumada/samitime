import { getSupabaseConfig } from '../config.js';

async function rpcOrRestRequest(
  path,
  { method = 'POST', body = null, headers = {}, session, config = null, fetchImpl = fetch }
) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Supabase no está configurado.');
  }
  if (!session?.access_token) {
    throw new Error('Debes iniciar sesión para administrar el acceso familiar.');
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

export async function getHouseholdAccessOverview(session, householdId, options = {}) {
  if (!session?.access_token || !householdId) {
    return { members: [], invitations: [] };
  }

  const hh = encodeURIComponent(householdId);
  const [members, invitations, profiles] = await Promise.all([
    rpcOrRestRequest(
      `/household_members?household_id=eq.${hh}&select=id,household_id,user_id,role,status,joined_at,revoked_at&order=joined_at.asc`,
      { method: 'GET', session, ...options }
    ),
    rpcOrRestRequest(
      `/invitations?household_id=eq.${hh}&select=id,household_id,invited_by,invited_email,role,status,expires_at,accepted_by,accepted_at,responded_at,created_at&order=created_at.desc`,
      { method: 'GET', session, ...options }
    ).catch(() => []),
    rpcOrRestRequest('/profiles?select=id,email,full_name,display_name', {
      method: 'GET',
      session,
      ...options,
    }).catch(() => []),
  ]);

  const profMap = new Map((profiles || []).map((p) => [p.id, p]));
  const enrichedMembers = (members || []).map((m) => {
    const prof = profMap.get(m.user_id) || {};
    return {
      ...m,
      email: prof.email || '',
      displayName: prof.display_name || prof.full_name || prof.email?.split('@')[0] || 'Usuario',
    };
  });

  return {
    members: enrichedMembers,
    invitations: Array.isArray(invitations) ? invitations : [],
  };
}

export async function createHouseholdInvitation(
  session,
  { householdId, invitedEmail, role = 'member', expiresDays = 7 },
  options = {}
) {
  return rpcOrRestRequest('/rpc/create_household_invitation', {
    method: 'POST',
    body: {
      p_household_id: householdId,
      p_invited_email: String(invitedEmail || '').trim().toLowerCase(),
      p_role: role,
      p_expires_days: expiresDays,
    },
    session,
    ...options,
  });
}

export async function lookupHouseholdInvitation(session, rawToken, options = {}) {
  return rpcOrRestRequest('/rpc/lookup_household_invitation', {
    method: 'POST',
    body: { p_raw_token: String(rawToken || '').trim() },
    session,
    ...options,
  });
}

export async function respondHouseholdInvitation(
  session,
  { rawToken, decision },
  options = {}
) {
  return rpcOrRestRequest('/rpc/respond_household_invitation', {
    method: 'POST',
    body: {
      p_raw_token: String(rawToken || '').trim(),
      p_decision: decision,
    },
    session,
    ...options,
  });
}

export async function cancelHouseholdInvitation(session, invitationId, options = {}) {
  return rpcOrRestRequest('/rpc/cancel_household_invitation', {
    method: 'POST',
    body: { p_invitation_id: invitationId },
    session,
    ...options,
  });
}

export async function revokeHouseholdMember(
  session,
  { householdId, memberUserId },
  options = {}
) {
  return rpcOrRestRequest('/rpc/revoke_household_member', {
    method: 'POST',
    body: {
      p_household_id: householdId,
      p_member_user_id: memberUserId,
    },
    session,
    ...options,
  });
}

export async function switchToIndividualMode(session, householdId, options = {}) {
  return rpcOrRestRequest('/rpc/switch_to_individual_mode', {
    method: 'POST',
    body: { p_household_id: householdId },
    session,
    ...options,
  });
}

export async function updateShiftSharingMode(
  session,
  { cycleId, shiftSharingMode },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId || !cycleId) throw new Error('Configura tu ciclo 6×2 antes de cambiar su privacidad.');
  const rows = await rpcOrRestRequest(
    `/shift_cycles?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true`,
    {
      method: 'PATCH',
      body: { shift_sharing_mode: shiftSharingMode },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    }
  );
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  return list.find((c) => c.id === cycleId) || list[0] || null;
}

export async function getHouseholdAvailabilitySummary(
  session,
  { householdId, startDate, endDate },
  options = {}
) {
  if (!session?.access_token || !householdId) return [];
  const rows = await rpcOrRestRequest('/rpc/get_household_availability_summary', {
    method: 'POST',
    body: {
      p_household_id: householdId,
      p_start_date: startDate,
      p_end_date: endDate,
    },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows : [];
}

export async function getHouseholdSharedCalendarShifts(
  session,
  { householdId, startDate, endDate },
  options = {}
) {
  if (!session?.access_token || !householdId) return [];
  const rows = await rpcOrRestRequest('/rpc/get_household_shared_calendar_shifts', {
    method: 'POST',
    body: {
      p_household_id: householdId,
      p_start_date: startDate,
      p_end_date: endDate,
    },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows : [];
}
