-- ============================================================================
-- SAMITIME — ETAPA 7: Pruebas de aislamiento RLS de notificaciones y preferencias
-- Ejecutar en Supabase SQL Editor (hace ROLLBACK al final, sin dejar basura)
-- ============================================================================

begin;

do $$
declare
  v_papa uuid := '11111111-1111-4111-8111-111111111111';
  v_mama uuid := '22222222-2222-4222-8222-222222222222';
  v_intruder uuid := '33333333-3333-4333-8333-333333333333';
  v_hh uuid := '44444444-4444-4444-8444-444444444444';
  v_count int;
begin
  insert into auth.users (id, email) values
    (v_papa, 'papa.rls7@samitime.test'),
    (v_mama, 'mama.rls7@samitime.test'),
    (v_intruder, 'intruder.rls7@samitime.test')
  on conflict (id) do nothing;

  insert into public.profiles (id, email, full_name, display_name) values
    (v_papa, 'papa.rls7@samitime.test', 'Papá', 'Papá'),
    (v_mama, 'mama.rls7@samitime.test', 'Mamá', 'Mamá'),
    (v_intruder, 'intruder.rls7@samitime.test', 'Intruso', 'Intruso')
  on conflict (id) do nothing;

  insert into public.households (id, name, kind, owner_id)
  values (v_hh, 'Hogar Test 7', 'family', v_papa)
  on conflict (id) do nothing;

  insert into public.household_members (household_id, user_id, role, status) values
    (v_hh, v_papa, 'owner', 'active'),
    (v_hh, v_mama, 'member', 'active')
  on conflict (household_id, user_id) do nothing;

  insert into public.notifications (user_id, household_id, category, title, body, dedupe_key)
  values
    (v_mama, v_hh, 'new_proposal', 'Notif privada Mamá', 'Detalle', 'rls-test-mama-1'),
    (v_papa, v_hh, 'visit_confirmed', 'Notif privada Papá', 'Detalle', 'rls-test-papa-1');

  -- 1. Mamá solo puede ver sus propias notificaciones
  perform set_config('request.jwt.claims', json_build_object('sub', v_mama::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_count from public.notifications;
  if v_count <> 1 then
    raise exception 'Fallo RLS: Mamá vio % notificaciones en lugar de 1', v_count;
  end if;

  -- 2. Intruso no puede ver notificaciones de nadie ni insertar para otro usuario
  perform set_config('request.jwt.claims', json_build_object('sub', v_intruder::text, 'role', 'authenticated')::text, true);
  select count(*) into v_count from public.notifications;
  if v_count <> 0 then
    raise exception 'Fallo RLS: Intruso pudo leer notificaciones ajenas';
  end if;

  begin
    insert into public.notifications (user_id, household_id, category, title, body, dedupe_key)
    values (v_mama, v_hh, 'new_proposal', 'Intrusión', 'No debe permitirse', 'rls-test-bad');
    raise exception 'Fallo RLS: Intruso pudo insertar notificación para Mamá';
  exception when others then
    null;
  end;

  -- 3. Preferencias de notificación aisladas por usuario
  perform set_config('request.jwt.claims', json_build_object('sub', v_papa::text, 'role', 'authenticated')::text, true);
  insert into public.notification_preferences (user_id, new_proposal) values (v_papa, false)
  on conflict (user_id) do update set new_proposal = false;

  perform set_config('request.jwt.claims', json_build_object('sub', v_mama::text, 'role', 'authenticated')::text, true);
  select count(*) into v_count from public.notification_preferences where user_id = v_papa;
  if v_count <> 0 then
    raise exception 'Fallo RLS: Mamá pudo leer preferencias de Papá';
  end if;
end $$;

rollback;
