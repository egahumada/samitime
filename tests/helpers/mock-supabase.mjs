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
  };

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
        db,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}
