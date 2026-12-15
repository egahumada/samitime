-- ============================================================================
-- SAMITIME — ETAPA 4: Visitas, Propuestas, Versiones, Acuerdos Externos e Historial
-- Ejecutar en Supabase -> SQL Editor (después de 001_etapa1_foundation.sql)
-- ============================================================================

-- 1. TABLA PRINCIPAL DE VISITAS Y PROPUESTAS
create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'proposed', 'confirmed', 'change_requested', 'rejected', 'cancelled')),
  confirmation_origin text
    check (confirmation_origin is null or confirmation_origin in ('digital', 'external')),
  external_channel text
    check (external_channel is null or external_channel in ('whatsapp', 'call', 'in_person', 'other')),
  external_communicated_by text,
  external_recorded_by uuid references public.profiles (id) on delete set null,
  current_version_number int not null default 1 check (current_version_number >= 1),
  visit_date date not null,
  start_time text not null check (start_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  end_time text not null check (end_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  pickup_place text not null check (char_length(trim(pickup_place)) > 0),
  dropoff_place text not null check (char_length(trim(dropoff_place)) > 0),
  pickup_by text not null check (char_length(trim(pickup_by)) > 0),
  dropoff_by text not null check (char_length(trim(dropoff_by)) > 0),
  notes text not null default '',
  confirmed_by uuid references public.profiles (id) on delete set null,
  confirmed_at timestamptz,
  responded_by uuid references public.profiles (id) on delete set null,
  responded_at timestamptz,
  cancelled_by uuid references public.profiles (id) on delete set null,
  cancelled_at timestamptz,
  cancellation_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint visits_distinct_times_chk check (start_time <> end_time),
  constraint visits_origin_consistency_chk check (
    (confirmation_origin is null and confirmed_by is null and external_recorded_by is null)
    or (confirmation_origin = 'digital' and confirmed_by is not null and external_recorded_by is null)
    or (
      confirmation_origin = 'external'
      and external_recorded_by is not null
      and confirmed_by is null
      and char_length(trim(coalesce(external_communicated_by, ''))) > 0
    )
  )
);

-- 2. VERSIONES INMUTABLES DE PROPUESTAS Y CAMBIOS
create table if not exists public.visit_versions (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  version_number int not null check (version_number >= 1),
  proposed_by uuid not null references public.profiles (id) on delete restrict,
  visit_date date not null,
  start_time text not null check (start_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  end_time text not null check (end_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  pickup_place text not null,
  dropoff_place text not null,
  pickup_by text not null,
  dropoff_by text not null,
  notes text not null default '',
  change_comment text not null default '',
  status_at_creation text not null,
  created_at timestamptz not null default now(),
  unique (visit_id, version_number)
);

-- 3. HISTORIAL INMUTABLE DE ACCIONES POR VISITA
create table if not exists public.visit_events (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  version_number int not null default 1,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  action text not null
    check (action in (
      'created_draft',
      'sent_proposal',
      'accepted_digital',
      'accepted_external',
      'rejected',
      'change_requested',
      'new_version_proposed',
      'cancelled'
    )),
  comment text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_visits_household_date on public.visits (household_id, visit_date);
create index if not exists idx_visits_status on public.visits (household_id, status);
create index if not exists idx_visit_versions_visit on public.visit_versions (visit_id, version_number desc);
create index if not exists idx_visit_events_visit on public.visit_events (visit_id, created_at asc);

drop trigger if exists trg_visits_updated_at on public.visits;
create trigger trg_visits_updated_at
  before update on public.visits
  for each row execute function public.set_updated_at();

-- VALIDACIÓN SERVIDOR DE INTEGRIDAD Y REGLAS DE NEGOCIO
create or replace function public.enforce_visit_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_proposer uuid;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida para modificar visitas.';
  end if;

  if not public.is_household_member(new.household_id, v_actor) then
    raise exception 'No perteneces al hogar autorizado de esta visita.';
  end if;

  if tg_op = 'INSERT' then
    if new.created_by <> v_actor then
      raise exception 'created_by debe coincidir con el usuario autenticado.';
    end if;

    if new.confirmation_origin = 'digital' then
      raise exception 'Una visita recién creada no puede confirmarse digitalmente en nombre de otro usuario.';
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
      raise exception 'El creador de la propuesta vigente no puede confirmarla digitalmente por sí mismo; usa acuerdo externo en modo individual.';
    end if;
  end if;

  -- Acuerdo externo: debe registrarlo el usuario actual con quién lo comunicó
  if new.status = 'confirmed' and new.confirmation_origin = 'external' and old.status <> 'confirmed' then
    if new.external_recorded_by <> v_actor then
      raise exception 'external_recorded_by debe coincidir con el usuario autenticado.';
    end if;
  end if;

  -- Cancelación: registra quién cancela
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if new.cancelled_by <> v_actor then
      raise exception 'cancelled_by debe coincidir con el usuario autenticado.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_visits_enforce_integrity on public.visits;
create trigger trg_visits_enforce_integrity
  before insert or update on public.visits
  for each row execute function public.enforce_visit_integrity();

-- PERMISOS BASE (sin DELETE en visitas ni UPDATE/DELETE en historial/versiones)
revoke all on public.visits, public.visit_versions, public.visit_events from anon;

grant select, insert, update on public.visits to authenticated;
grant select, insert on public.visit_versions to authenticated;
grant select, insert on public.visit_events to authenticated;

alter table public.visits enable row level security;
alter table public.visit_versions enable row level security;
alter table public.visit_events enable row level security;

-- POLÍTICAS RLS: visits
drop policy if exists "visits_select_household_member" on public.visits;
create policy "visits_select_household_member"
  on public.visits
  for select
  to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "visits_insert_household_member" on public.visits;
create policy "visits_insert_household_member"
  on public.visits
  for insert
  to authenticated
  with check (
    created_by = auth.uid()
    and public.is_household_member(household_id)
  );

drop policy if exists "visits_update_household_member" on public.visits;
create policy "visits_update_household_member"
  on public.visits
  for update
  to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- POLÍTICAS RLS: visit_versions (solo lectura e inserción por miembros del hogar)
drop policy if exists "visit_versions_select_household_member" on public.visit_versions;
create policy "visit_versions_select_household_member"
  on public.visit_versions
  for select
  to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "visit_versions_insert_household_member" on public.visit_versions;
create policy "visit_versions_insert_household_member"
  on public.visit_versions
  for insert
  to authenticated
  with check (
    proposed_by = auth.uid()
    and public.is_household_member(household_id)
    and exists (
      select 1 from public.visits v
      where v.id = visit_id and v.household_id = household_id
    )
  );

-- POLÍTICAS RLS: visit_events (historial inmutable por miembros del hogar)
drop policy if exists "visit_events_select_household_member" on public.visit_events;
create policy "visit_events_select_household_member"
  on public.visit_events
  for select
  to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "visit_events_insert_household_member" on public.visit_events;
create policy "visit_events_insert_household_member"
  on public.visit_events
  for insert
  to authenticated
  with check (
    actor_id = auth.uid()
    and public.is_household_member(household_id)
    and exists (
      select 1 from public.visits v
      where v.id = visit_id and v.household_id = household_id
    )
  );
