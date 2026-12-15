import { getSupabaseConfig } from '../config.js';

async function restRequest(path, { method = 'GET', body = null, headers = {}, session, config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Supabase no está configurado.');
  }
  if (!session?.access_token) {
    throw new Error('No hay una sesión autenticada activa.');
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

export async function testSupabaseConnection({ config = null, fetchImpl = fetch } = {}) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    return {
      checked: true,
      ok: false,
      message: cfg.validationError || 'Configuración pendiente',
    };
  }

  try {
    const res = await fetchImpl(`${cfg.supabaseUrl}/auth/v1/health`, {
      method: 'GET',
      headers: { apikey: cfg.supabaseAnonKey },
    });
    if (res.ok) {
      return {
        checked: true,
        ok: true,
        message: 'Conexión activa con Supabase',
      };
    }
    return {
      checked: true,
      ok: false,
      message: `Supabase respondió estado ${res.status}`,
    };
  } catch {
    return {
      checked: true,
      ok: false,
      message: 'No se pudo conectar con Supabase (revisa URL o red)',
    };
  }
}

export async function getMyProfile(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return null;
  const rows = await restRequest(`/profiles?id=eq.${encodeURIComponent(userId)}&select=*`, {
    method: 'GET',
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function upsertMyProfile(session, patch, options = {}) {
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesión sin identificador de usuario.');

  const payload = {
    id: userId,
    email: session.user.email || patch.email || '',
    ...patch,
  };

  const rows = await restRequest('/profiles?on_conflict=id', {
    method: 'POST',
    body: payload,
    headers: {
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    session,
    ...options,
  });
  return Array.isArray(rows) ? rows[0] || payload : payload;
}

export async function getMyHouseholds(session, options = {}) {
  const rows = await restRequest(
    '/households?select=id,name,kind,owner_id,created_at,household_members(role,status,user_id)&order=created_at.asc',
    {
      method: 'GET',
      session,
      ...options,
    }
  );
  return Array.isArray(rows) ? rows : [];
}

export async function logAuditEvent(
  session,
  { householdId = null, action, entityType, entityId = null, metadata = {} },
  options = {}
) {
  const userId = session?.user?.id;
  if (!userId) return null;

  return restRequest('/audit_logs', {
    method: 'POST',
    body: {
      household_id: householdId,
      actor_id: userId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata,
    },
    headers: {
      Prefer: 'return=minimal',
    },
    session,
    ...options,
  });
}

export async function ensureIndividualWorkspace(session, options = {}) {
  const userId = session?.user?.id;
  if (!userId) return { profile: null, households: [] };

  let profile = await getMyProfile(session, options);
  const metaName = session.user?.user_metadata?.full_name || '';

  if (!profile) {
    profile = await upsertMyProfile(
      session,
      {
        email: session.user.email || '',
        full_name: metaName,
        display_name: metaName ? metaName.split(/\s+/)[0] : (session.user.email || '').split('@')[0],
        active_mode: 'individual',
      },
      options
    );
  }

  let households = await getMyHouseholds(session, options);
  if (households.length === 0) {
    const created = await restRequest('/households', {
      method: 'POST',
      body: {
        name: 'Mi espacio personal',
        kind: 'personal',
        owner_id: userId,
      },
      headers: { Prefer: 'return=representation' },
      session,
      ...options,
    });
    const hh = Array.isArray(created) ? created[0] : created;
    if (hh?.id) {
      await restRequest('/household_members', {
        method: 'POST',
        body: {
          household_id: hh.id,
          user_id: userId,
          role: 'owner',
          status: 'active',
        },
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        session,
        ...options,
      });
      await upsertMyProfile(session, { default_household_id: hh.id }, options);
      households = await getMyHouseholds(session, options);
    }
  }

  return { profile, households };
}
