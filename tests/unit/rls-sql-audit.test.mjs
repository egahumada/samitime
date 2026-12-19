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

test('Etapa 2 SQL defines shift_cycles and shift_exceptions with strict user_id RLS', () => {
  const sql2 = fs.readFileSync(path.join(ROOT, 'supabase/003_etapa2_shifts.sql'), 'utf8');
  const lower2 = sql2.toLowerCase();

  for (const tbl of ['public.shift_cycles', 'public.shift_exceptions']) {
    assert.ok(lower2.includes(`create table if not exists ${tbl}`), `Missing table ${tbl}`);
    assert.ok(lower2.includes(`alter table ${tbl} enable row level security`), `RLS not enabled on ${tbl}`);
  }
  assert.match(lower2, /revoke all on public\.shift_cycles, public\.shift_exceptions from anon/);
  assert.match(lower2, /user_id = auth\.uid\(\)/);
  assert.equal(/using\s*\(\s*true\s*\)/i.test(sql2), false);

  const rlsTest2 = fs.readFileSync(path.join(ROOT, 'supabase/004_etapa2_shifts_rls_test.sql'), 'utf8');
  assert.match(rlsTest2, /shift_cycles/);
  assert.match(rlsTest2, /shift_exceptions/);
  assert.match(rlsTest2, /rollback;/i);
});

test('Etapa 4 SQL defines visits, visit_versions, visit_events with immutability and strict RLS', () => {
  const sql4 = fs.readFileSync(path.join(ROOT, 'supabase/005_etapa4_visits.sql'), 'utf8');
  const lower4 = sql4.toLowerCase();

  for (const tbl of ['public.visits', 'public.visit_versions', 'public.visit_events']) {
    assert.ok(lower4.includes(`create table if not exists ${tbl}`), `Missing table ${tbl}`);
    assert.ok(lower4.includes(`alter table ${tbl} enable row level security`), `RLS not enabled on ${tbl}`);
  }
  assert.match(lower4, /revoke all on public\.visits, public\.visit_versions, public\.visit_events from anon/);
  assert.equal(/grant .*delete.* on public\.visits/i.test(sql4), false, 'DELETE must not be granted on visits');
  assert.match(lower4, /enforce_visit_integrity/);
  assert.match(lower4, /is_household_member/);

  const rlsTest4 = fs.readFileSync(path.join(ROOT, 'supabase/006_etapa4_visits_rls_test.sql'), 'utf8');
  assert.match(rlsTest4, /public\.visits/);
  assert.match(rlsTest4, /rollback;/i);
});

test('Etapa 5 SQL defines schools, school_pickups, sports_activities, activity_exceptions with RLS', () => {
  const sql5 = fs.readFileSync(path.join(ROOT, 'supabase/007_etapa5_school_sports.sql'), 'utf8');
  const lower5 = sql5.toLowerCase();

  for (const tbl of [
    'public.schools',
    'public.school_pickups',
    'public.sports_activities',
    'public.activity_exceptions',
  ]) {
    assert.ok(lower5.includes(`create table if not exists ${tbl}`), `Missing table ${tbl}`);
    assert.ok(lower5.includes(`alter table ${tbl} enable row level security`), `RLS not enabled on ${tbl}`);
  }
  assert.match(lower5, /revoke all on public\.schools, public\.school_pickups, public\.sports_activities, public\.activity_exceptions from anon/);
  assert.match(lower5, /enforce_activity_household_integrity/);
  assert.match(lower5, /is_household_member/);

  const rlsTest5 = fs.readFileSync(path.join(ROOT, 'supabase/008_etapa5_rls_test.sql'), 'utf8');
  assert.match(rlsTest5, /public\.schools/);
  assert.match(rlsTest5, /public\.sports_activities/);
  assert.match(rlsTest5, /rollback;/i);
});

test('Etapa 6 SQL defines hashed invitations, member revocation, mode switching, and shift privacy RPCs', () => {
  const sql6 = fs.readFileSync(path.join(ROOT, 'supabase/009_etapa6_shared_mode.sql'), 'utf8');
  const lower6 = sql6.toLowerCase();

  assert.match(lower6, /create_household_invitation/);
  assert.match(lower6, /lookup_household_invitation/);
  assert.match(lower6, /respond_household_invitation/);
  assert.match(lower6, /revoke_household_member/);
  assert.match(lower6, /switch_to_individual_mode/);
  assert.match(lower6, /get_household_availability_summary/);
  assert.match(lower6, /digest\(.*'sha256'\)/);
  assert.match(lower6, /shift_sharing_mode/);
  assert.match(lower6, /'rejected'/);

  const rlsTest6 = fs.readFileSync(path.join(ROOT, 'supabase/010_etapa6_rls_test.sql'), 'utf8');
  assert.match(rlsTest6, /respond_household_invitation/);
  assert.match(rlsTest6, /switch_to_individual_mode/);
  assert.match(rlsTest6, /rollback;/i);
});

test('Etapa 7 SQL defines notifications and notification_preferences with strict user_id RLS and deduplication', () => {
  const sql7 = fs.readFileSync(path.join(ROOT, 'supabase/011_etapa7_notifications.sql'), 'utf8');
  const lower7 = sql7.toLowerCase();

  for (const tbl of ['public.notification_preferences', 'public.notifications']) {
    assert.ok(lower7.includes(`create table if not exists ${tbl}`), `Missing table ${tbl}`);
    assert.ok(lower7.includes(`alter table ${tbl} enable row level security`), `RLS not enabled on ${tbl}`);
  }
  assert.match(lower7, /revoke all on public\.notification_preferences, public\.notifications from anon/);
  assert.match(lower7, /unique \(user_id, dedupe_key\)/);
  assert.match(lower7, /notify_household_on_visit_event/);
  assert.match(lower7, /is_notification_category_enabled/);
  assert.equal(/using\s*\(\s*true\s*\)/i.test(sql7), false);
  assert.equal(/with\s+check\s*\(\s*true\s*\)/i.test(sql7), false);

  const rlsTest7 = fs.readFileSync(path.join(ROOT, 'supabase/012_etapa7_rls_test.sql'), 'utf8');
  assert.match(rlsTest7, /public\.notifications/);
  assert.match(rlsTest7, /public\.notification_preferences/);
  assert.match(rlsTest7, /rollback;/i);
});

test('Pre-Stage 8 SQL defines protected is_household_owner, member restrictions, and strict RLS', () => {
  const sql8 = fs.readFileSync(path.join(ROOT, 'supabase/013_pre_etapa8_roles_rls.sql'), 'utf8');
  const lower8 = sql8.toLowerCase();

  assert.match(lower8, /is_household_owner/);
  assert.match(lower8, /can_manage_personal_shifts/);
  assert.match(lower8, /enforce_visit_integrity/);
  assert.match(lower8, /enforce_visit_child_permissions/);
  assert.match(lower8, /enforce_activity_household_integrity/);
  assert.match(lower8, /schools_insert_owner/);
  assert.match(lower8, /sports_activities_insert_owner/);
  assert.equal(/using\s*\(\s*true\s*\)/i.test(sql8), false);

  const rlsTest8 = fs.readFileSync(path.join(ROOT, 'supabase/014_pre_etapa8_roles_rls_test.sql'), 'utf8');
  assert.match(rlsTest8, /egahumada@gmail\.com/);
  assert.match(rlsTest8, /rollback;/i);
});

test('Migration 019 allows Owner and active Member to manage shared school and sports activities', () => {
  const sql19 = fs.readFileSync(path.join(ROOT, 'supabase/019_activities_shared_member_access.sql'), 'utf8');
  const lower19 = sql19.toLowerCase();

  assert.match(lower19, /school_work/);
  assert.match(lower19, /parent_meeting/);
  assert.match(lower19, /study/);
  assert.match(lower19, /is_household_member/);
  assert.match(lower19, /sports_activities_insert_member/);
  assert.match(lower19, /schools_insert_member/);
  assert.equal(/using\s*\(\s*true\s*\)/i.test(sql19), false);
});

test('Migration 020 supports manual monthly shifts and keeps unassigned future months blank in shared RPCs', () => {
  const sql20 = fs.readFileSync(path.join(ROOT, 'supabase/020_monthly_manual_shifts.sql'), 'utf8');
  const lower20 = sql20.toLowerCase();

  assert.match(lower20, /manual mes a mes/);
  assert.match(lower20, /get_household_shared_calendar_shifts/);
  assert.match(lower20, /get_household_availability_summary/);
  assert.match(lower20, /set search_path = public/);
  assert.match(lower20, /revoke all on function public\.get_household_shared_calendar_shifts\(uuid, date, date\) from anon/);
  assert.equal(/using\s*\(\s*true\s*\)/i.test(sql20), false);
});
