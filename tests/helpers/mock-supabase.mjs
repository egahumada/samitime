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
    shift_exceptions: [],
    visits: [],
    visit_versions: [],
    visit_events: [],
    schools: [],
    school_pickups: [],
    sports_activities: [],
    activity_exceptions: [],
  };

  function addHouseholdMember(householdId, userId, role = 'member') {
    db.household_members.push({
      id: crypto.randomUUID(),
      household_id: householdId,
      user_id: userId,
      role,
      status: 'active',
    });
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
          const rows = db.household_members.filter(
            (m) => (m.user_id === uid || isHouseholdMember(m.household_id, uid)) && (!eqHh || m.household_id === eqHh)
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
          if (body.user_id !== uid) {
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "shift_cycles"' });
            return;
          }
          const row = {
            id: crypto.randomUUID(),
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
          const body = await readBody(req);
          const target = db.shift_cycles.find((c) => c.id === eqId && c.user_id === uid);
          if (!target) {
            sendJson(res, 200, []);
            return;
          }
          Object.assign(target, body, { updated_at: new Date().toISOString() });
          sendJson(res, 200, [target]);
          return;
        }
        if (req.method === 'DELETE') {
          const eqId = url.searchParams.get('id')?.replace(/^eq\./, '');
          db.shift_cycles = db.shift_cycles.filter((c) => !(c.id === eqId && c.user_id === uid));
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
          if (body.user_id !== uid || !ownsCycle) {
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
          if (target.status === 'confirmed' && body.status === 'confirmed') {
            if (
              (body.visit_date && body.visit_date !== target.visit_date) ||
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
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
          db.visit_events.push(row);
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
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "schools"' });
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
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "school_pickups"' });
            return;
          }
          const row = {
            id: crypto.randomUUID(),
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
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "sports_activities"' });
            return;
          }
          const row = {
            id: crypto.randomUUID(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...body,
          };
          db.sports_activities.push(row);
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
            sendJson(res, 403, { message: 'new row violates row-level security policy for table "activity_exceptions"' });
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
