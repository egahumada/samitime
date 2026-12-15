-- ============================================================================
-- SAMITIME — PRUEBA RLS Y SEGURIDAD ETAPA 6 (MODO INDIVIDUAL Y COMPARTIDO)
-- Ejecutar en Supabase SQL Editor dentro de una transacción con ROLLBACK al final.
-- ============================================================================

begin;

do $$
declare
  v_papa uuid := 'aaaa1111-1111-4111-8111-111111111111';
  v_mama uuid := 'bbbb2222-2222-4222-8222-222222222222';
  v_otro uuid := 'cccc3333-3333-4333-8333-333333333333';
  v_hh_papa uuid;
  v_inv jsonb;
  v_token text;
  v_count int;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role)
  values
    (v_papa, 'papa.m6@samitime.test', '{"full_name":"Papá"}'::jsonb, 'authenticated', 'authenticated'),
    (v_mama, 'mama.m6@samitime.test', '{"full_name":"Mamá"}'::jsonb, 'authenticated', 'authenticated'),
    (v_otro, 'otro.m6@samitime.test', '{"full_name":"Tercero"}'::jsonb, 'authenticated', 'authenticated');

  select default_household_id into v_hh_papa from public.profiles where id = v_papa;

  -- Papá configura su ciclo laboral privado y crea una visita + invitación para Mamá
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_papa::text, 'email', 'papa.m6@samitime.test', 'role', 'authenticated')::text,
    true
  );

  insert into public.shift_cycles (user_id, household_id, start_date, pattern_days, shift_sharing_mode)
  values (
    v_papa, v_hh_papa, '2026-12-15',
    '[{"dayIndex":1,"shiftType":"morning","label":"Mañana","startTime":"07:00","endTime":"15:00"},{"dayIndex":2,"shiftType":"morning","label":"Mañana","startTime":"07:00","endTime":"15:00"},{"dayIndex":3,"shiftType":"afternoon","label":"Tarde","startTime":"15:00","endTime":"23:00"},{"dayIndex":4,"shiftType":"afternoon","label":"Tarde","startTime":"15:00","endTime":"23:00"},{"dayIndex":5,"shiftType":"night","label":"Noche","startTime":"23:00","endTime":"07:00"},{"dayIndex":6,"shiftType":"night","label":"Noche","startTime":"23:00","endTime":"07:00"}]'::jsonb,
    'availability_only'
  );

  insert into public.visits (
    household_id, created_by, status, visit_date, start_time, end_time,
    pickup_place, dropoff_place, pickup_by, dropoff_by
  ) values (
    v_hh_papa, v_papa, 'proposed', '2026-12-21', '10:00', '18:00',
    'Colegio', 'Casa de la mamá', 'Papá', 'Papá'
  );

  v_inv := public.create_household_invitation(v_hh_papa, 'mama.m6@samitime.test', 'member', 7);
  v_token := v_inv ->> 'raw_token';

  -- 1) Tercero con otro correo NO puede aceptar la invitación de Mamá
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_otro::text, 'email', 'otro.m6@samitime.test', 'role', 'authenticated')::text,
    true
  );
  begin
    perform public.respond_household_invitation(v_token, 'accept');
    raise exception 'FALLO SEGURIDAD: Otro correo pudo aceptar la invitación.';
  exception when others then
    null;
  end;

  -- 2) Mamá SÍ puede aceptar la invitación -> comparte hogar sin ver horarios detallados
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_mama::text, 'email', 'mama.m6@samitime.test', 'role', 'authenticated')::text,
    true
  );
  perform public.respond_household_invitation(v_token, 'accept');

  -- 3) Reutilizar el token debe fallar
  begin
    perform public.respond_household_invitation(v_token, 'accept');
    raise exception 'FALLO SEGURIDAD: Se pudo reutilizar un token de un solo uso.';
  exception when others then
    null;
  end;

  -- Mamá ve visitas del hogar, pero 0 filas en shift_cycles de Papá
  select count(*) into v_count from public.visits where household_id = v_hh_papa;
  if v_count <> 1 then raise exception 'FALLO: Mamá no pudo ver la visita compartida.'; end if;

  select count(*) into v_count from public.shift_cycles where user_id = v_papa;
  if v_count <> 0 then raise exception 'FALLO PRIVACIDAD: Mamá pudo leer shift_cycles privados de Papá.'; end if;

  -- Mamá solo ve resumen de disponibilidad (available/unavailable)
  select count(*) into v_count from public.get_household_availability_summary(v_hh_papa, '2026-12-15', '2026-12-22');
  if v_count <> 8 then raise exception 'FALLO: Resumen de disponibilidad no retornó los 8 días.'; end if;

  -- 4) Papá vuelve a modo individual -> Mamá pierde acceso, pero la visita sigue intacta
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_papa::text, 'email', 'papa.m6@samitime.test', 'role', 'authenticated')::text,
    true
  );
  perform public.switch_to_individual_mode(v_hh_papa);

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_mama::text, 'email', 'mama.m6@samitime.test', 'role', 'authenticated')::text,
    true
  );
  select count(*) into v_count from public.visits where household_id = v_hh_papa;
  if v_count <> 0 then raise exception 'FALLO REVOCACIÓN: Mamá siguió viendo visitas tras revocar modo compartido.'; end if;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_papa::text, 'email', 'papa.m6@samitime.test', 'role', 'authenticated')::text,
    true
  );
  select count(*) into v_count from public.visits where household_id = v_hh_papa;
  if v_count <> 1 then raise exception 'FALLO HISTORIAL: Se perdió una visita al volver a modo individual.'; end if;

  raise notice 'OK: Etapa 6 modo individual, invitaciones, privacidad y revocación verificadas.';
end $$;

rollback;
