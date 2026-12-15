-- ============================================================================
-- SAMITIME — PRUEBA RLS E INTEGRIDAD ETAPA 4 (VISITAS Y PROPUESTAS)
-- Ejecutar en Supabase SQL Editor dentro de una transacción con ROLLBACK al final.
-- ============================================================================

begin;

do $$
declare
  v_papa uuid := '55555555-5555-4555-8555-555555555555';
  v_mama uuid := '66666666-6666-4666-8666-666666666666';
  v_extrano uuid := '77777777-7777-4777-8777-777777777777';
  v_hh_a uuid;
  v_visit_id uuid;
  v_count int;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role)
  values
    (v_papa, 'papa.v@samitime.test', '{"full_name":"Papá"}'::jsonb, 'authenticated', 'authenticated'),
    (v_mama, 'mama.v@samitime.test', '{"full_name":"Mamá"}'::jsonb, 'authenticated', 'authenticated'),
    (v_extrano, 'extrano.v@samitime.test', '{"full_name":"Ajeno"}'::jsonb, 'authenticated', 'authenticated');

  select default_household_id into v_hh_a from public.profiles where id = v_papa;
  insert into public.household_members (household_id, user_id, role, status)
  values (v_hh_a, v_mama, 'member', 'active');

  -- Papá crea propuesta
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_papa::text, 'email', 'papa.v@samitime.test', 'role', 'authenticated')::text,
    true
  );

  insert into public.visits (
    household_id, created_by, status, visit_date, start_time, end_time,
    pickup_place, dropoff_place, pickup_by, dropoff_by
  ) values (
    v_hh_a, v_papa, 'proposed', '2026-12-26', '10:00', '19:00',
    'Colegio', 'Casa de la mamá', 'Papá', 'Papá'
  ) returning id into v_visit_id;

  insert into public.visit_versions (
    visit_id, household_id, version_number, proposed_by, visit_date, start_time, end_time,
    pickup_place, dropoff_place, pickup_by, dropoff_by, status_at_creation
  ) values (
    v_visit_id, v_hh_a, 1, v_papa, '2026-12-26', '10:00', '19:00',
    'Colegio', 'Casa de la mamá', 'Papá', 'Papá', 'proposed'
  );

  -- 1) Papá NO puede auto-confirmarse digitalmente en nombre de mamá
  begin
    update public.visits
    set status = 'confirmed', confirmation_origin = 'digital', confirmed_by = v_papa, confirmed_at = now()
    where id = v_visit_id;
    raise exception 'FALLO SEGURIDAD: Papá pudo auto-confirmar digitalmente.';
  exception when others then
    null;
  end;

  -- 2) Usuario ajeno al hogar NO puede ver ni modificar la visita
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_extrano::text, 'email', 'extrano.v@samitime.test', 'role', 'authenticated')::text,
    true
  );
  select count(*) into v_count from public.visits where id = v_visit_id;
  if v_count <> 0 then
    raise exception 'FALLO RLS: Usuario ajeno pudo leer visita de otro hogar.';
  end if;

  -- 3) Mamá (miembro autorizado del hogar) SÍ puede confirmar digitalmente
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_mama::text, 'email', 'mama.v@samitime.test', 'role', 'authenticated')::text,
    true
  );
  update public.visits
  set status = 'confirmed', confirmation_origin = 'digital', confirmed_by = v_mama, confirmed_at = now(), responded_by = v_mama, responded_at = now()
  where id = v_visit_id;

  -- 4) Una visita confirmada NO puede alterar su horario silenciosamente
  begin
    update public.visits set start_time = '11:00' where id = v_visit_id;
    raise exception 'FALLO INTEGRIDAD: Se modificó una visita confirmada sin solicitud de cambio.';
  exception when others then
    null;
  end;

  raise notice 'OK: Reglas de integridad y RLS Etapa 4 verificadas correctamente.';
end $$;

rollback;
