import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearSupabaseConfig,
  getSupabaseConfig,
  saveSupabaseConfig,
  validateSupabaseConfig,
} from '../../src/config.js';
import {
  clearStoredSession,
  readStoredSession,
  restoreValidSession,
  saveSession,
  sendPasswordRecovery,
  signInWithPassword,
  signOut,
  signUp,
  translateAuthError,
} from '../../src/services/supabase-auth.js';
import {
  ensureIndividualWorkspace,
  getMyHouseholds,
  testSupabaseConnection,
} from '../../src/services/supabase-db.js';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

globalThis.localStorage = createMemoryStorage();
globalThis.sessionStorage = createMemoryStorage();

test('Config validation rejects service_role keys and enforces HTTPS outside localhost', () => {
  const serviceRoleJwt =
    'eyJhbGciOiJIUzI1NiJ9.' +
    Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url') +
    '.sig';

  const resRole = validateSupabaseConfig({
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: serviceRoleJwt,
  });
  assert.equal(resRole.valid, false);
  assert.match(resRole.reason, /service_role/i);

  const resSecret = validateSupabaseConfig({
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'sb_secret_example123',
  });
  assert.equal(resSecret.valid, false);
  assert.match(resSecret.reason, /sb_secret_/i);

  const resHttp = validateSupabaseConfig({
    supabaseUrl: 'http://example.com',
    supabaseAnonKey: 'anon-key',
  });
  assert.equal(resHttp.valid, false);
  assert.match(resHttp.reason, /HTTPS/i);
});

test('Auth lifecycle: login, session persistence, recovery, signOut, and RLS isolation', async () => {
  localStorage.clear();
  sessionStorage.clear();

  const mock = await createMockSupabaseServer();
  const userA = mock.seedUser({
    email: 'familia.a@samitime.test',
    password: 'Password123!',
    fullName: 'Camila A',
    householdName: 'Hogar A',
  });
  const userB = mock.seedUser({
    email: 'familia.b@samitime.test',
    password: 'Password123!',
    fullName: 'Daniel B',
    householdName: 'Hogar B',
  });

  try {
    const cfg = saveSupabaseConfig({
      supabaseUrl: mock.url,
      supabaseAnonKey: mock.anonKey,
    });
    assert.equal(cfg.configured, true);

    // Connection check
    const health = await testSupabaseConnection({ config: cfg });
    assert.equal(health.ok, true);

    // Invalid login
    await assert.rejects(
      () =>
        signInWithPassword({
          email: 'familia.a@samitime.test',
          password: 'wrong-password',
          config: cfg,
        }),
      /incorrectos/i
    );

    // Valid login + persistence in localStorage
    const sessionA = await signInWithPassword({
      email: 'familia.a@samitime.test',
      password: 'Password123!',
      remember: true,
      config: cfg,
    });
    assert.ok(sessionA.access_token);
    assert.equal(readStoredSession().user.email, 'familia.a@samitime.test');

    // Restore valid session
    const restored = await restoreValidSession({ config: cfg });
    assert.equal(restored.user.id, userA.userId);

    // Auto-refresh when near expiration
    saveSession(
      { ...sessionA, expires_at: Math.floor(Date.now() / 1000) + 10 },
      { remember: true, supabaseUrl: cfg.supabaseUrl }
    );
    const refreshed = await restoreValidSession({ config: cfg });
    assert.ok(refreshed.access_token);
    assert.ok(refreshed.expires_at > Math.floor(Date.now() / 1000) + 1000);

    // Individual workspace + RLS isolation: User A only sees Hogar A, never Hogar B
    const workspaceA = await ensureIndividualWorkspace(refreshed, { config: cfg });
    assert.equal(workspaceA.households.length, 1);
    assert.equal(workspaceA.households[0].id, userA.householdId);
    assert.notEqual(workspaceA.households[0].id, userB.householdId);

    // Direct query attempting to read User B's profile or household returns empty under RLS
    const hhRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/households?id=eq.${userB.householdId}`,
      {
        headers: {
          apikey: cfg.anonKey || cfg.supabaseAnonKey,
          Authorization: `Bearer ${refreshed.access_token}`,
        },
      }
    );
    const hhRows = await hhRes.json();
    assert.deepEqual(hhRows, []);

    const profRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/profiles?id=eq.${userB.userId}`,
      {
        headers: {
          apikey: cfg.supabaseAnonKey,
          Authorization: `Bearer ${refreshed.access_token}`,
        },
      }
    );
    const profRows = await profRes.json();
    assert.deepEqual(profRows, []);

    // Password recovery endpoint
    const recOk = await sendPasswordRecovery({
      email: 'familia.a@samitime.test',
      redirectTo: 'http://127.0.0.1:4173',
      config: cfg,
    });
    assert.equal(recOk, true);

    // Sign out clears stored session and revokes token
    await signOut({ session: refreshed, config: cfg });
    assert.equal(readStoredSession(), null);

    // Revoked token can no longer read households
    await assert.rejects(() => getMyHouseholds(refreshed, { config: cfg }));

    // SignUp creates user in individual mode
    const created = await signUp({
      email: 'nuevo@samitime.test',
      password: 'Password123!',
      fullName: 'Sofía Nueva',
      config: cfg,
    });
    assert.ok(created.session);
    const newWs = await ensureIndividualWorkspace(created.session, { config: cfg });
    assert.equal(newWs.profile.active_mode, 'individual');
    assert.equal(newWs.households.length, 1);

    // Error translation
    assert.match(translateAuthError('Invalid login credentials'), /incorrectos/i);
    assert.match(translateAuthError('User already registered'), /ya existe/i);
    assert.match(translateAuthError('otp_expired'), /expiró/i);
  } finally {
    clearStoredSession();
    clearSupabaseConfig();
    await mock.close();
  }
});
