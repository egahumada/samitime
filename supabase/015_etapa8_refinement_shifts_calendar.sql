-- ============================================================================
-- SAMITIME — REFINAMIENTO POST ETAPA 8:
-- 1) Correcciones de turnos programados (separadas de excepciones temporales)
-- 2) Calendario compartido completo para miembros autorizados (sin permisos de edición)
-- Script aditivo, idempotente y sin pérdida de datos existentes.
-- ============================================================================

-- 1. NUEVA TABLA: CORRECCIONES PUNTUALES DE TURNOS PROGRAMADOS (SOLO PROPIETARIO)
create table if not exists public.shift_corrections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  cycle_id uuid not null references public.shift_cycles (id) on delete cascade,
  correction_date date not null,
  shift_type text not null
    check (shift_type in ('morning', 'afternoon', 'night', 'custom', 'off', 'holiday')),
  custom_label text not null default '',
  start_time text not null,
  end_time text not null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, correction_date)
);

create index if not exists idx_shift_corrections_user_date
  on public.shift_corrections (user_id, correction_date);

create index if not exists idx_shift_corrections_cycle_id
  on public.shift_corrections (cycle_id);

drop trigger if exists trg_shift_corrections_updated_at on public.shift_corrections;
create trigger trg_shift_corrections_updated_at
  before update on public.shift_corrections
  for each row execute function public.set_updated_at();

revoke all on public.shift_corrections from anon;
grant select, insert, update, delete on public.shift_corrections to authenticated;

alter table public.shift_corrections enable row level security;

drop policy if exists "shift_corrections_select_own" on public.shift_corrections;
create policy "shift_corrections_select_own"
  on public.shift_corrections
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "shift_corrections_insert_own" on public.shift_corrections;
create policy "shift_corrections_insert_own"
  on public.shift_corrections
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.can_manage_personal_shifts(auth.uid())
    and exists (
      select 1 from public.shift_cycles c
      where c.id = cycle_id
        and c.user_id = auth.uid()
        and (c.household_id is null or public.is_household_owner(c.household_id))
    )
  );

drop policy if exists "shift_corrections_update_own" on public.shift_corrections;
create policy "shift_corrections_update_own"
  on public.shift_corrections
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

drop policy if exists "shift_corrections_delete_own" on public.shift_corrections;
create policy "shift_corrections_delete_own"
  on public.shift_corrections
  for delete
  to authenticated
  using (user_id = auth.uid() and public.can_manage_personal_shifts(auth.uid()));

-- 2. AMPLIAR TIPOS DE EXCEPCIÓN TEMPORAL SIN ALTERAR FILAS EXISTENTES
do $$
declare
  v_conname text;
begin
  select conname into v_conname
  from pg_constraint
  where conrelid = 'public.shift_exceptions'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%shift_change%'
  limit 1;

  if v_conname is not null then
    execute format('alter table public.shift_exceptions drop constraint %I', v_conname);
  end if;
end $$;

alter table public.shift_exceptions
  drop constraint if exists shift_exceptions_kind_chk;

alter table public.shift_exceptions
  add constraint shift_exceptions_kind_chk
  check (
    kind in (
      'replacement',
      'operational',
      'force_majeure',
      'schedule_change',
      'shift_change',
      'off',
      'extra_work',
      'vacation',
      'permit',
      'holiday'
    )
  );

-- Ampliar tipos de turno permitidos en shift_corrections y shift_exceptions (incluye Libre y Feriado)
do $$
declare
  v_conname text;
begin
  select conname into v_conname
  from pg_constraint
  where conrelid = 'public.shift_corrections'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%shift_type%'
  limit 1;

  if v_conname is not null then
    execute format('alter table public.shift_corrections drop constraint %I', v_conname);
  end if;
end $$;

alter table public.shift_corrections
  drop constraint if exists shift_corrections_shift_type_chk;

alter table public.shift_corrections
  add constraint shift_corrections_shift_type_chk
  check (shift_type in ('morning', 'afternoon', 'night', 'custom', 'off', 'holiday'));

do $$
declare
  v_conname text;
begin
  select conname into v_conname
  from pg_constraint
  where conrelid = 'public.shift_exceptions'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%shift_type%'
  limit 1;

  if v_conname is not null then
    execute format('alter table public.shift_exceptions drop constraint %I', v_conname);
  end if;
end $$;

alter table public.shift_exceptions
  drop constraint if exists shift_exceptions_shift_type_chk;

alter table public.shift_exceptions
  add constraint shift_exceptions_shift_type_chk
  check (shift_type in ('morning', 'afternoon', 'night', 'custom', 'off', 'holiday'));

-- 3. MODO DE COMPARTIR CALENDARIO COMPLETO PARA FAMILIAS
alter table public.shift_cycles
  drop constraint if exists shift_cycles_sharing_mode_chk;

alter table public.shift_cycles
  add constraint shift_cycles_sharing_mode_chk
  check (shift_sharing_mode in ('none', 'availability_only', 'full_calendar'));

alter table public.shift_cycles
  alter column shift_sharing_mode set default 'full_calendar';

-- Actualiza hogares familiares activos para que los miembros vean el calendario completo autorizado (solo lectura)
update public.shift_cycles c
set shift_sharing_mode = 'full_calendar'
from public.households h
where h.owner_id = c.user_id
  and h.kind = 'family'
  and c.is_active = true
  and c.shift_sharing_mode in ('none', 'availability_only');

-- Asegura que al aceptar una invitación familiar el calendario compartido quede visible para miembros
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

  select owner_id into v_owner_id from public.households where id = v_inv.household_id;
  if v_actor = v_owner_id then
    raise exception 'El propietario ya forma parte de este hogar con rol owner.';
  end if;

  insert into public.household_members (household_id, user_id, role, status, invited_by, joined_at)
  values (v_inv.household_id, v_actor, 'member', 'active', v_inv.invited_by, now())
  on conflict (household_id, user_id)
  do update set role = 'member', status = 'active', revoked_at = null, joined_at = now();

  update public.households set kind = 'family' where id = v_inv.household_id;

  update public.profiles
  set active_mode = 'family', default_household_id = v_inv.household_id
  where id = v_actor;

  update public.profiles
  set active_mode = 'family'
  where id = v_owner_id;

  update public.shift_cycles
  set shift_sharing_mode = 'full_calendar'
  where user_id = v_owner_id
    and is_active = true
    and shift_sharing_mode = 'none';

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (v_inv.household_id, v_actor, 'invitation.accepted', 'invitation', v_inv.id, jsonb_build_object('role', 'member'));

  return jsonb_build_object('status', 'accepted', 'household_id', v_inv.household_id, 'role', 'member');
end;
$$;

-- 4. RPC: CALENDARIO COMPARTIDO DE TURNOS EFECTIVOS (SOLO LECTURA PARA MIEMBROS AUTORIZADOS)
create or replace function public.get_household_shared_calendar_shifts(
  p_household_id uuid,
  p_start_date date,
  p_end_date date
)
returns table (
  shift_date date,
  cycle_day int,
  cycle_number int,
  is_work_day boolean,
  shift_type text,
  label text,
  start_time text,
  end_time text,
  crosses_midnight boolean,
  has_correction boolean,
  has_exception boolean,
  exception_kind text,
  notes text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_cycle record;
  v_cur date;
  v_diff int;
  v_cycle_day int;
  v_cycle_num int;
  v_base_el jsonb;
  v_corr record;
  v_ex record;
  v_shift_type text;
  v_label text;
  v_start text;
  v_end text;
  v_has_corr boolean;
  v_has_ex boolean;
  v_ex_kind text;
  v_notes text;
  v_is_work boolean;
begin
  if auth.uid() is null then
    raise exception 'Autenticación requerida.';
  end if;

  if not public.is_household_member(p_household_id, auth.uid()) then
    raise exception 'No perteneces a este hogar.';
  end if;

  select owner_id into v_owner_id
  from public.households
  where id = p_household_id and kind = 'family';

  if v_owner_id is null then
    return;
  end if;

  select * into v_cycle
  from public.shift_cycles
  where user_id = v_owner_id and is_active = true
  order by updated_at desc
  limit 1;

  if not found or v_cycle.shift_sharing_mode = 'none' then
    return;
  end if;

  v_cur := p_start_date;
  while v_cur <= least(p_end_date, p_start_date + 100) loop
    v_diff := v_cur - v_cycle.start_date;
    v_cycle_day := (((v_diff % 8) + 8) % 8) + 1;
    v_cycle_num := floor(v_diff / 8.0)::int + 1;

    if v_cycle_day <= 6 then
      v_base_el := v_cycle.pattern_days -> (v_cycle_day - 1);
      v_shift_type := coalesce(v_base_el ->> 'shiftType', 'morning');
      v_start := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_base_el ->> 'startTime', '') end;
      v_end := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_base_el ->> 'endTime', '') end;
      v_label := case v_shift_type
        when 'morning' then 'Mañana'
        when 'afternoon' then 'Tarde'
        when 'night' then 'Noche'
        when 'off' then 'Libre'
        when 'holiday' then 'Feriado'
        else coalesce(nullif(v_base_el ->> 'label', ''), 'Turno especial')
      end;
    else
      v_shift_type := 'off';
      v_label := 'Libre';
      v_start := '';
      v_end := '';
    end if;

    v_has_corr := false;
    v_has_ex := false;
    v_ex_kind := null;
    v_notes := '';

    select * into v_corr
    from public.shift_corrections
    where user_id = v_owner_id and correction_date = v_cur
    limit 1;

    if found then
      v_has_corr := true;
      v_shift_type := v_corr.shift_type;
      v_start := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_corr.start_time, '') end;
      v_end := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_corr.end_time, '') end;
      v_notes := coalesce(v_corr.notes, '');
      v_label := case v_shift_type
        when 'morning' then 'Mañana'
        when 'afternoon' then 'Tarde'
        when 'night' then 'Noche'
        when 'off' then 'Libre'
        when 'holiday' then 'Feriado'
        else coalesce(nullif(v_corr.custom_label, ''), 'Turno especial')
      end;
    end if;

    select * into v_ex
    from public.shift_exceptions
    where user_id = v_owner_id and exception_date = v_cur
    limit 1;

    if found then
      v_has_ex := true;
      v_ex_kind := v_ex.kind;
      v_shift_type := case when v_ex.kind = 'holiday' then 'holiday' else v_ex.shift_type end;
      v_start := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_ex.start_time, '') end;
      v_end := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_ex.end_time, '') end;
      v_notes := coalesce(v_ex.notes, v_notes);
      v_label := case
        when v_ex.kind = 'vacation' then 'Vacaciones'
        when v_ex.kind = 'permit' then 'Permiso'
        when v_ex.kind = 'holiday' or v_shift_type = 'holiday' then 'Feriado'
        when v_shift_type = 'off' then 'Libre'
        when v_shift_type = 'morning' then 'Mañana'
        when v_shift_type = 'afternoon' then 'Tarde'
        when v_shift_type = 'night' then 'Noche'
        else coalesce(nullif(v_ex.custom_label, ''), 'Turno especial')
      end;
    end if;

    v_is_work := (v_shift_type not in ('off', 'holiday'));

    shift_date := v_cur;
    cycle_day := v_cycle_day;
    cycle_number := v_cycle_num;
    is_work_day := v_is_work;

    if v_cycle.shift_sharing_mode = 'availability_only' then
      shift_type := case when v_is_work then 'unavailable' else 'off' end;
      label := case when v_is_work then 'Día laboral' else 'Día libre' end;
      start_time := '';
      end_time := '';
      crosses_midnight := false;
      has_correction := false;
      has_exception := false;
      exception_kind := null;
      notes := '';
    else
      shift_type := v_shift_type;
      label := v_label;
      start_time := v_start;
      end_time := v_end;
      crosses_midnight := v_is_work and v_start <> '' and v_end <> '' and v_end < v_start;
      has_correction := v_has_corr;
      has_exception := v_has_ex;
      exception_kind := v_ex_kind;
      notes := v_notes;
    end if;

    return next;
    v_cur := v_cur + 1;
  end loop;
end;
$$;

revoke all on function public.get_household_shared_calendar_shifts(uuid, date, date) from anon;
grant execute on function public.get_household_shared_calendar_shifts(uuid, date, date) to authenticated;

-- 5. VISITAS Y ACUERDOS EXTERNOS: EL MIEMBRO REGISTRA ACUERDO EXTERNO PENDIENTE DE CONFIRMACIÓN DEL PROPIETARIO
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

  -- Reglas en UPDATE
  if new.household_id <> old.household_id or new.created_by <> old.created_by then
    raise exception 'No es posible reasignar el hogar o creador original de una visita.';
  end if;

  if old.status in ('rejected', 'cancelled') and new.status <> old.status then
    raise exception 'Las visitas rechazadas o canceladas permanecen cerradas en el historial.';
  end if;

  if not v_is_owner then
    if new.visit_date <> old.visit_date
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
      raise exception 'external_recorded_by debe coincidir con el usuario autenticado.';
    end if;
  end if;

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
  v_origin text;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  v_is_owner := public.is_household_owner(new.household_id, v_actor);
  if v_is_owner then
    return new;
  end if;

  if tg_table_name = 'visit_versions' then
    select confirmation_origin into v_origin from public.visits where id = new.visit_id;
    if new.version_number <> 1 or new.status_at_creation <> 'proposed' or v_origin <> 'external' then
      raise exception 'Los miembros solo pueden registrar versión inicial de un acuerdo externo pendiente de revisión.';
    end if;
  elsif tg_table_name = 'visit_events' then
    if new.action not in ('accepted_digital', 'rejected', 'sent_proposal') then
      raise exception 'Acción de historial no permitida para rol miembro.';
    end if;
  end if;

  return new;
end;
$$;
