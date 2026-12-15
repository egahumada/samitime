import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

test('Supabase schema defines required tables, relationships, and strict RLS isolation', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase/001_etapa1_foundation.sql'), 'utf8');
  const lower = sql.toLowerCase();

  const requiredTables = [
    'public.profiles',
    'public.households',
    'public.household_members',
    'public.invitations',
    'public.audit_logs',
  ];

  for (const tbl of requiredTables) {
    assert.ok(lower.includes(`create table if not exists ${tbl}`), `Missing table ${tbl}`);
    assert.ok(
      lower.includes(`alter table ${tbl} enable row level security`),
      `RLS not enabled on ${tbl}`
    );
  }

  // Ensure anon cannot read/write any table directly
  assert.match(lower, /revoke all on .* from anon/);

  // Ensure SECURITY DEFINER functions set search_path = public
  const secDefBlocks = lower.split('security definer');
  assert.ok(secDefBlocks.length >= 4, 'Expected SECURITY DEFINER helper and trigger functions');
  for (let i = 1; i < secDefBlocks.length; i++) {
    const snippet = secDefBlocks[i].slice(0, 120);
    assert.ok(snippet.includes('set search_path = public'), 'SECURITY DEFINER must lock search_path');
  }

  // Ensure no permissive USING (true) or WITH CHECK (true)
  assert.equal(/using\s*\(\s*true\s*\)/i.test(sql), false, 'Must not contain permissive USING (true)');
  assert.equal(/with\s+check\s*\(\s*true\s*\)/i.test(sql), false, 'Must not contain permissive WITH CHECK (true)');

  // Ensure audit_logs is immutable (no update/delete grant or policy)
  assert.equal(/for\s+(update|delete)\s+on\s+public\.audit_logs/i.test(sql), false);
  assert.equal(/on\s+public\.audit_logs\s+for\s+(update|delete)/i.test(sql), false);

  // Ensure individual mode auto-provisioning trigger exists
  assert.match(lower, /create trigger on_auth_user_created/);
  assert.match(lower, /'individual'/);

  // Ensure isolation test SQL exists and tests cross-household queries
  const rlsTestSql = fs.readFileSync(path.join(ROOT, 'supabase/002_rls_isolation_test.sql'), 'utf8');
  assert.match(rlsTestSql, /request\.jwt\.claims/);
  assert.match(rlsTestSql, /rollback;/i);
});
