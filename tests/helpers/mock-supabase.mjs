import http from 'node:http';
import crypto from 'node:crypto';

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.mock-signature`;
}

export function createMockSupabaseServer({ port = 0 } = {}) {
  const ANON_KEY = makeJwt({ role: 'anon', iss: 'supabase', iat: 1700000000 });

  const users = new Map();
  const tokens = new Map(); // access_token -> userId
  const refreshTokens = new Map(); // refresh_token -> userId

  const db = {
    profiles: [],
    households: [],
    household_members: [],
    invitations: [],
    audit_logs: [],
    shift_cycles: [],
    shift_corrections: [],
    shift_exceptions: [],
    visits: [],
    visit_versions: [],
    visit_events: [],
    schools: [],
    school_pickups: [],
    sports_activities: [],
    activity_exceptions: [],
    notifications: [],
    notification_preferences: [],
  };

  function isNotifCategoryEnabled(userId, category) {
    const pref = db.notification_preferences.find((p) => p.user_id === userId);
    if (!pref) return true;
    return pref[category] !== false;
  }

  function insertNotificationSafe(row) {
    const exists = db.notifications.some(
      (n) => n.user_id === row.user_id && n.dedupe_key === row.dedupe_key
    );
    if (exists) return null;
    const item = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      read_at: null,
      body: '',
      metadata: {},
      ...row,
    };
    db.notifications.push(item);
    return item;
  }

  function emitVisitEventNotifications(eventRow) {
    if (!eventRow || eventRow.action === 'created_draft') return;
    const visit = db.visits.find((v) => v.id === eventRow.visit_id);
    if (!visit) return;
    const actor = db.profiles.find((p) => p.id === eventRow.actor_id);
    const actorName = actor?.display_name || actor?.full_name || 'Otro miembro';
    const timeText = `${visit.start_time || ''}${visit.end_time ? `–${visit.end_time}` : ''}`;

    let category = '';
    let title = '';
    let body = '';
    if (eventRow.action === 'sent_proposal') {
      category = 'new_proposal';
      title = 'Nueva propuesta de visita';
      body = `${actorName} envió una propuesta para el ${visit.visit_date} (${timeText}).`;
    } else if (eventRow.action === 'accepted_digital') {
      category = 'visit_confirmed';
      title = 'Visita confirmada digitalmente';
      body = `${actorName} aceptó la visita del ${visit.visit_date} (${timeText}).`;
    } else if (eventRow.action === 'accepted_external') {
      category = 'visit_confirmed';
      title = 'Acuerdo externo confirmado';
      body = `${actorName} registró acuerdo confirmado para el ${visit.visit_date} (${timeText}).`;
    } else if (eventRow.action === 'rejected') {
      category = 'proposal_response';
      title = 'Propuesta rechazada';
      body = `${actorName} rechazó la propuesta del ${visit.visit_date} (${timeText}).`;
    } else if (eventRow.action === 'change_requested' || eventRow.action === 'new_version_proposed') {
      category = 'change_request';
      title = 'Solicitud de cambio en visita';
      body = `${actorName} propuso un cambio para el ${visit.visit_date} (${timeText}).`;
    } else if (eventRow.action === 'cancelled') {
      category = 'visit_cancelled';
      title = 'Visita cancelada';
      body = `${actorName} canceló la visita del ${visit.visit_date} (${timeText}).`;
    } else {
      return;
    }

    const recipients = db.household_members.filter(
      (m) => m.household_id === eventRow.household_id && m.status === 'active' && m.user_id !== eventRow.actor_id
    );
    for (const member of recipients) {
      let enabled = isNotifCategoryEnabled(member.user_id, category);
      if (eventRow.action === 'accepted_digital' && enabled) {
        enabled = isNotifCategoryEnabled(member.user_id, 'proposal_response');
      }
      if (!enabled) continue;
      insertNotificationSafe({
        user_id: member.user_id,
        household_id: eventRow.household_id,
        category,
        title,
        body,
        event_date: visit.visit_date,
        event_time: timeText,
        target_route: 'visitas',
        entity_type: 'visit',
        entity_id: visit.id,
        dedupe_key: `visit_event:${eventRow.id}`,
        metadata: { action: eventRow.action, visit_id: visit.id, version_number: eventRow.version_number },
      });
    }
  }

  function addHouseholdMember(householdId, userId, role = 'member') {
    db.household_members.push({
      id: crypto.randomUUID(),
      household_id: householdId,
      user_id: userId,
      role,
      status: 'active',
      joined_at: new Date().toISOString(),
    });
    const hh = db.households.find((h) => h.id === householdId);
    if (hh) hh.kind = 'family';
    const profMember = db.profiles.find((p) => p.id === userId);
    if (profMember) {
      profMember.active_mode = 'family';
      profMember.default_household_id = householdId;
    }
    const profOwner = db.profiles.find((p) => p.id === hh?.owner_id);
    if (profOwner) profOwner.active_mode = 'family';
  }

  function seedUser({ id, email, password, fullName = '', householdName = 'Mi espacio personal' }) {
    const uid = id || crypto.randomUUID();
    const hhId = crypto.randomUUID();
    users.set(email.toLowerCase(), {
      id: uid,
      email: email.toLowerCase(),
      password,
      user_metadata: { full_name: fullName, display_name: fullName.split(' ')[0] || email.split('@')[0] },
    });
    db.profiles.push({
      id: uid,
      email: email.toLowerCase(),
      full_name: fullName,
      display_name: fullName.split(' ')[0] || email.split('@')[0],
      theme_preference: 'light',
      active_mode: 'individual',
      default_household_id: hhId,
    });
    db.households.push({
      id: hhId,
      name: householdName,
      kind: 'personal',
      owner_id: uid,
      created_at: new Date().toISOString(),
    });
    db.household_members.push({
      id: crypto.randomUUID(),
      household_id: hhId,
      user_id: uid,
      role: 'owner',
      status: 'active',
    });
    return { userId: uid, householdId: hhId };
  }

  function issueSession(user) {
    const access_token = makeJwt({
      sub: user.id,
      email: user.email,
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const refresh_token = `rt_${crypto.randomUUID()}`;
    tokens.set(access_token, user.id);
    refreshTokens.set(refresh_token, user.id);
    return {
      access_token,
      refresh_token,
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: {
        id: user.id,
        email: user.email,
        user_metadata: user.user_metadata,
      },
    };
  }

  function getUserIdFromAuth(req) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    return tokens.get(token) || null;
  }

  function isHouseholdMember(householdId, userId) {
    return db.household_members.some(
      (m) => m.household_id === householdId && m.user_id === userId && m.status === 'active'
    );
  }

  function isHouseholdOwner(householdId, userId) {
    const hh = db.households.find((h) => h.id === householdId);
    if (!hh || hh.owner_id !== userId) return false;
    return db.household_members.some(
      (m) => m.household_id === householdId && m.user_id === userId && m.status === 'active' && m.role === 'owner'
    );
  }

  function canManagePersonalShifts(userId) {
    return !db.household_members.some((m) => {
      if (m.user_id !== userId || m.status !== 'active' || m.role === 'owner') return false;
      const hh = db.households.find((h) => h.id === m.household_id);
      return hh?.kind === 'family';
    });
  }

  function shareHousehold(userA, userB) {
    const setA = new Set(
      db.household_members.filter((m) => m.user_id === userA && m.status === 'active').map((m) => m.household_id)
    );
    return db.household_members.some(
      (m) => m.user_id === userB && m.status === 'active' && setA.has(m.household_id)
    );
  }

  function readBody(req) {
    return new Promise((resolve) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          resolve({});
        }
      });
    });
  }

  function sendJson(res, status, payload) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    });
    res.end(JSON.stringify(payload));
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    const apikey = req.headers.apikey;

    if (apikey !== ANON_KEY) {
      sendJson(res, 401, { message: 'Invalid API key' });
      return;
    }

    // AUTH ENDPOINTS
    if (pathname === '/auth/v1/health' && req.method === 'GET') {
      sendJson(res, 200, { version: 'mock-gotrue-v1', name: 'GoTrue' });
      return;
    }

    if (pathname === '/auth/v1/token' && req.method === 'POST') {
      const grantType = url.searchParams.get('grant_type');
      const body = await readBody(req);

      if (grantType === 'password') {
        const user = users.get(String(body.email || '').toLowerCase());
        if (!user || user.password !== body.password) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
          return;
        }
        sendJson(res, 200, issueSession(user));
        return;
      }

      if (grantType === 'refresh_token') {
        const uid = refreshTokens.get(body.refresh_token);
        const user = [...users.values()].find((u) => u.id === uid);
        if (!user) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
          return;
        }
        sendJson(res, 200, issueSession(user));
        return;
      }
    }

    if (pathname === '/auth/v1/signup' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (users.has(email)) {
        sendJson(res, 422, { msg: 'User already registered' });
        return;
      }
      if (String(body.password || '').length < 6) {
        sendJson(res, 422, { msg: 'Password should be at least 6 characters' });
        return;
      }
      const seeded = seedUser({
        email,
        password: body.password,
        fullName: body.data?.full_name || '',
      });
      const user = users.get(email);
      sendJson(res, 200, issueSession(user));
      return;
    }

    if (pathname === '/auth/v1/recover' && req.method === 'POST') {
      sendJson(res, 200, {});
      return;
    }

    if (pathname === '/auth/v1/user') {
      const uid = getUserIdFromAuth(req);
      const user = [...users.values()].find((u) => u.id === uid);
      if (!user) {
        sendJson(res, 401, { message: 'Invalid token' });
        return;
      }
      if (req.method === 'GET') {
        sendJson(res, 200, { id: user.id, email: user.email, user_metadata: user.user_metadata });
        return;
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        if (body.password) user.password = body.password;
        sendJson(res, 200, { id: user.id, email: user.email, user_metadata: user.user_metadata });
        return;
      }
    }

    if (pathname === '/auth/v1/logout' && req.method === 'POST') {
      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      tokens.delete(token);
      sendJson(res, 204, {});
      return;
    }

    // REST ENDPOINTS WITH RLS ENFORCEMENT
    if (pathname.startsWith('/rest/v1/')) {
      const uid = getUserIdFromAuth(req);
      if (!uid) {
        sendJson(res, 401, { message: 'JWT required' });
        return;
      }

      const table = pathname.replace('/rest/v1/', '');

      if (table === 'profiles') {
        if (req.method === 'GET') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const rows = db.profiles.filter(
            (p) => (p.id === uid || shareHousehold(uid, p.id)) && (!eqId || p.id === eqId)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.id && body.id !== uid) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "profiles"' });
            return;
          }
          const idx = db.profiles.findIndex((p) => p.id === uid);
          const merged = { ...(idx >= 0 ? db.profiles[idx] : { id: uid }), ...body, id: uid };
          if (idx >= 0) db.profiles[idx] = merged;
          else db.profiles.push(merged);
          sendJson(res, 200, [merged]);
          return;
        }
      }

      if (table === 'households') {
        if (req.method === 'GET') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const rows = db.households
            .filter((h) => (h.owner_id === uid || isHouseholdMember(h.id, uid)) && (!eqId || h.id === eqId))
            .map((h) => ({
              ...h,
              household_members: db.household_members.filter((m) => m.household_id === h.id),
            }));
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'PATCH') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const body = await readBody(req);
          const target = db.households.find((h) => h.id === eqId);
          if (!target || target.owner_id !== uid) {
            sendJson(res, 200, []);
            return;
          }
          Object.assign(target, body);
          sendJson(res, 200, [target]);
          return;
        }
      }

      if (table === 'household_members') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const eqStatus = url.searchParams.get('status')?.replace(/^eq\./, '');
          const rows = db.household_members.filter(
            (m) =>
              (m.user_id === uid || isHouseholdMember(m.household_id, uid)) &&
              (!eqHh || m.household_id === eqHh) &&
              (!eqUser || m.user_id === eqUser) &&
              (!eqStatus || m.status === eqStatus)
          );
          sendJson(res, 200, rows);
          return;
        }
      }

      if (table === 'audit_logs') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.audit_logs.filter(
            (l) =>
              (l.actor_id === uid || (l.household_id && isHouseholdMember(l.household_id, uid))) &&
              (!eqHh || l.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.actor_id !== uid || (body.household_id && !isHouseholdMember(body.household_id, uid))) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "audit_logs"' });
            return;
          }
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
          db.audit_logs.push(row);
          sendJson(res, 201, [row]);
          return;
        }
      }

      if (table === 'shift_cycles') {
        if (req.method === 'GET') {
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const eqActive = url.searchParams.get('is_active')?.replace(/^eq\./, '');
          const rows = db.shift_cycles.filter(
            (c) =>
              c.user_id === uid &&
              (!eqUser || c.user_id === eqUser) &&
              (!eqActive || String(c.is_active) === eqActive)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.user_id !== uid || !canManagePersonalShifts(uid) || (body.household_id && !isHouseholdOwner(body.household_id, uid))) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "shift_cycles"' });
            return;
          }
          const row = {
            id: crypto.randomUUID(),
            shift_sharing_mode: body.shift_sharing_mode || 'full_calendar',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          db.shift_cycles.push(row);
          sendJson(res, 201, [row]);
          return;
        }
        if (req.method === 'PATCH') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const eqActive = url.searchParams.get('is_active')?.replace(/^eq\./, '');
          const body = await readBody(req);
          if (!canManagePersonalShifts(uid)) {
            sendJson(res, 200, []);
            return;
          }
          const targets = db.shift_cycles.filter(
            (c) =>
              c.user_id === uid &&
              (!eqId || c.id === eqId) &&
              (!eqActive || String(c.is_active) === eqActive)
          );
          if (!targets.length) {
            sendJson(res, 200, []);
            return;
          }
          for (const target of targets) {
            Object.assign(target, body, { updated_at: new Date().toISOString() });
          }
          sendJson(res, 200, targets);
          return;
        }
        if (req.method === 'DELETE') {
          if (!canManagePersonalShifts(uid)) {
            sendJson(res, 403, { message: 'Solo el propietario puede eliminar turnos.' });
            return;
          }
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          db.shift_cycles = db.shift_cycles.filter((c) => !(c.id === eqId && c.user_id === uid));
          sendJson(res, 204, {});
          return;
        }
      }

      if (table === 'shift_corrections') {
        if (req.method === 'GET') {
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const rows = db.shift_corrections.filter(
            (c) => c.user_id === uid && (!eqUser || c.user_id === eqUser)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const rawBody = await readBody(req);
          const items = Array.isArray(rawBody) ? rawBody : [rawBody];
          const saved = [];
          for (const body of items) {
            const ownsCycle = db.shift_cycles.some((c) => c.id === body.cycle_id && c.user_id === uid);
            if (body.user_id !== uid || !ownsCycle || !canManagePersonalShifts(uid)) {
              sendJson(res, 403, { message: 'new row violates row-level security policy for table "shift_corrections"' });
              return;
            }
          }
          for (const body of items) {
            const idx = db.shift_corrections.findIndex(
              (c) => c.user_id === uid && c.correction_date === body.correction_date
            );
            const row = {
              id: idx >= 0 ? db.shift_corrections[idx].id : crypto.randomUUID(),
              created_at: idx >= 0 ? db.shift_corrections[idx].created_at : new Date().toISOString(),
              updated_at: new Date().toISOString(),
              ...body,
            };
            if (idx >= 0) db.shift_corrections[idx] = row;
            else db.shift_corrections.push(row);
            saved.push(row);
          }
          sendJson(res, 200, saved);
          return;
        }
        if (req.method === 'DELETE') {
          if (!canManagePersonalShifts(uid)) {
            sendJson(res, 403, { message: 'Solo el propietario puede eliminar correcciones.' });
            return;
          }
          const dateFilters = url.searchParams.getAll('correction_date');
          db.shift_corrections = db.shift_corrections.filter((c) => {
            if (c.user_id !== uid) return true;
            if (!dateFilters.length) return false;
            const matchesAll = dateFilters.every((f) => {
              if (f.startsWith('eq.')) return c.correction_date === f.slice(3);
              if (f.startsWith('gte.')) return c.correction_date >= f.slice(4);
              if (f.startsWith('lte.')) return c.correction_date <= f.slice(4);
              if (f.startsWith('in.(') && f.endsWith(')')) {
                const list = f.slice(4, -1).split(',').map((s) => s.trim());
                return list.includes(c.correction_date);
              }
              return true;
            });
            return !matchesAll;
          });
          sendJson(res, 204, {});
          return;
        }
      }

      if (table === 'shift_exceptions') {
        if (req.method === 'GET') {
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const rows = db.shift_exceptions.filter(
            (ex) => ex.user_id === uid && (!eqUser || ex.user_id === eqUser)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const ownsCycle = db.shift_cycles.some((c) => c.id === body.cycle_id && c.user_id === uid);
          if (body.user_id !== uid || !ownsCycle || !canManagePersonalShifts(uid)) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "shift_exceptions"' });
            return;
          }
          const idx = db.shift_exceptions.findIndex(
            (ex) => ex.user_id === uid && ex.exception_date === body.exception_date
          );
          const row = {
            id: idx >= 0 ? db.shift_exceptions[idx].id : crypto.randomUUID(),
            created_at: idx >= 0 ? db.shift_exceptions[idx].created_at : new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          if (idx >= 0) db.shift_exceptions[idx] = row;
          else db.shift_exceptions.push(row);
          sendJson(res, 200, [row]);
          return;
        }
        if (req.method === 'DELETE') {
          const eqDate = url.searchParams.get('exception_date')?.replace(/^eq\./, '');
          db.shift_exceptions = db.shift_exceptions.filter(
            (ex) => !(ex.user_id === uid && (!eqDate || ex.exception_date === eqDate))
          );
          sendJson(res, 204, {});
          return;
        }
      }

      if (table === 'visits') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.visits.filter(
            (v) => isHouseholdMember(v.household_id, uid) && (!eqHh || v.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!isHouseholdMember(body.household_id, uid) || body.created_by !== uid) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "visits"' });
            return;
          }
          if (body.confirmation_origin === 'digital') {
            sendJson(res, 400, { message: 'Una visita recién creada no puede confirmarse digitalmente.' });
            return;
          }
          if (!isHouseholdOwner(body.household_id, uid)) {
            if (body.status !== 'proposed' || body.confirmation_origin !== 'external' || body.confirmed_by != null) {
              sendJson(res, 403, {
                message: 'Como miembro solo puedes registrar acuerdos externos pendientes para que el propietario los confirme, rechace o proponga cambios.',
              });
              return;
            }
          }
          const row = {
            id: crypto.randomUUID(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            notes: '',
            cancellation_reason: '',
            ...body,
          };
          db.visits.push(row);
          sendJson(res, 201, [row]);
          return;
        }
        if (req.method === 'PATCH') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const body = await readBody(req);
          const target = db.visits.find((v) => v.id === eqId && isHouseholdMember(v.household_id, uid));
          if (!target) {
            sendJson(res, 200, []);
            return;
          }
          const isOwner = isHouseholdOwner(target.household_id, uid);
          const isMemberChangedCond =
            !isOwner &&
            ((body.visit_date && body.visit_date !== target.visit_date) ||
              (body.end_date && (body.end_date || target.visit_date) !== (target.end_date || target.visit_date)) ||
              (body.start_time && body.start_time !== target.start_time) ||
              (body.end_time && body.end_time !== target.end_time) ||
              (body.pickup_place && body.pickup_place !== target.pickup_place) ||
              (body.dropoff_place && body.dropoff_place !== target.dropoff_place) ||
              (body.pickup_by && body.pickup_by !== target.pickup_by) ||
              (body.dropoff_by && body.dropoff_by !== target.dropoff_by) ||
              (body.current_version_number && body.current_version_number !== target.current_version_number));
          if (!isOwner) {
            if (isMemberChangedCond) {
              sendJson(res, 403, {
                message: 'Los miembros no pueden modificar fechas, horarios ni condiciones de una propuesta del propietario.',
              });
              return;
            }
            if (
              !['proposed', 'change_requested'].includes(target.status) ||
              !['confirmed', 'rejected'].includes(body.status) ||
              (body.status === 'confirmed' && body.confirmation_origin !== 'digital')
            ) {
              sendJson(res, 403, {
                message: 'Como miembro solo puedes aceptar digitalmente o rechazar una propuesta pendiente.',
              });
              return;
            }
          }
          if (target.status === 'confirmed' && body.status === 'confirmed') {
            if (
              (body.visit_date && body.visit_date !== target.visit_date) ||
              (body.end_date && (body.end_date || target.visit_date) !== (target.end_date || target.visit_date)) ||
              (body.start_time && body.start_time !== target.start_time) ||
              (body.end_time && body.end_time !== target.end_time)
            ) {
              sendJson(res, 400, {
                message: 'Una visita confirmada no puede modificarse directamente sin una solicitud de cambio.',
              });
              return;
            }
          }
          if (body.status === 'confirmed' && body.confirmation_origin === 'digital') {
            const curVer = [...db.visit_versions]
              .filter((vv) => vv.visit_id === target.id && vv.version_number === target.current_version_number)
              .pop();
            const proposer = curVer?.proposed_by || target.created_by;
            if (body.confirmed_by !== uid || proposer === uid) {
              sendJson(res, 403, {
                message: 'No puedes confirmar digitalmente en nombre de otro o tu propia propuesta.',
              });
              return;
            }
          }
          Object.assign(target, body, { updated_at: new Date().toISOString() });
          sendJson(res, 200, [target]);
          return;
        }
        if (req.method === 'DELETE') {
          sendJson(res, 403, { message: 'permission denied for table visits (DELETE disabled)' });
          return;
        }
      }

      if (table === 'rpc/delete_visit_proposal' && req.method === 'POST') {
        const body = await readBody(req);
        const visit = db.visits.find((v) => v.id === body.p_visit_id);
        if (!visit) {
          sendJson(res, 200, false);
          return;
        }
        if (!isHouseholdMember(visit.household_id, uid) || !isHouseholdOwner(visit.household_id, uid)) {
          sendJson(res, 403, { message: 'Solo el propietario puede eliminar visitas o propuestas.' });
          return;
        }
        db.visits = db.visits.filter((v) => v.id !== visit.id);
        db.visit_versions = db.visit_versions.filter((vv) => vv.visit_id !== visit.id);
        db.visit_events = db.visit_events.filter((ve) => ve.visit_id !== visit.id);
        db.notifications = db.notifications.filter(
          (n) => !(n.entity_type === 'visit' && n.entity_id === visit.id)
        );
        sendJson(res, 200, true);
        return;
      }

      if (table === 'visit_versions') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.visit_versions.filter(
            (vv) => isHouseholdMember(vv.household_id, uid) && (!eqHh || vv.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const parent = db.visits.find((v) => v.id === body.visit_id);
          if (!parent || !isHouseholdMember(parent.household_id, uid) || body.proposed_by !== uid) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "visit_versions"' });
            return;
          }
          if (!isHouseholdOwner(parent.household_id, uid) && (body.version_number !== 1 || body.status_at_creation !== 'proposed' || parent.confirmation_origin !== 'external')) {
            sendJson(res, 403, { message: 'Los miembros no pueden proponer ni editar versiones de propuestas internas.' });
            return;
          }
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
          db.visit_versions.push(row);
          sendJson(res, 201, [row]);
          return;
        }
      }

      if (table === 'visit_events') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.visit_events.filter(
            (ev) => isHouseholdMember(ev.household_id, uid) && (!eqHh || ev.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const parent = db.visits.find((v) => v.id === body.visit_id);
          if (!parent || !isHouseholdMember(parent.household_id, uid) || body.actor_id !== uid) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "visit_events"' });
            return;
          }
          if (!isHouseholdOwner(parent.household_id, uid) && !['accepted_digital', 'rejected', 'sent_proposal'].includes(body.action)) {
            sendJson(res, 403, { message: 'Acción de historial no permitida para rol miembro.' });
            return;
          }
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
          db.visit_events.push(row);
          emitVisitEventNotifications(row);
          sendJson(res, 201, [row]);
          return;
        }
      }

      if (table === 'schools') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.schools.filter(
            (s) => isHouseholdMember(s.household_id, uid) && (!eqHh || s.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!isHouseholdMember(body.household_id, uid) || body.created_by !== uid) {
            sendJson(res, 403, { message: 'Solo miembros activos del hogar pueden gestionar actividades escolares.' });
            return;
          }
          const idx = db.schools.findIndex((s) => s.household_id === body.household_id);
          const row = {
            id: idx >= 0 ? db.schools[idx].id : crypto.randomUUID(),
            created_at: idx >= 0 ? db.schools[idx].created_at : new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          if (idx >= 0) db.schools[idx] = row;
          else db.schools.push(row);
          sendJson(res, 200, [row]);
          return;
        }
      }

      if (table === 'school_pickups') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.school_pickups.filter(
            (p) => isHouseholdMember(p.household_id, uid) && (!eqHh || p.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!isHouseholdMember(body.household_id, uid) || body.created_by !== uid) {
            sendJson(res, 403, { message: 'Solo miembros activos del hogar pueden gestionar retiros escolares.' });
            return;
          }
          const row = {
            id: crypto.randomUUID(),
            shift_sharing_mode: body.shift_sharing_mode || 'full_calendar',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          db.school_pickups.push(row);
          sendJson(res, 201, [row]);
          return;
        }
        if (req.method === 'PATCH') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const body = await readBody(req);
          const target = db.school_pickups.find((p) => p.id === eqId && isHouseholdMember(p.household_id, uid));
          if (!target) {
            sendJson(res, 200, []);
            return;
          }
          Object.assign(target, body, { updated_at: new Date().toISOString() });
          sendJson(res, 200, [target]);
          return;
        }
      }

      if (table === 'sports_activities') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.sports_activities.filter(
            (a) => isHouseholdMember(a.household_id, uid) && (!eqHh || a.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!isHouseholdMember(body.household_id, uid) || body.created_by !== uid) {
            sendJson(res, 403, { message: 'Solo miembros activos del hogar pueden gestionar actividades.' });
            return;
          }
          const row = {
            id: crypto.randomUUID(),
            shift_sharing_mode: body.shift_sharing_mode || 'full_calendar',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          db.sports_activities.push(row);
          if (['match', 'special', 'school_work', 'parent_meeting', 'study', 'school_event'].includes(row.activity_type)) {
            for (const member of db.household_members.filter(
              (m) => m.household_id === row.household_id && m.status === 'active' && m.user_id !== uid
            )) {
              if (isNotifCategoryEnabled(member.user_id, 'relevant_activity')) {
                insertNotificationSafe({
                  user_id: member.user_id,
                  household_id: row.household_id,
                  category: 'relevant_activity',
                  title: row.activity_type === 'match' ? 'Partido programado' : 'Actividad escolar o deportiva relevante',
                  body: `${row.title} el ${row.activity_date} (${row.start_time}–${row.end_time})`,
                  event_date: row.activity_date,
                  event_time: `${row.start_time}–${row.end_time}`,
                  target_route: 'actividades',
                  entity_type: 'sports_activities',
                  entity_id: row.id,
                  dedupe_key: `sport:${row.id}:${row.updated_at}`,
                });
              }
            }
          }
          sendJson(res, 201, [row]);
          return;
        }
        if (req.method === 'PATCH') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const body = await readBody(req);
          const target = db.sports_activities.find((a) => a.id === eqId && isHouseholdMember(a.household_id, uid));
          if (!target) {
            sendJson(res, 200, []);
            return;
          }
          Object.assign(target, body, { updated_at: new Date().toISOString() });
          sendJson(res, 200, [target]);
          return;
        }
      }

      if (table === 'invitations') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.invitations.filter((inv) => {
            const hh = db.households.find((h) => h.id === inv.household_id);
            const isAdmin =
              hh?.owner_id === uid ||
              db.household_members.some(
                (m) => m.household_id === inv.household_id && m.user_id === uid && m.status === 'active' && ['owner', 'admin'].includes(m.role)
              );
            return isAdmin && (!eqHh || inv.household_id === eqHh);
          });
          sendJson(res, 200, rows);
          return;
        }
      }

      if (table === 'rpc/create_household_invitation' && req.method === 'POST') {
        const body = await readBody(req);
        const hh = db.households.find((h) => h.id === body.p_household_id);
        const actor = [...users.values()].find((u) => u.id === uid);
        const email = String(body.p_invited_email || '').trim().toLowerCase();
        if (!hh || hh.owner_id !== uid) {
          sendJson(res, 403, { message: 'Solo el administrador del hogar puede invitar miembros.' });
          return;
        }
        if (!email || !email.includes('@') || email === actor?.email) {
          sendJson(res, 400, { message: 'Correo de invitación inválido.' });
          return;
        }
        for (const inv of db.invitations) {
          if (inv.household_id === hh.id && inv.invited_email === email && inv.status === 'pending') {
            inv.status = 'revoked';
          }
        }
        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const expiresAt = new Date(Date.now() + Number(body.p_expires_days || 7) * 86400000).toISOString();
        const inv = {
          id: crypto.randomUUID(),
          household_id: hh.id,
          invited_by: uid,
          invited_email: email,
          role: 'member',
          token_hash: tokenHash,
          status: 'pending',
          expires_at: expiresAt,
          created_at: new Date().toISOString(),
        };
        db.invitations.push(inv);
        sendJson(res, 200, {
          invitation_id: inv.id,
          raw_token: rawToken,
          invited_email: email,
          status: 'pending',
          expires_at: expiresAt,
        });
        return;
      }

      if (table === 'rpc/lookup_household_invitation' && req.method === 'POST') {
        const body = await readBody(req);
        const actor = [...users.values()].find((u) => u.id === uid);
        const hash = crypto.createHash('sha256').update(String(body.p_raw_token || '').trim()).digest('hex');
        const inv = db.invitations.find((i) => i.token_hash === hash);
        if (!inv) {
          sendJson(res, 200, { found: false, reason: 'Invitación no encontrada o enlace inválido.' });
          return;
        }
        if (inv.status === 'pending' && new Date(inv.expires_at).getTime() <= Date.now()) {
          inv.status = 'expired';
        }
        const hh = db.households.find((h) => h.id === inv.household_id);
        const inviter = db.profiles.find((p) => p.id === inv.invited_by);
        sendJson(res, 200, {
          found: true,
          invitation_id: inv.id,
          household_name: hh?.name || 'Hogar familiar',
          inviter_name: inviter?.display_name || inviter?.full_name || 'Administrador',
          invited_email: inv.invited_email,
          email_matches: actor?.email === inv.invited_email,
          role: inv.role,
          status: inv.status,
          expires_at: inv.expires_at,
        });
        return;
      }

      if (table === 'rpc/respond_household_invitation' && req.method === 'POST') {
        const body = await readBody(req);
        const actor = [...users.values()].find((u) => u.id === uid);
        const hash = crypto.createHash('sha256').update(String(body.p_raw_token || '').trim()).digest('hex');
        const inv = db.invitations.find((i) => i.token_hash === hash);
        if (!inv) {
          sendJson(res, 400, { message: 'Invitación inválida o inexistente.' });
          return;
        }
        if (inv.status === 'pending' && new Date(inv.expires_at).getTime() <= Date.now()) {
          inv.status = 'expired';
          sendJson(res, 400, { message: 'Esta invitación expiró.' });
          return;
        }
        if (inv.status !== 'pending') {
          sendJson(res, 400, { message: `Esta invitación ya fue utilizada o cancelada (estado: ${inv.status}).` });
          return;
        }
        if (actor?.email !== inv.invited_email) {
          sendJson(res, 403, { message: `Solo el correo destinatario (${inv.invited_email}) puede responder esta invitación.` });
          return;
        }
        if (body.p_decision === 'reject') {
          inv.status = 'rejected';
          inv.responded_by = uid;
          inv.responded_at = new Date().toISOString();
          sendJson(res, 200, { status: 'rejected', household_id: inv.household_id });
          return;
        }
        inv.status = 'accepted';
        inv.accepted_by = uid;
        inv.accepted_at = new Date().toISOString();
        const existingMember = db.household_members.find(
          (m) => m.household_id === inv.household_id && m.user_id === uid
        );
        if (existingMember) {
          existingMember.status = 'active';
          existingMember.role = 'member';
          existingMember.joined_at = new Date().toISOString();
        } else {
          db.household_members.push({
            id: crypto.randomUUID(),
            household_id: inv.household_id,
            user_id: uid,
            role: 'member',
            status: 'active',
            joined_at: new Date().toISOString(),
          });
        }
        const hh = db.households.find((h) => h.id === inv.household_id);
        if (hh) hh.kind = 'family';
        const profActor = db.profiles.find((p) => p.id === uid);
        if (profActor) {
          profActor.active_mode = 'family';
          profActor.default_household_id = inv.household_id;
        }
        const profOwner = db.profiles.find((p) => p.id === hh?.owner_id);
        if (profOwner) profOwner.active_mode = 'family';
        for (const c of db.shift_cycles) {
          if (c.user_id === hh?.owner_id && c.is_active && (!c.shift_sharing_mode || c.shift_sharing_mode === 'none')) {
            c.shift_sharing_mode = 'full_calendar';
          }
        }
        sendJson(res, 200, { status: 'accepted', household_id: inv.household_id });
        return;
      }

      if (table === 'rpc/cancel_household_invitation' && req.method === 'POST') {
        const body = await readBody(req);
        const inv = db.invitations.find((i) => i.id === body.p_invitation_id);
        const hh = inv ? db.households.find((h) => h.id === inv.household_id) : null;
        if (!inv || hh?.owner_id !== uid) {
          sendJson(res, 403, { message: 'No tienes permiso para cancelar esta invitación.' });
          return;
        }
        if (inv.status === 'pending') inv.status = 'revoked';
        sendJson(res, 200, true);
        return;
      }

      if (table === 'rpc/revoke_household_member' && req.method === 'POST') {
        const body = await readBody(req);
        const hh = db.households.find((h) => h.id === body.p_household_id);
        if (!hh || hh.owner_id !== uid || body.p_member_user_id === uid) {
          sendJson(res, 403, { message: 'No autorizado para revocar miembro.' });
          return;
        }
        for (const m of db.household_members) {
          if (m.household_id === hh.id && m.user_id === body.p_member_user_id && m.status === 'active') {
            m.status = 'revoked';
            m.revoked_by = uid;
            m.revoked_at = new Date().toISOString();
          }
        }
        const revokedProf = db.profiles.find((p) => p.id === body.p_member_user_id);
        const personalHh = db.households.find((h) => h.owner_id === body.p_member_user_id);
        if (revokedProf) {
          revokedProf.active_mode = 'individual';
          revokedProf.default_household_id = personalHh?.id || null;
        }
        const remaining = db.household_members.filter(
          (m) => m.household_id === hh.id && m.user_id !== hh.owner_id && m.status === 'active'
        );
        if (remaining.length === 0) {
          hh.kind = 'personal';
          const ownerProf = db.profiles.find((p) => p.id === hh.owner_id);
          if (ownerProf) ownerProf.active_mode = 'individual';
        }
        sendJson(res, 200, true);
        return;
      }

      if (table === 'rpc/switch_to_individual_mode' && req.method === 'POST') {
        const body = await readBody(req);
        const hh = db.households.find((h) => h.id === body.p_household_id);
        if (!hh || hh.owner_id !== uid) {
          sendJson(res, 403, { message: 'Solo el propietario puede volver a modo individual.' });
          return;
        }
        for (const m of db.household_members) {
          if (m.household_id === hh.id && m.user_id !== uid && m.status === 'active') {
            m.status = 'revoked';
            const rp = db.profiles.find((p) => p.id === m.user_id);
            const ph = db.households.find((h) => h.owner_id === m.user_id);
            if (rp) {
              rp.active_mode = 'individual';
              rp.default_household_id = ph?.id || null;
            }
          }
        }
        for (const inv of db.invitations) {
          if (inv.household_id === hh.id && inv.status === 'pending') inv.status = 'revoked';
        }
        hh.kind = 'personal';
        const op = db.profiles.find((p) => p.id === uid);
        if (op) op.active_mode = 'individual';
        sendJson(res, 200, true);
        return;
      }

      if (table === 'rpc/get_household_availability_summary' && req.method === 'POST') {
        const body = await readBody(req);
        if (!isHouseholdMember(body.p_household_id, uid)) {
          sendJson(res, 403, { message: 'No perteneces a este hogar.' });
          return;
        }
        const hh = db.households.find((h) => h.id === body.p_household_id);
        const ownerCycles = db.shift_cycles
          .filter((c) => c.user_id === hh?.owner_id && c.is_active)
          .sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
        if (!ownerCycles.length) {
          sendJson(res, 200, []);
          return;
        }
        const out = [];
        const startMs = Date.parse(`${body.p_start_date}T00:00:00Z`);
        const endMs = Date.parse(`${body.p_end_date}T00:00:00Z`);
        const manualCycle = ownerCycles.find((c) => c.rotation_mode === 'manual' || c.name === 'Manual mes a mes') || null;
        for (let cur = startMs; cur <= endMs && out.length < 100; cur += 86400000) {
          const dStr = new Date(cur).toISOString().slice(0, 10);
          if (manualCycle) {
            if (manualCycle.shift_sharing_mode !== 'availability_only') continue;
            const corr = db.shift_corrections.find((c) => c.user_id === hh.owner_id && c.correction_date === dStr);
            const ex = db.shift_exceptions.find((e) => e.user_id === hh.owner_id && e.exception_date === dStr);
            if (!corr && !ex) continue;
            const rawSt = ex
              ? ex.kind === 'holiday'
                ? 'holiday'
                : ex.shift_type
              : corr.shift_type;
            const isAvail = rawSt === 'off' || rawSt === 'holiday';
            out.push({ availability_date: dStr, availability_status: isAvail ? 'available' : 'unavailable' });
            continue;
          }
          let cycle = null;
          for (const c of ownerCycles) {
            if (c.start_date <= dStr) cycle = c;
          }
          if (!cycle || cycle.shift_sharing_mode !== 'availability_only') continue;
          const baseMs = Date.parse(`${cycle.start_date}T00:00:00Z`);
          const diff = Math.round((cur - baseMs) / 86400000);
          if (diff < 0) continue;
          const cDay = (diff % 8) + 1;
          const corr = db.shift_corrections.find((c) => c.user_id === hh.owner_id && c.correction_date === dStr);
          const ex = db.shift_exceptions.find((e) => e.user_id === hh.owner_id && e.exception_date === dStr);
          const rawSt = ex
            ? ex.kind === 'holiday'
              ? 'holiday'
              : ex.shift_type
            : corr
            ? corr.shift_type
            : cDay <= 6
            ? cycle.pattern_days[cDay - 1]?.shiftType || 'morning'
            : 'off';
          const isAvail = rawSt === 'off' || rawSt === 'holiday';
          out.push({ availability_date: dStr, availability_status: isAvail ? 'available' : 'unavailable' });
        }
        sendJson(res, 200, out);
        return;
      }

      if (table === 'rpc/get_household_shared_calendar_shifts' && req.method === 'POST') {
        const body = await readBody(req);
        if (!isHouseholdMember(body.p_household_id, uid)) {
          sendJson(res, 403, { message: 'No perteneces a este hogar.' });
          return;
        }
        const hh = db.households.find((h) => h.id === body.p_household_id);
        const ownerCycles = db.shift_cycles
          .filter((c) => c.user_id === hh?.owner_id && c.is_active)
          .sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
        if (!ownerCycles.length || hh?.kind !== 'family') {
          sendJson(res, 200, []);
          return;
        }
        const labels = { morning: 'Mañana', afternoon: 'Tarde', night: 'Noche', off: 'Libre', holiday: 'Feriado' };
        const rotDefaults = {
          morning: ['07:00', '15:00'],
          afternoon: ['15:00', '23:00'],
          night: ['23:00', '07:00'],
        };
        const rotOrders = {
          forward: ['morning', 'afternoon', 'night'],
          reverse: ['morning', 'night', 'afternoon'],
        };
        const out = [];
        const startMs = Date.parse(`${body.p_start_date}T00:00:00Z`);
        const endMs = Date.parse(`${body.p_end_date}T00:00:00Z`);
        const manualCycle = ownerCycles.find((c) => c.rotation_mode === 'manual' || c.name === 'Manual mes a mes') || null;
        for (let cur = startMs; cur <= endMs && out.length < 100; cur += 86400000) {
          const dStr = new Date(cur).toISOString().slice(0, 10);
          if (manualCycle) {
            const mode = manualCycle.shift_sharing_mode || 'full_calendar';
            if (mode === 'none') continue;
            const corr = db.shift_corrections.find((c) => c.user_id === hh.owner_id && c.correction_date === dStr);
            const ex = db.shift_exceptions.find((e) => e.user_id === hh.owner_id && e.exception_date === dStr);
            if (!corr && !ex) continue;
            let st = corr ? corr.shift_type : 'off';
            let lbl = corr ? (st === 'custom' ? corr.custom_label || 'Turno especial' : labels[st] || 'Turno') : 'Libre';
            let startT = corr && st !== 'off' && st !== 'holiday' ? corr.start_time || '' : '';
            let endT = corr && st !== 'off' && st !== 'holiday' ? corr.end_time || '' : '';
            let notes = corr ? corr.notes || '' : '';
            let hasEx = false;
            let exKind = null;
            if (ex) {
              hasEx = true;
              exKind = ex.kind;
              st = ex.kind === 'holiday' ? 'holiday' : ex.shift_type;
              lbl =
                ex.kind === 'vacation'
                  ? 'Vacaciones'
                  : ex.kind === 'permit'
                  ? 'Permiso'
                  : ex.kind === 'holiday' || st === 'holiday'
                  ? 'Feriado'
                  : st === 'custom'
                  ? ex.custom_label || 'Turno especial'
                  : labels[st] || 'Libre';
              startT = st === 'off' || st === 'holiday' ? '' : ex.start_time || '';
              endT = st === 'off' || st === 'holiday' ? '' : ex.end_time || '';
              notes = ex.notes || notes;
            }
            const isWork = st !== 'off' && st !== 'holiday';
            if (mode === 'availability_only') {
              out.push({
                shift_date: dStr,
                cycle_day: null,
                cycle_number: null,
                is_work_day: isWork,
                shift_type: isWork ? 'unavailable' : 'off',
                label: isWork ? 'Día laboral' : 'Día libre',
                start_time: '',
                end_time: '',
                crosses_midnight: false,
                has_correction: false,
                has_exception: false,
                exception_kind: null,
                notes: '',
              });
            } else {
              out.push({
                shift_date: dStr,
                cycle_day: null,
                cycle_number: null,
                is_work_day: isWork,
                shift_type: st,
                label: lbl,
                start_time: startT,
                end_time: endT,
                crosses_midnight: isWork && Boolean(startT && endT && endT < startT),
                has_correction: false,
                has_exception: hasEx,
                exception_kind: exKind,
                notes,
              });
            }
            continue;
          }
          let cycle = null;
          for (const c of ownerCycles) {
            if (c.start_date <= dStr) cycle = c;
          }
          const mode = cycle?.shift_sharing_mode || 'full_calendar';
          if (!cycle || mode === 'none') continue;
          const baseMs = Date.parse(`${cycle.start_date}T00:00:00Z`);
          const diff = Math.round((cur - baseMs) / 86400000);
          if (diff < 0) continue;
          const cDay = (diff % 8) + 1;
          const cNum = Math.floor(diff / 8) + 1;
          let st = cDay <= 6 ? cycle.pattern_days[cDay - 1]?.shiftType || 'morning' : 'off';
          let startT = st === 'off' || st === 'holiday' ? '' : cycle.pattern_days[cDay - 1]?.startTime || '';
          let endT = st === 'off' || st === 'holiday' ? '' : cycle.pattern_days[cDay - 1]?.endTime || '';
          const order = rotOrders[cycle.rotation_mode || 'none'];
          if (cDay <= 6 && cNum > 1 && order && order.includes(st)) {
            const steps = (cNum - 1) % order.length;
            if (steps > 0) {
              st = order[(order.indexOf(st) + steps) % order.length];
              [startT, endT] = rotDefaults[st];
            }
          }
          let lbl = st === 'custom' ? cycle.pattern_days[cDay - 1]?.label || 'Turno especial' : labels[st] || 'Turno';
          let notes = '';
          let hasCorr = false;
          let hasEx = false;
          let exKind = null;

          const corr = db.shift_corrections.find((c) => c.user_id === hh.owner_id && c.correction_date === dStr);
          if (corr) {
            hasCorr = true;
            st = corr.shift_type;
            lbl = st === 'custom' ? corr.custom_label || 'Turno especial' : labels[st] || 'Turno';
            startT = st === 'off' || st === 'holiday' ? '' : corr.start_time || '';
            endT = st === 'off' || st === 'holiday' ? '' : corr.end_time || '';
            notes = corr.notes || '';
          }

          const ex = db.shift_exceptions.find((e) => e.user_id === hh.owner_id && e.exception_date === dStr);
          if (ex) {
            hasEx = true;
            exKind = ex.kind;
            st = ex.kind === 'holiday' ? 'holiday' : ex.shift_type;
            lbl =
              ex.kind === 'vacation'
                ? 'Vacaciones'
                : ex.kind === 'permit'
                ? 'Permiso'
                : ex.kind === 'holiday' || st === 'holiday'
                ? 'Feriado'
                : st === 'custom'
                ? ex.custom_label || 'Turno especial'
                : labels[st] || 'Libre';
            startT = st === 'off' || st === 'holiday' ? '' : ex.start_time || '';
            endT = st === 'off' || st === 'holiday' ? '' : ex.end_time || '';
            notes = ex.notes || notes;
          }

          const isWork = st !== 'off' && st !== 'holiday';
          if (mode === 'availability_only') {
            out.push({
              shift_date: dStr,
              cycle_day: cDay,
              cycle_number: cNum,
              is_work_day: isWork,
              shift_type: isWork ? 'unavailable' : 'off',
              label: isWork ? 'Día laboral' : 'Día libre',
              start_time: '',
              end_time: '',
              crosses_midnight: false,
              has_correction: false,
              has_exception: false,
              exception_kind: null,
              notes: '',
            });
          } else {
            out.push({
              shift_date: dStr,
              cycle_day: cDay,
              cycle_number: cNum,
              is_work_day: isWork,
              shift_type: st,
              label: lbl,
              start_time: startT,
              end_time: endT,
              crosses_midnight: isWork && Boolean(startT && endT && endT < startT),
              has_correction: hasCorr,
              has_exception: hasEx,
              exception_kind: exKind,
              notes,
            });
          }
        }
        sendJson(res, 200, out);
        return;
      }

      if (table === 'activity_exceptions') {
        if (req.method === 'GET') {
          const eqHh = url.searchParams.get('household_id')?.replace(/^eq\./, '');
          const rows = db.activity_exceptions.filter(
            (ex) => isHouseholdMember(ex.household_id, uid) && (!eqHh || ex.household_id === eqHh)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!isHouseholdMember(body.household_id, uid) || body.created_by !== uid) {
            sendJson(res, 403, { message: 'Solo miembros activos del hogar pueden registrar excepciones de actividades.' });
            return;
          }
          const idx = db.activity_exceptions.findIndex(
            (ex) =>
              ex.target_kind === body.target_kind &&
              ex.target_id === body.target_id &&
              ex.exception_date === body.exception_date
          );
          const row = {
            id: idx >= 0 ? db.activity_exceptions[idx].id : crypto.randomUUID(),
            created_at: idx >= 0 ? db.activity_exceptions[idx].created_at : new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          if (idx >= 0) db.activity_exceptions[idx] = row;
          else db.activity_exceptions.push(row);
          sendJson(res, 200, [row]);
          return;
        }
        if (req.method === 'DELETE') {
          const eqKind = url.searchParams.get('target_kind')?.replace(/^eq\./, '');
          const eqTarget = url.searchParams.get('target_id')?.replace(/^eq\./, '');
          const eqDate = url.searchParams.get('exception_date')?.replace(/^eq\./, '');
          db.activity_exceptions = db.activity_exceptions.filter(
            (ex) =>
              !(
                isHouseholdMember(ex.household_id, uid) &&
                (!eqKind || ex.target_kind === eqKind) &&
                (!eqTarget || ex.target_id === eqTarget) &&
                (!eqDate || ex.exception_date === eqDate)
              )
          );
          sendJson(res, 204, {});
          return;
        }
      }

      if (table === 'notification_preferences') {
        if (req.method === 'GET') {
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const rows = db.notification_preferences.filter(
            (p) => p.user_id === uid && (!eqUser || p.user_id === eqUser)
          );
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (body.user_id !== uid) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "notification_preferences"' });
            return;
          }
          const idx = db.notification_preferences.findIndex((p) => p.user_id === uid);
          const row = {
            ...(idx >= 0 ? db.notification_preferences[idx] : {}),
            ...body,
            user_id: uid,
            updated_at: new Date().toISOString(),
          };
          if (idx >= 0) db.notification_preferences[idx] = row;
          else db.notification_preferences.push(row);
          sendJson(res, 200, [row]);
          return;
        }
      }

      if (table === 'notifications') {
        if (req.method === 'GET') {
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const rows = db.notifications
            .filter((n) => n.user_id === uid && (!eqUser || n.user_id === eqUser))
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
          sendJson(res, 200, rows);
          return;
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const items = Array.isArray(body) ? body : [body];
          const inserted = [];
          for (const item of items) {
            if (item.user_id !== uid || (item.household_id && !isHouseholdMember(item.household_id, uid))) {
              sendJson(res, 403, { message: 'new row violates row-level security policy for table "notifications"' });
              return;
            }
            const created = insertNotificationSafe(item);
            if (created) inserted.push(created);
          }
          sendJson(res, 201, inserted);
          return;
        }
        if (req.method === 'PATCH') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          const eqUser = url.searchParams.get('user_id')?.replace(/^eq\./, '');
          const isNullRead = url.searchParams.get('read_at') === 'is.null';
          const body = await readBody(req);
          const updated = [];
          for (const n of db.notifications) {
            if (n.user_id !== uid) continue;
            if (eqUser && n.user_id !== eqUser) continue;
            if (eqId && n.id !== eqId) continue;
            if (isNullRead && n.read_at !== null) continue;
            Object.assign(n, body);
            updated.push(n);
          }
          sendJson(res, 200, updated);
          return;
        }
      }
    }

    sendJson(res, 404, { message: 'Not found' });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        anonKey: ANON_KEY,
        seedUser,
        addHouseholdMember,
        db,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}
