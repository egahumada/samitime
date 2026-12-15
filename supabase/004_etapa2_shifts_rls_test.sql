-- ============================================================================
-- SAMITIME — PRUEBA DE AISLAMIENTO RLS ETAPA 2 (TURNOS Y EXCEPCIONES)
-- Ejecutar en Supabase SQL Editor dentro de una transacción con ROLLBACK al final.
-- ============================================================================

begin;

do $$
declare
  v_user_a uuid := '33333333-3333-4333-8333-333333333333';
  v_user_b uuid := '44444444-4444-4444-8444-444444444444';
  v_hh_shared uuid;
  v_cycle_b uuid;
  v_count int;
  v_pattern jsonb := '[
    {"dayIndex":1,"shiftType":"morning","label":"Mañana","startTime":"07:00","endTime":"15:00"},
    {"dayIndex":2,"shiftType":"morning","label":"Mañana","startTime":"07:00","endTime":"15:00"},
    {"dayIndex":3,"shiftType":"afternoon","label":"Tarde","startTime":"15:00","endTime":"23:00"},
    {"dayIndex":4,"shiftType":"afternoon","label":"Tarde","startTime":"15:00","endTime":"23:00"},
    {"dayIndex":5,"shiftType":"night","label":"Noche","startTime":"23:00","endTime":"07:00"},
    {"dayIndex":6,"shiftType":"night","label":"Noche","startTime":"23:00","endTime":"07:00"}
  ]'::jsonb;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role)
  values
    (v_user_a, 'turno.a@samitime.test', '{"full_name":"Usuario A"}'::jsonb, 'authenticated', 'authenticated'),
    (v_user_b, 'turno.b@samitime.test', '{"full_name":"Usuario B"}'::jsonb, 'authenticated', 'authenticated');

  -- Incluso compartiendo un mismo hogar, Usuario A no debe ver horarios privados de Usuario B
  select default_household_id into v_hh_shared from public.profiles where id = v_user_b;
  insert into public.household_members (household_id, user_id, role, status)
  values (v_hh_shared, v_user_a, 'member', 'active');

  insert into public.shift_cycles (user_id, household_id, start_date, pattern_days)
  values (v_user_b, v_hh_shared, '2026-12-15', v_pattern)
  returning id into v_cycle_b;

  insert into public.shift_exceptions (user_id, cycle_id, exception_date, kind, shift_type, notes)
  values (v_user_b, v_cycle_b, '2026-12-18', 'vacation', 'off', 'Privado B');

  -- Simular sesión como Usuario A
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_a::text, 'email', 'turno.a@samitime.test', 'role', 'authenticated')::text,
    true
  );

  select count(*) into v_count from public.shift_cycles where user_id = v_user_b;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo leer el ciclo de Usuario B.';
  end if;

  select count(*) into v_count from public.shift_exceptions where user_id = v_user_b;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo leer excepciones de Usuario B.';
  end if;

  update public.shift_cycles set name = 'Modificado' where id = v_cycle_b;
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo modificar ciclo de Usuario B.';
  end if;

  delete from public.shift_exceptions where cycle_id = v_cycle_b;
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo eliminar excepciones de Usuario B.';
  end if;

  raise notice 'OK: Aislamiento RLS Etapa 2 verificado correctamente.';
end $$;

rollback;
