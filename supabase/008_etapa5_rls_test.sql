-- ============================================================================
-- SAMITIME — PRUEBA DE AISLAMIENTO RLS ETAPA 5 (COLEGIO, RETIROS Y FÚTBOL)
-- Ejecutar en Supabase SQL Editor dentro de una transacción con ROLLBACK al final.
-- ============================================================================

begin;

do $$
declare
  v_user_a uuid := '88888888-8888-4888-8888-888888888888';
  v_user_b uuid := '99999999-9999-4999-8999-999999999999';
  v_hh_a uuid;
  v_hh_b uuid;
  v_count int;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role)
  values
    (v_user_a, 'colegio.a@samitime.test', '{"full_name":"Familia A"}'::jsonb, 'authenticated', 'authenticated'),
    (v_user_b, 'colegio.b@samitime.test', '{"full_name":"Familia B"}'::jsonb, 'authenticated', 'authenticated');

  select default_household_id into v_hh_a from public.profiles where id = v_user_a;
  select default_household_id into v_hh_b from public.profiles where id = v_user_b;

  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_a::text, 'email', 'colegio.a@samitime.test', 'role', 'authenticated')::text,
    true
  );

  insert into public.schools (household_id, created_by, name, address, weekly_schedule)
  values (v_hh_a, v_user_a, 'Colegio A', 'Calle 1', '[{"weekday":1,"enabled":true,"entryTime":"08:00","exitTime":"15:30"}]'::jsonb);

  insert into public.sports_activities (
    household_id, created_by, activity_type, title, activity_date, start_time, end_time, location, is_recurring, recurrence_weekday
  ) values (
    v_hh_a, v_user_a, 'training', 'Entrenamiento Viernes', '2026-12-18', '17:30', '19:00', 'Cancha Sur', true, 5
  );

  -- Cambiar sesión a Usuario B (hogar B)
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user_b::text, 'email', 'colegio.b@samitime.test', 'role', 'authenticated')::text,
    true
  );

  select count(*) into v_count from public.schools where household_id = v_hh_a;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario B pudo leer colegio de Hogar A.';
  end if;

  select count(*) into v_count from public.sports_activities where household_id = v_hh_a;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario B pudo leer actividades deportivas de Hogar A.';
  end if;

  raise notice 'OK: Aislamiento RLS Etapa 5 verificado correctamente.';
end $$;

rollback;
