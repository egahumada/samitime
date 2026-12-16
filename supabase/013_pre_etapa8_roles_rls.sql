-- ============================================================================
-- SAMITIME — REVISIÓN OBLIGATORIA PRE-ETAPA 8: Roles protegidos, permisos y RLS
-- Ejecutar en Supabase -> SQL Editor (después de 001..011)
-- ============================================================================

-- 1. FUNCIÓN PROTEGIDA DE PROPIEDAD (no depende de correos hardcodeados)
create or replace function public.is_household_owner(
  p_household_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.households h
    join public.household_members hm
      on hm.household_id = h.id
    where h.id = p_household_id
      and h.owner_id = p_user_id
      and hm.user_id = p_user_id
      and hm.role = 'owner'
      and hm.status = 'active'
  );
$$;

-- Solo el propietario protegido puede administrar el hogar
create or replace function public.is_household_admin(
  p_household_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_household_owner(p_household_id, p_user_id);
$$;

-- Bloquea administración/edición de turnos 6x2 para usuarios que operan como miembro invitado activo
create or replace function public.can_manage_personal_shifts(
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_user_id is not null
    and not exists (
      select 1
      from public.household_members hm
      join public.households h
        on h.id = hm.household_id
      where hm.user_id = p_user_id
        and hm.status = 'active'
        and hm.role <> 'owner'
        and h.kind = 'family'
    );
$$;

-- 2. PROTEGER HOUSEHOLDS, HOUSEHOLD_MEMBERS E INVITATIONS
drop policy if exists "households_update_admin" on public.households;
drop policy if exists "households_update_owner" on public.households;
create policy "households_update_owner"
  on public.households
  for update
  to authenticated
  using (public.is_household_owner(id))
  with check (public.is_household_owner(id) and owner_id = auth.uid());

drop policy if exists "households_delete_owner" on public.households;
create policy "households_delete_owner"
  on public.households
  for delete
  to authenticated
  using (public.is_household_owner(id));

drop policy if exists "invitations_select_admin_or_invitee" on public.invitations;
drop policy if exists "invitations_select_owner_or_invitee" on public.invitations;
create policy "invitations_select_owner_or_invitee"
  on public.invitations
  for select
  to authenticated
  using (
    public.is_household_owner(household_id)
    or (
      lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and status = 'pending'
    )
  );

drop policy if exists "invitations_insert_admin" on public.invitations;
drop policy if exists "invitations_insert_owner" on public.invitations;
create policy "invitations_insert_owner"
  on public.invitations
  for insert
  to authenticated
  with check (public.is_household_owner(household_id) and role = 'member');

drop policy if exists "invitations_update_admin" on public.invitations;
drop policy if exists "invitations_update_owner" on public.invitations;
create policy "invitations_update_owner"
  on public.invitations
  for update
  to authenticated
  using (public.is_household_owner(household_id))
  with check (public.is_household_owner(household_id));

drop policy if exists "invitations_delete_admin" on public.invitations;
drop policy if exists "invitations_delete_owner" on public.invitations;
create policy "invitations_delete_owner"
  on public.invitations
  for delete
  to authenticated
  using (public.is_household_owner(household_id));

-- Todo invitado recibe exactamente rol 'member' (sin privilegios administrativos)
create or replace function public.create_household_invitation(
  p_household_id uuid,
  p_invited_email text,
  p_role text default 'member',
  p_expires_days int default 7
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor uuid := auth.uid();
  v_email text := lower(trim(coalesce(p_invited_email, '')));
  v_actor_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_raw_token text;
  v_hash text;
  v_inv_id uuid;
  v_expires timestamptz := now() + make_interval(days => greatest(1, least(coalesce(p_expires_days, 7), 30)));
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  if not public.is_household_owner(p_household_id, v_actor) then
    raise exception 'Solo el propietario del hogar puede invitar miembros.';
  end if;

  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Ingresa un correo electrónico válido para la invitación.';
  end if;

  if v_email = v_actor_email then
    raise exception 'No puedes enviarte una invitación a tu propio correo.';
  end if;

  update public.invitations
  set status = 'revoked', responded_by = v_actor, responded_at = now()
  where household_id = p_household_id
    and lower(invited_email) = v_email
    and status = 'pending';

  v_raw_token := encode(gen_random_bytes(24), 'hex');
  v_hash := encode(digest(v_raw_token, 'sha256'), 'hex');

  insert into public.invitations (
    household_id, invited_by, invited_email, role, token_hash, status, expires_at
  ) values (
    p_household_id, v_actor, v_email, 'member', v_hash, 'pending', v_expires
  ) returning id into v_inv_id;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    p_household_id, v_actor, 'invitation.created', 'invitation', v_inv_id,
    jsonb_build_object('invited_email', v_email, 'role', 'member')
  );

  return jsonb_build_object(
    'invitation_id', v_inv_id,
    'raw_token', v_raw_token,
    'invited_email', v_email,
    'role', 'member',
    'status', 'pending',
    'expires_at', v_expires
  );
end;
$$;

create or replace function public.respond_household_invitation(
  p_raw_token text,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_hash text;
  v_inv record;
  v_owner_id uuid;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  if p_decision not in ('accept', 'reject') then
    raise exception 'Decisión inválida.';
  end if;

  v_hash := encode(digest(trim(coalesce(p_raw_token, '')), 'sha256'), 'hex');

  select * into v_inv
  from public.invitations
  where token_hash = v_hash
  for update;

  if not found then
    raise exception 'Invitación inválida o inexistente.';
  end if;

  if v_inv.status = 'pending' and v_inv.expires_at <= now() then
    update public.invitations set status = 'expired' where id = v_inv.id;
    raise exception 'Esta invitación expiró. Solicita una nueva invitación.';
  end if;

  if v_inv.status <> 'pending' then
    raise exception 'Esta invitación ya fue utilizada o cancelada (estado: %).', v_inv.status;
  end if;

  if v_actor_email <> lower(v_inv.invited_email) then
    raise exception 'Solo el correo destinatario (%) puede responder esta invitación.', v_inv.invited_email;
  end if;

  if p_decision = 'reject' then
    update public.invitations
    set status = 'rejected', responded_by = v_actor, responded_at = now()
    where id = v_inv.id;

    insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id)
    values (v_inv.household_id, v_actor, 'invitation.rejected', 'invitation', v_inv.id);

    return jsonb_build_object('status', 'rejected', 'household_id', v_inv.household_id);
  end if;

  update public.invitations
  set status = 'accepted', accepted_by = v_actor, accepted_at = now(), responded_by = v_actor, responded_at = now()
  where id = v_inv.id;

  insert into public.household_members (household_id, user_id, role, status, joined_at, revoked_by, revoked_at)
  values (v_inv.household_id, v_actor, 'member', 'active', now(), null, null)
  on conflict (household_id, user_id) do update
    set role = 'member',
        status = 'active',
        joined_at = now(),
        revoked_by = null,
        revoked_at = null;

  update public.households
  set kind = 'family'
  where id = v_inv.household_id
  returning owner_id into v_owner_id;

  update public.profiles
  set active_mode = 'family', default_household_id = v_inv.household_id
  where id = v_actor;

  update public.profiles
  set active_mode = 'family'
  where id = v_owner_id;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    v_inv.household_id, v_actor, 'invitation.accepted', 'invitation', v_inv.id,
    jsonb_build_object('role', 'member')
  );

  return jsonb_build_object('status', 'accepted', 'household_id', v_inv.household_id, 'role', 'member');
end;
$$;

-- 3. TURNOS LABORALES 6x2: SOLO PROPIETARIO (MIEMBROS NO PUEDEN MODIFICAR NI CREAR TURNOS)
drop policy if exists "shift_cycles_insert_own" on public.shift_cycles;
create policy "shift_cycles_insert_own"
  on public.shift_cycles
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.can_manage_personal_shifts(auth.uid())
    and (household_id is null or public.is_household_owner(household_id))
  );

drop policy if exists "shift_cycles_update_own" on public.shift_cycles;
create policy "shift_cycles_update_own"
  on public.shift_cycles
  for update
  to authenticated
  using (user_id = auth.uid() and public.can_manage_personal_shifts(auth.uid()))
  with check (
    user_id = auth.uid()
    and public.can_manage_personal_shifts(auth.uid())
    and (household_id is null or public.is_household_owner(household_id))
  );

drop policy if exists "shift_cycles_delete_own" on public.shift_cycles;
create policy "shift_cycles_delete_own"
  on public.shift_cycles
  for delete
  to authenticated
  using (user_id = auth.uid() and public.can_manage_personal_shifts(auth.uid()));

drop policy if exists "shift_exceptions_insert_own" on public.shift_exceptions;
create policy "shift_exceptions_insert_own"
  on public.shift_exceptions
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.can_manage_personal_shifts(auth.uid())
    and exists (
      select 1 from public.shift_cycles c
      where c.id = cycle_id and c.user_id = auth.uid()
    )
  );

drop policy if exists "shift_exceptions_update_own" on public.shift_exceptions;
create policy "shift_exceptions_update_own"
  on public.shift_exceptions
  for update
  to authenticated
  using (user_id = auth.uid() and public.can_manage_personal_shifts(auth.uid()))
  with check (
    user_id = auth.uid()
    and public.can_manage_personal_shifts(auth.uid())
    and exists (
      select 1 from public.shift_cycles c
      where c.id = cycle_id and c.user_id = auth.uid()
    )
  );

drop policy if exists "shift_exceptions_delete_own" on public.shift_exceptions;
create policy "shift_exceptions_delete_own"
  on public.shift_exceptions
  for delete
  to authenticated
  using (user_id = auth.uid() and public.can_manage_personal_shifts(auth.uid()));

-- 4. VISITAS Y ACUERDOS EXTERNOS: PROPIETARIO ADMINISTRA PROPUESTAS; MIEMBRO ACEPTA/RECHAZA/REGISTRA ACUERDO EXTERNO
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
      if new.status <> 'confirmed' or new.confirmation_origin <> 'external' then
        raise exception 'Solo el propietario puede crear propuestas internas de visita. Como miembro puedes registrar acuerdos externos confirmados.';
      end if;
    end if;

    if new.confirmation_origin = 'external' and new.external_recorded_by <> v_actor then
      raise exception 'external_recorded_by debe coincidir con el usuario autenticado.';
    end if;

    return new;
  end if;

  -- Reglas en UPDATE
  if new.household_id <> old.household_id or new.created_by <> old.created_by then
    raise exception 'No es posible reasignar el hogar o creador original de una visita.';
  end if;

  if old.status in ('rejected', 'cancelled') and new.status <> old.status then
    raise exception 'Las visitas rechazadas o canceladas permanecen cerradas en el historial.';
  end if;

  -- Miembro: solo puede aceptar (digital o externo) o rechazar propuestas pendientes; NO modificarlas ni cancelarlas
  if not v_is_owner then
    if new.visit_date <> old.visit_date
      or new.start_time <> old.start_time
      or new.end_time <> old.end_time
      or new.pickup_place <> old.pickup_place
      or new.dropoff_place <> old.dropoff_place
      or new.pickup_by <> old.pickup_by
      or new.dropoff_by <> old.dropoff_by
      or new.current_version_number <> old.current_version_number then
      raise exception 'Los miembros no pueden modificar fechas, horarios ni condiciones de una propuesta del propietario.';
    end if;

    if old.status not in ('proposed', 'change_requested') then
      raise exception 'Solo puedes responder propuestas pendientes.';
    end if;

    if new.status not in ('confirmed', 'rejected') then
      raise exception 'Como miembro solo puedes aceptar o rechazar una propuesta.';
    end if;
  end if;

  -- Una visita confirmada no se puede modificar silenciosamente sin nueva versión de cambio o cancelación
  if old.status = 'confirmed' and new.status = 'confirmed' then
    if new.visit_date <> old.visit_date
      or new.start_time <> old.start_time
      or new.end_time <> old.end_time
      or new.pickup_place <> old.pickup_place
      or new.dropoff_place <> old.dropoff_place
      or new.pickup_by <> old.pickup_by
      or new.dropoff_by <> old.dropoff_by then
      raise exception 'Una visita confirmada no puede modificarse directamente sin una solicitud de cambio.';
    end if;
  end if;

  -- Confirmación digital: nunca en nombre de otro ni auto-aceptación del proponente actual
  if new.status = 'confirmed' and new.confirmation_origin = 'digital' and old.status <> 'confirmed' then
    if new.confirmed_by <> v_actor then
      raise exception 'No puedes confirmar digitalmente en nombre de otro usuario.';
    end if;

    select vv.proposed_by into v_proposer
    from public.visit_versions vv
    where vv.visit_id = old.id and vv.version_number = old.current_version_number
    limit 1;

    if coalesce(v_proposer, old.created_by) = v_actor then
      raise exception 'El creador de la propuesta vigente no puede confirmarla digitalmente por sí mismo; usa acuerdo externo.';
    end if;
  end if;

  -- Acuerdo externo: debe registrarlo el usuario actual con quién lo comunicó
  if new.status = 'confirmed' and new.confirmation_origin = 'external' and old.status <> 'confirmed' then
    if new.external_recorded_by <> v_actor then
      raise exception 'external_recorded_by debe coincidir con el usuario autenticado.';
    end if;
  end if;

  -- Cancelación: solo propietario
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if not v_is_owner then
      raise exception 'Solo el propietario puede cancelar visitas.';
    end if;
    if new.cancelled_by <> v_actor then
      raise exception 'cancelled_by debe coincidir con el usuario autenticado.';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_visit_child_permissions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_is_owner boolean;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  v_is_owner := public.is_household_owner(new.household_id, v_actor);
  if v_is_owner then
    return new;
  end if;

  if tg_table_name = 'visit_versions' then
    if new.version_number <> 1 or new.status_at_creation <> 'confirmed' then
      raise exception 'Los miembros no pueden proponer ni editar versiones de propuestas internas.';
    end if;
  elsif tg_table_name = 'visit_events' then
    if new.action not in ('accepted_digital', 'accepted_external', 'rejected') then
      raise exception 'Acción de historial no permitida para rol miembro.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_visit_versions_role_guard on public.visit_versions;
create trigger trg_visit_versions_role_guard
  before insert on public.visit_versions
  for each row execute function public.enforce_visit_child_permissions();

drop trigger if exists trg_visit_events_role_guard on public.visit_events;
create trigger trg_visit_events_role_guard
  before insert on public.visit_events
  for each row execute function public.enforce_visit_child_permissions();

-- 5. COLEGIO Y FÚTBOL: SOLO PROPIETARIO ADMINISTRA; MIEMBROS CONSULTAN
create or replace function public.enforce_activity_household_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_visit_hh uuid;
  v_hh uuid;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  v_hh := case when tg_op = 'DELETE' then old.household_id else new.household_id end;

  if not public.is_household_owner(v_hh, v_actor) then
    raise exception 'Solo el propietario del hogar puede gestionar actividades escolares y deportivas.';
  end if;

  if tg_op = 'INSERT' and new.created_by <> v_actor then
    raise exception 'created_by debe coincidir con el usuario autenticado.';
  end if;

  if tg_op <> 'DELETE' and tg_table_name = 'school_pickups' and new.linked_visit_id is not null then
    select household_id into v_visit_hh from public.visits where id = new.linked_visit_id;
    if v_visit_hh is null or v_visit_hh <> new.household_id then
      raise exception 'La visita asociada debe pertenecer al mismo hogar.';
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists trg_activity_exceptions_integrity on public.activity_exceptions;
create trigger trg_activity_exceptions_integrity
  before insert or update or delete on public.activity_exceptions
  for each row execute function public.enforce_activity_household_integrity();

drop policy if exists "schools_insert_member" on public.schools;
drop policy if exists "schools_insert_owner" on public.schools;
create policy "schools_insert_owner"
  on public.schools for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_owner(household_id));

drop policy if exists "schools_update_member" on public.schools;
drop policy if exists "schools_update_owner" on public.schools;
create policy "schools_update_owner"
  on public.schools for update to authenticated
  using (public.is_household_owner(household_id))
  with check (public.is_household_owner(household_id));

drop policy if exists "school_pickups_insert_member" on public.school_pickups;
drop policy if exists "school_pickups_insert_owner" on public.school_pickups;
create policy "school_pickups_insert_owner"
  on public.school_pickups for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_owner(household_id));

drop policy if exists "school_pickups_update_member" on public.school_pickups;
drop policy if exists "school_pickups_update_owner" on public.school_pickups;
create policy "school_pickups_update_owner"
  on public.school_pickups for update to authenticated
  using (public.is_household_owner(household_id))
  with check (public.is_household_owner(household_id));

drop policy if exists "sports_activities_insert_member" on public.sports_activities;
drop policy if exists "sports_activities_insert_owner" on public.sports_activities;
create policy "sports_activities_insert_owner"
  on public.sports_activities for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_owner(household_id));

drop policy if exists "sports_activities_update_member" on public.sports_activities;
drop policy if exists "sports_activities_update_owner" on public.sports_activities;
create policy "sports_activities_update_owner"
  on public.sports_activities for update to authenticated
  using (public.is_household_owner(household_id))
  with check (public.is_household_owner(household_id));

drop policy if exists "activity_exceptions_insert_member" on public.activity_exceptions;
drop policy if exists "activity_exceptions_insert_owner" on public.activity_exceptions;
create policy "activity_exceptions_insert_owner"
  on public.activity_exceptions for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_owner(household_id));

drop policy if exists "activity_exceptions_update_member" on public.activity_exceptions;
drop policy if exists "activity_exceptions_update_owner" on public.activity_exceptions;
create policy "activity_exceptions_update_owner"
  on public.activity_exceptions for update to authenticated
  using (public.is_household_owner(household_id))
  with check (public.is_household_owner(household_id));

drop policy if exists "activity_exceptions_delete_member" on public.activity_exceptions;
drop policy if exists "activity_exceptions_delete_owner" on public.activity_exceptions;
create policy "activity_exceptions_delete_owner"
  on public.activity_exceptions for delete to authenticated
  using (public.is_household_owner(household_id));

revoke all on function public.is_household_owner(uuid, uuid) from anon;
revoke all on function public.can_manage_personal_shifts(uuid) from anon;
grant execute on function public.is_household_owner(uuid, uuid) to authenticated;
grant execute on function public.can_manage_personal_shifts(uuid) to authenticated;
