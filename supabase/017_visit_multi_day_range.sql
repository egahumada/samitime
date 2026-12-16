-- ============================================================================
-- SAMITIME — VISITAS CON RANGO DE DÍAS (RETIRO Y ENTREGA EN DISTINTAS FECHAS)
-- 1) Agrega columna end_date a public.visits y public.visit_versions
-- 2) Permite visitas de varios días (incluyendo misma hora de retiro y entrega)
-- 3) Protege end_date en enforce_visit_integrity() y en notificaciones
-- Script aditivo, idempotente y sin pérdida de datos existentes.
-- ============================================================================

alter table public.visits
  add column if not exists end_date date;

alter table public.visit_versions
  add column if not exists end_date date;

alter table public.visits
  drop constraint if exists visits_end_date_chk;

alter table public.visits
  add constraint visits_end_date_chk
  check (end_date is null or end_date >= visit_date);

alter table public.visits
  drop constraint if exists visits_distinct_times_chk;

alter table public.visits
  add constraint visits_distinct_times_chk
  check (coalesce(end_date, visit_date) > visit_date or start_time <> end_time);

create index if not exists idx_visits_household_date_range
  on public.visits (household_id, visit_date, end_date);

create or replace function public.enforce_visit_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_proposer uuid;
  v_is_owner boolean;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida para modificar visitas.';
  end if;

  if not public.is_household_member(new.household_id, v_actor) then
    raise exception 'No perteneces al hogar autorizado de esta visita.';
  end if;

  v_is_owner := public.is_household_owner(new.household_id, v_actor);

  if tg_op = 'INSERT' then
    if new.created_by <> v_actor then
      raise exception 'created_by debe coincidir con el usuario autenticado.';
    end if;

    if new.confirmation_origin = 'digital' then
      raise exception 'Una visita recién creada no puede confirmarse digitalmente en nombre de otro usuario.';
    end if;

    if not v_is_owner then
      if new.status <> 'proposed' or new.confirmation_origin <> 'external' or new.confirmed_by is not null then
        raise exception 'Como miembro solo puedes registrar acuerdos externos pendientes para que el propietario los confirme, rechace o proponga cambios.';
      end if;
    end if;

    if new.confirmation_origin = 'external' and new.external_recorded_by <> v_actor then
      raise exception 'external_recorded_by debe coincidir con el usuario autenticado.';
    end if;

    return new;
  end if;

  if new.household_id <> old.household_id or new.created_by <> old.created_by then
    raise exception 'No es posible reasignar el hogar o creador original de una visita.';
  end if;

  if old.status in ('rejected', 'cancelled') and new.status <> old.status then
    raise exception 'Las visitas rechazadas o canceladas permanecen cerradas en el historial.';
  end if;

  if not v_is_owner then
    if new.visit_date <> old.visit_date
      or coalesce(new.end_date, new.visit_date) <> coalesce(old.end_date, old.visit_date)
      or new.start_time <> old.start_time
      or new.end_time <> old.end_time
      or new.pickup_place <> old.pickup_place
      or new.dropoff_place <> old.dropoff_place
      or new.pickup_by <> old.pickup_by
      or new.dropoff_by <> old.dropoff_by
      or new.current_version_number <> old.current_version_number then
      raise exception 'Los miembros no pueden modificar fechas, horarios ni condiciones de una propuesta o visita.';
    end if;

    if old.status not in ('proposed', 'change_requested') then
      raise exception 'Solo puedes responder propuestas pendientes.';
    end if;

    if new.status not in ('confirmed', 'rejected') or (new.status = 'confirmed' and new.confirmation_origin <> 'digital') then
      raise exception 'Como miembro solo puedes aceptar digitalmente o rechazar una propuesta pendiente del propietario.';
    end if;
  end if;

  if old.status = 'confirmed' and new.status = 'confirmed' then
    if new.visit_date <> old.visit_date
      or coalesce(new.end_date, new.visit_date) <> coalesce(old.end_date, old.visit_date)
      or new.start_time <> old.start_time
      or new.end_time <> old.end_time
      or new.pickup_place <> old.pickup_place
      or new.dropoff_place <> old.dropoff_place
      or new.pickup_by <> old.pickup_by
      or new.dropoff_by <> old.dropoff_by then
      raise exception 'Una visita confirmada no puede modificarse directamente sin una solicitud de cambio.';
    end if;
  end if;

  if new.status = 'confirmed' and new.confirmation_origin = 'digital' and old.status <> 'confirmed' then
    if new.confirmed_by <> v_actor then
      raise exception 'No puedes confirmar digitalmente en nombre de otro usuario.';
    end if;

    select vv.proposed_by into v_proposer
    from public.visit_versions vv
    where vv.visit_id = old.id and vv.version_number = old.current_version_number
    limit 1;

    if coalesce(v_proposer, old.created_by) = v_actor then
      raise exception 'No puedes confirmar digitalmente tu propia solicitud; la otra persona autorizada debe confirmarla.';
    end if;
  end if;

  if new.status = 'confirmed' and new.confirmation_origin = 'external' and old.status <> 'confirmed' then
    if not v_is_owner then
      raise exception 'Solo el propietario puede confirmar definitivamente acuerdos externos.';
    end if;
    if new.external_recorded_by <> v_actor and not v_is_owner then
      raise exception 'external_recorded_by debe coincidir con el usuario que registra el acuerdo.';
    end if;
    if char_length(trim(coalesce(new.external_communicated_by, ''))) = 0 then
      raise exception 'Debes indicar quién comunicó el acuerdo externo.';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.notify_from_visit_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_visit record;
  v_actor_name text;
  v_category text;
  v_title text;
  v_body text;
  v_member record;
  v_enabled boolean;
  v_time_text text;
  v_date_text text;
begin
  if new.action = 'created_draft' then
    return new;
  end if;

  select * into v_visit from public.visits where id = new.visit_id;
  if not found then
    return new;
  end if;

  select coalesce(nullif(display_name, ''), nullif(full_name, ''), split_part(email, '@', 1), 'Otro miembro')
  into v_actor_name
  from public.profiles
  where id = new.actor_id;

  v_time_text := coalesce(v_visit.start_time, '') ||
    case when coalesce(v_visit.end_time, '') <> '' then '–' || v_visit.end_time else '' end;

  if coalesce(v_visit.end_date, v_visit.visit_date) > v_visit.visit_date then
    v_date_text := format('del %s al %s', to_char(v_visit.visit_date, 'DD/MM/YYYY'), to_char(v_visit.end_date, 'DD/MM/YYYY'));
  else
    v_date_text := format('el %s', to_char(v_visit.visit_date, 'DD/MM/YYYY'));
  end if;

  if new.action = 'sent_proposal' then
    v_category := 'new_proposal';
    v_title := 'Nueva propuesta de visita';
    v_body := format('%s envió una propuesta para %s (%s).', v_actor_name, v_date_text, v_time_text);
  elsif new.action = 'accepted_digital' then
    v_category := 'visit_confirmed';
    v_title := 'Visita confirmada digitalmente';
    v_body := format('%s aceptó la visita de %s (%s).', v_actor_name, v_date_text, v_time_text);
  elsif new.action = 'accepted_external' then
    v_category := 'visit_confirmed';
    v_title := 'Acuerdo externo confirmado';
    v_body := format('%s registró acuerdo confirmado para %s (%s).', v_actor_name, v_date_text, v_time_text);
  elsif new.action = 'rejected' then
    v_category := 'proposal_response';
    v_title := 'Propuesta rechazada';
    v_body := format('%s rechazó la propuesta de %s (%s).', v_actor_name, v_date_text, v_time_text);
  elsif new.action in ('change_requested', 'new_version_proposed') then
    v_category := 'change_request';
    v_title := 'Solicitud de cambio en visita';
    v_body := format('%s propuso un cambio para %s (%s).', v_actor_name, v_date_text, v_time_text);
  elsif new.action = 'cancelled' then
    v_category := 'visit_cancelled';
    v_title := 'Visita cancelada';
    v_body := format('%s canceló la visita de %s (%s).', v_actor_name, v_date_text, v_time_text);
  else
    return new;
  end if;

  for v_member in
    select hm.user_id
    from public.household_members hm
    where hm.household_id = new.household_id
      and hm.status = 'active'
      and hm.user_id <> new.actor_id
  loop
    v_enabled := public.is_notification_category_enabled(v_member.user_id, v_category);
    if new.action = 'accepted_digital' and v_enabled then
      v_enabled := public.is_notification_category_enabled(v_member.user_id, 'proposal_response');
    end if;

    if v_enabled then
      insert into public.notifications (
        user_id,
        household_id,
        category,
        title,
        body,
        event_date,
        event_time,
        target_route,
        entity_type,
        entity_id,
        dedupe_key,
        metadata
      ) values (
        v_member.user_id,
        new.household_id,
        v_category,
        v_title,
        v_body,
        v_visit.visit_date,
        v_time_text,
        'visitas',
        'visit',
        v_visit.id,
        'visit_event:' || new.id::text,
        jsonb_build_object('action', new.action, 'visit_id', v_visit.id, 'version_number', new.version_number)
      )
      on conflict (user_id, dedupe_key) do nothing;
    end if;
  end loop;

  return new;
end;
$$;
