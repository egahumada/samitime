-- ============================================================================
-- SAMITIME — PRUEBA DE AISLAMIENTO RLS ENTRE FAMILIAS / HOGARES
-- Ejecutar en Supabase SQL Editor dentro de una transacción con ROLLBACK al final
-- para verificar que Familia A no puede ver ni alterar datos de Familia B.
-- ============================================================================

begin;

do $$
declare
  v_user_a uuid := '11111111-1111-4111-8111-111111111111';
  v_user_b uuid := '22222222-2222-4222-8222-222222222222';
  v_hh_a uuid;
  v_hh_b uuid;
  v_count int;
begin
  -- Crear usuarios simulados en auth.users (dispara handle_new_user)
  insert into auth.users (id, email, raw_user_meta_data, aud, role)
  values
    (v_user_a, 'familia.a@samitime.test', '{"full_name":"Usuario A"}'::jsonb, 'authenticated', 'authenticated'),
    (v_user_b, 'familia.b@samitime.test', '{"full_name":"Usuario B"}'::jsonb, 'authenticated', 'authenticated');

  select default_household_id into v_hh_a from public.profiles where id = v_user_a;
  select default_household_id into v_hh_b from public.profiles where id = v_user_b;

  if v_hh_a is null or v_hh_b is null then
    raise exception 'Fallo en trigger handle_new_user: no se crearon hogares personales.';
  end if;

  -- Simular sesión autenticada como Usuario A
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'email', 'familia.a@samitime.test', 'role', 'authenticated')::text, true);

  -- 1) Usuario A NO debe ver el hogar de Usuario B
  select count(*) into v_count from public.households where id = v_hh_b;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo leer hogar de Usuario B.';
  end if;

  -- 2) Usuario A NO debe ver el perfil de Usuario B
  select count(*) into v_count from public.profiles where id = v_user_b;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo leer perfil de Usuario B.';
  end if;

  -- 3) Usuario A NO debe ver miembros ni logs de auditoría de Usuario B
  select count(*) into v_count from public.household_members where household_id = v_hh_b;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo leer miembros de Familia B.';
  end if;

  select count(*) into v_count from public.audit_logs where household_id = v_hh_b;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo leer audit_logs de Familia B.';
  end if;

  -- 4) Usuario A NO debe poder actualizar el hogar de Usuario B
  update public.households set name = 'Hackeado' where id = v_hh_b;
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario A pudo modificar hogar de Familia B.';
  end if;

  -- 5) Usuario A SÍ debe poder ver su propio hogar
  select count(*) into v_count from public.households where id = v_hh_a;
  if v_count <> 1 then
    raise exception 'FALLO RLS: Usuario A no pudo leer su propio hogar.';
  end if;

  raise notice 'OK: Aislamiento RLS verificado correctamente entre Familia A y Familia B.';
end $$;

rollback;
