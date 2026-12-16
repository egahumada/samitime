-- ============================================================================
-- SAMITIME — ETAPA 6: Modo Individual y Compartido, Invitaciones, Miembros y Privacidad
-- Ejecutar en Supabase -> SQL Editor (después de 001, 003, 005 y 007)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. AJUSTES EN HOUSEHOLD_MEMBERS (soporte de revocación sin borrar autoría histórica)
alter table public.household_members
  add column if not exists revoked_by uuid references public.profiles (id) on delete set null,
  add column if not exists revoked_at timestamptz;

do $$
declare
  v_conname text;
begin
  select conname into v_conname
  from pg_constraint
  where conrelid = 'public.household_members'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%status%';
  if v_conname is not null then
    execute format('alter table public.household_members drop constraint %I', v_conname);
  end if;
end $$;

alter table public.household_members
  add constraint household_members_status_chk
  check (status in ('active', 'suspended', 'revoked'));

-- 2. AJUSTES EN INVITATIONS (estado rejected + tracking de respuesta)
alter table public.invitations
  add column if not exists responded_by uuid references public.profiles (id) on delete set null,
  add column if not exists responded_at timestamptz;

do $$
declare
  v_conname text;
begin
  select conname into v_conname
  from pg_constraint
  where conrelid = 'public.invitations'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%status%';
  if v_conname is not null then
    execute format('alter table public.invitations drop constraint %I', v_conname);
  end if;
end $$;

alter table public.invitations
  add constraint invitations_status_chk
  check (status in ('pending', 'accepted', 'rejected', 'revoked', 'expired'));

create index if not exists idx_invitations_token_hash on public.invitations (token_hash);

-- 3. PRIVACIDAD DE TURNOS LABORALES EN SHIFT_CYCLES
alter table public.shift_cycles
  add column if not exists shift_sharing_mode text not null default 'none';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.shift_cycles'::regclass
      and conname = 'shift_cycles_sharing_mode_chk'
  ) then
    alter table public.shift_cycles
      add constraint shift_cycles_sharing_mode_chk
      check (shift_sharing_mode in ('none', 'availability_only'));
  end if;
end $$;

-- Refuerza que un miembro no pueda auto-agregarse ni escalar permisos por REST directo
drop policy if exists "household_members_insert_admin_or_initial_owner" on public.household_members;
drop policy if exists "household_members_insert_owner_only" on public.household_members;
create policy "household_members_insert_owner_only"
  on public.household_members
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and role = 'owner'
    and exists (
      select 1 from public.households h
      where h.id = household_id and h.owner_id = auth.uid()
    )
  );

drop policy if exists "household_members_update_admin" on public.household_members;
drop policy if exists "household_members_update_owner_only" on public.household_members;
create policy "household_members_update_owner_only"
  on public.household_members
  for update
  to authenticated
  using (
    exists (
      select 1 from public.households h
      where h.id = household_id and h.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.households h
      where h.id = household_id and h.owner_id = auth.uid()
    )
  );

drop policy if exists "household_members_delete_admin_or_self" on public.household_members;

-- 4. RPC: CREAR INVITACIÓN SEGURA (almacena únicamente SHA-256 del token)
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

  if not public.is_household_admin(p_household_id, v_actor) then
    raise exception 'Solo el administrador del hogar puede invitar miembros.';
  end if;

  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Ingresa un correo electrónico válido para la invitación.';
  end if;

  if v_email = v_actor_email then
    raise exception 'No puedes enviarte una invitación a tu propio correo.';
  end if;

  if p_role not in ('member', 'viewer', 'admin') then
    raise exception 'Rol de invitación inválido.';
  end if;

  -- Cancela invitaciones pendientes previas al mismo correo en el mismo hogar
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
    p_household_id, v_actor, v_email, p_role, v_hash, 'pending', v_expires
  ) returning id into v_inv_id;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    p_household_id, v_actor, 'invitation.created', 'invitation', v_inv_id,
    jsonb_build_object('invited_email', v_email, 'role', p_role)
  );

  return jsonb_build_object(
    'invitation_id', v_inv_id,
    'raw_token', v_raw_token,
    'invited_email', v_email,
    'status', 'pending',
    'expires_at', v_expires
  );
end;
$$;

-- 5. RPC: CONSULTAR PREVIEW DE INVITACIÓN POR TOKEN (sin exponer datos familiares)
create or replace function public.lookup_household_invitation(
  p_raw_token text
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
  v_hh_name text;
  v_inviter_name text;
begin
  if v_actor is null then
    raise exception 'Debes iniciar sesión o crear tu cuenta para revisar la invitación.';
  end if;

  v_hash := encode(digest(trim(coalesce(p_raw_token, '')), 'sha256'), 'hex');

  select * into v_inv
  from public.invitations
  where token_hash = v_hash
  limit 1;

  if not found then
    return jsonb_build_object('found', false, 'reason', 'Invitación no encontrada o enlace inválido.');
  end if;

  if v_inv.status = 'pending' and v_inv.expires_at <= now() then
    update public.invitations set status = 'expired' where id = v_inv.id;
    v_inv.status := 'expired';
  end if;

  select name into v_hh_name from public.households where id = v_inv.household_id;
  select coalesce(nullif(display_name, ''), nullif(full_name, ''), split_part(email, '@', 1))
  into v_inviter_name
  from public.profiles where id = v_inv.invited_by;

  return jsonb_build_object(
    'found', true,
    'invitation_id', v_inv.id,
    'household_name', coalesce(v_hh_name, 'Hogar familiar'),
    'inviter_name', coalesce(v_inviter_name, 'Administrador'),
    'invited_email', v_inv.invited_email,
    'email_matches', (v_actor_email = lower(v_inv.invited_email)),
    'role', v_inv.role,
    'status', v_inv.status,
    'expires_at', v_inv.expires_at
  );
end;
$$;

-- 6. RPC: ACEPTAR O RECHAZAR INVITACIÓN (uso único, valida correo destinatario)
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

  -- Aceptar: unir al hogar existente sin crear segundo hogar ni duplicar datos
  update public.invitations
  set status = 'accepted', accepted_by = v_actor, accepted_at = now(), responded_by = v_actor, responded_at = now()
  where id = v_inv.id;

  insert into public.household_members (household_id, user_id, role, status, joined_at, revoked_by, revoked_at)
  values (v_inv.household_id, v_actor, v_inv.role, 'active', now(), null, null)
  on conflict (household_id, user_id) do update
    set role = excluded.role,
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
    jsonb_build_object('role', v_inv.role)
  );

  return jsonb_build_object('status', 'accepted', 'household_id', v_inv.household_id);
end;
$$;

-- 7. RPC: CANCELAR INVITACIÓN PENDIENTE
create or replace function public.cancel_household_invitation(
  p_invitation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_inv record;
begin
  if v_actor is null then raise exception 'Autenticación requerida.'; end if;

  select * into v_inv from public.invitations where id = p_invitation_id;
  if not found then raise exception 'Invitación no encontrada.'; end if;

  if not public.is_household_admin(v_inv.household_id, v_actor) then
    raise exception 'No tienes permiso para cancelar esta invitación.';
  end if;

  update public.invitations
  set status = 'revoked', responded_by = v_actor, responded_at = now()
  where id = p_invitation_id and status = 'pending';

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id)
  values (v_inv.household_id, v_actor, 'invitation.cancelled', 'invitation', p_invitation_id);

  return true;
end;
$$;

-- 8. RPC: REVOCAR ACCESO DE MIEMBRO (sin borrar historial ni datos)
create or replace function public.revoke_household_member(
  p_household_id uuid,
  p_member_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_owner_id uuid;
  v_personal_hh uuid;
  v_remaining_active int;
begin
  if v_actor is null then raise exception 'Autenticación requerida.'; end if;

  select owner_id into v_owner_id from public.households where id = p_household_id;
  if v_owner_id is null or v_owner_id <> v_actor then
    raise exception 'Solo el propietario del hogar puede revocar accesos.';
  end if;

  if p_member_user_id = v_owner_id then
    raise exception 'No puedes revocar al propietario del hogar.';
  end if;

  update public.household_members
  set status = 'revoked', revoked_by = v_actor, revoked_at = now()
  where household_id = p_household_id and user_id = p_member_user_id and status = 'active';

  -- Restaura el default_household_id del usuario revocado a su propio hogar personal (si existe)
  select h.id into v_personal_hh
  from public.households h
  where h.owner_id = p_member_user_id
  order by h.created_at asc
  limit 1;

  update public.profiles
  set active_mode = 'individual',
      default_household_id = v_personal_hh
  where id = p_member_user_id;

  select count(*) into v_remaining_active
  from public.household_members
  where household_id = p_household_id and user_id <> v_owner_id and status = 'active';

  if v_remaining_active = 0 then
    update public.households set kind = 'personal' where id = p_household_id;
    update public.profiles set active_mode = 'individual' where id = v_owner_id;
  end if;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    p_household_id, v_actor, 'member.revoked', 'household_member', p_member_user_id,
    jsonb_build_object('revoked_user_id', p_member_user_id)
  );

  return true;
end;
$$;

-- 9. RPC: VOLVER A MODO INDIVIDUAL (reversible y conserva todo el historial)
create or replace function public.switch_to_individual_mode(
  p_household_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_owner_id uuid;
  v_member record;
  v_personal_hh uuid;
begin
  if v_actor is null then raise exception 'Autenticación requerida.'; end if;

  select owner_id into v_owner_id from public.households where id = p_household_id;
  if v_owner_id is null or v_owner_id <> v_actor then
    raise exception 'Solo el propietario puede volver este hogar a modo individual.';
  end if;

  for v_member in
    select user_id from public.household_members
    where household_id = p_household_id and user_id <> v_owner_id and status = 'active'
  loop
    select h.id into v_personal_hh
    from public.households h
    where h.owner_id = v_member.user_id
    order by h.created_at asc
    limit 1;

    update public.profiles
    set active_mode = 'individual',
        default_household_id = v_personal_hh
    where id = v_member.user_id;
  end loop;

  update public.household_members
  set status = 'revoked', revoked_by = v_actor, revoked_at = now()
  where household_id = p_household_id and user_id <> v_owner_id and status = 'active';

  update public.invitations
  set status = 'revoked', responded_by = v_actor, responded_at = now()
  where household_id = p_household_id and status = 'pending';

  update public.households set kind = 'personal' where id = p_household_id;
  update public.profiles set active_mode = 'individual' where id = v_owner_id;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id)
  values (p_household_id, v_actor, 'mode.switched_individual', 'household', p_household_id);

  return true;
end;
$$;

-- 10. RPC: RESUMEN SEGURO DE DISPONIBILIDAD (NUNCA EXPONE HORARIOS NI DETALLES DE TURNO)
create or replace function public.get_household_availability_summary(
  p_household_id uuid,
  p_start_date date,
  p_end_date date
)
returns table (
  availability_date date,
  availability_status text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_owner_id uuid;
  v_cycle record;
  v_cur date;
  v_diff int;
  v_cycle_day int;
  v_ex_type text;
  v_status text;
begin
  if v_actor is null then raise exception 'Autenticación requerida.'; end if;
  if not public.is_household_member(p_household_id, v_actor) then
    raise exception 'No perteneces a este hogar.';
  end if;

  select owner_id into v_owner_id from public.households where id = p_household_id;
  if v_owner_id is null then return; end if;

  select id, start_date, shift_sharing_mode into v_cycle
  from public.shift_cycles
  where user_id = v_owner_id and is_active = true
  limit 1;

  if not found or v_cycle.shift_sharing_mode <> 'availability_only' then
    return;
  end if;

  v_cur := p_start_date;
  while v_cur <= least(p_end_date, p_start_date + 62) loop
    v_diff := v_cur - v_cycle.start_date;
    v_cycle_day := (((v_diff % 8) + 8) % 8) + 1;

    select shift_type into v_ex_type
    from public.shift_exceptions
    where user_id = v_owner_id and exception_date = v_cur
    limit 1;

    if v_ex_type is not null then
      v_status := case when v_ex_type = 'off' then 'available' else 'unavailable' end;
    else
      v_status := case when v_cycle_day >= 7 then 'available' else 'unavailable' end;
    end if;

    availability_date := v_cur;
    availability_status := v_status;
    return next;

    v_cur := v_cur + 1;
  end loop;
end;
$$;

revoke all on function public.create_household_invitation(uuid, text, text, int) from anon;
revoke all on function public.lookup_household_invitation(text) from anon;
revoke all on function public.respond_household_invitation(text, text) from anon;
revoke all on function public.cancel_household_invitation(uuid) from anon;
revoke all on function public.revoke_household_member(uuid, uuid) from anon;
revoke all on function public.switch_to_individual_mode(uuid) from anon;
revoke all on function public.get_household_availability_summary(uuid, date, date) from anon;

grant execute on function public.create_household_invitation(uuid, text, text, int) to authenticated;
grant execute on function public.lookup_household_invitation(text) to authenticated;
grant execute on function public.respond_household_invitation(text, text) to authenticated;
grant execute on function public.cancel_household_invitation(uuid) to authenticated;
grant execute on function public.revoke_household_member(uuid, uuid) to authenticated;
grant execute on function public.switch_to_individual_mode(uuid) to authenticated;
grant execute on function public.get_household_availability_summary(uuid, date, date) to authenticated;
