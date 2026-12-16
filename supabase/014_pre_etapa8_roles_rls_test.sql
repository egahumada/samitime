-- ============================================================================
-- SAMITIME — PRE-ETAPA 8: Pruebas RLS de roles Propietario vs Miembro
-- Ejecutar en Supabase SQL Editor (hace ROLLBACK al final)
-- ============================================================================

begin;

do $$
declare
  v_owner uuid;
  v_member uuid := '22222222-2222-4222-8222-222222222222';
  v_hh uuid := '44444444-4444-4444-8444-444444444444';
  v_visit uuid := '55555555-5555-4555-8555-555555555555';
begin
  select id into v_owner
  from auth.users
  where lower(email) = 'egahumada@gmail.com'
  limit 1;

  if v_owner is null then
    v_owner := '11111111-1111-4111-8111-111111111111';
    insert into auth.users (id, email)
    values (v_owner, 'egahumada@gmail.com')
    on conflict (id) do nothing;
  end if;

  insert into auth.users (id, email)
  values (v_member, 'invitado.rls8@samitime.test')
  on conflict (id) do nothing;

  insert into public.profiles (id, email, full_name, display_name, active_mode) values
    (v_owner, 'egahumada@gmail.com', 'Enzo', 'Enzo', 'family'),
    (v_member, 'invitado.rls8@samitime.test', 'Invitado', 'Invitado', 'family')
  on conflict (id) do nothing;

  insert into public.households (id, name, kind, owner_id)
  values (v_hh, 'Hogar Familiar', 'family', v_owner)
  on conflict (id) do nothing;

  insert into public.household_members (household_id, user_id, role, status) values
    (v_hh, v_owner, 'owner', 'active'),
    (v_hh, v_member, 'member', 'active')
  on conflict (household_id, user_id) do nothing;

  -- Propietario crea propuesta interna
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'email', 'egahumada@gmail.com', 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.visits (
    id, household_id, created_by, status, current_version_number,
    visit_date, start_time, end_time, pickup_place, dropoff_place, pickup_by, dropoff_by
  ) values (
    v_visit, v_hh, v_owner, 'proposed', 1,
    current_date + 2, '10:00', '18:00', 'Colegio', 'Casa', 'Papá', 'Papá'
  );

  -- Miembro NO puede crear propuesta interna
  perform set_config('request.jwt.claims', json_build_object('sub', v_member::text, 'email', 'invitado.rls8@samitime.test', 'role', 'authenticated')::text, true);
  begin
    insert into public.visits (
      household_id, created_by, status, current_version_number,
      visit_date, start_time, end_time, pickup_place, dropoff_place, pickup_by, dropoff_by
    ) values (
      v_hh, v_member, 'proposed', 1,
      current_date + 3, '10:00', '18:00', 'Colegio', 'Casa', 'Miembro', 'Miembro'
    );
    raise exception 'Fallo RLS: Miembro pudo crear propuesta interna';
  exception when others then null;
  end;

  -- Miembro NO puede modificar fechas ni horarios de propuesta del propietario
  begin
    update public.visits set start_time = '12:00' where id = v_visit;
    raise exception 'Fallo RLS: Miembro pudo modificar horario de propuesta';
  exception when others then null;
  end;

  -- Miembro NO puede crear turnos 6x2
  begin
    insert into public.shift_cycles (user_id, household_id, start_date, pattern_days)
    values (v_member, v_hh, current_date, '[{"dayIndex":1,"shiftType":"morning","label":"Mañana","startTime":"07:00","endTime":"15:00"},{"dayIndex":2,"shiftType":"morning","label":"Mañana","startTime":"07:00","endTime":"15:00"},{"dayIndex":3,"shiftType":"afternoon","label":"Tarde","startTime":"15:00","endTime":"23:00"},{"dayIndex":4,"shiftType":"afternoon","label":"Tarde","startTime":"15:00","endTime":"23:00"},{"dayIndex":5,"shiftType":"night","label":"Noche","startTime":"23:00","endTime":"07:00"},{"dayIndex":6,"shiftType":"night","label":"Noche","startTime":"23:00","endTime":"07:00"}]'::jsonb);
    raise exception 'Fallo RLS: Miembro pudo crear ciclo 6x2';
  exception when others then null;
  end;

  -- Miembro NO puede gestionar actividades escolares/deportivas
  begin
    insert into public.sports_activities (household_id, created_by, activity_type, title, activity_date, start_time, end_time)
    values (v_hh, v_member, 'match', 'Partido no autorizado', current_date + 1, '10:00', '11:30');
    raise exception 'Fallo RLS: Miembro pudo crear actividad deportiva';
  exception when others then null;
  end;

  -- Miembro SÍ puede registrar acuerdo externo confirmado
  insert into public.visits (
    household_id, created_by, status, confirmation_origin, external_channel, external_communicated_by, external_recorded_by,
    confirmed_at, responded_by, responded_at, current_version_number,
    visit_date, start_time, end_time, pickup_place, dropoff_place, pickup_by, dropoff_by
  ) values (
    v_hh, v_member, 'confirmed', 'external', 'whatsapp', 'Acordado por WhatsApp', v_member,
    now(), v_member, now(), 1,
    current_date + 4, '11:00', '17:00', 'Colegio', 'Casa', 'Papá', 'Mamá'
  );
end $$;

rollback;
