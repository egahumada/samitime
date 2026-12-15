-- ============================================================================
-- SAMITIME — ETAPA 5: Colegio, Retiros, Fútbol y Excepciones de Actividades
-- Ejecutar en Supabase -> SQL Editor (después de 001 y 005)
-- ============================================================================

-- 1. CONFIGURACIÓN DEL COLEGIO POR HOGAR
create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null unique references public.households (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete restrict,
  name text not null check (char_length(trim(name)) > 0),
  address text not null default '',
  notes text not null default '',
  weekly_schedule jsonb not null default '[]'::jsonb
    check (jsonb_typeof(weekly_schedule) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. RETIROS DEL COLEGIO (individuales o recurrentes, con enlace opcional a visita)
create table if not exists public.school_pickups (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete restrict,
  pickup_date date not null,
  is_recurring boolean not null default false,
  recurrence_weekday int check (recurrence_weekday is null or recurrence_weekday between 1 and 7),
  recurrence_until date,
  pickup_time text not null check (pickup_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  pickup_by text not null check (char_length(trim(pickup_by)) > 0),
  pickup_place text not null default 'Colegio' check (char_length(trim(pickup_place)) > 0),
  destination text not null default '',
  linked_visit_id uuid references public.visits (id) on delete set null,
  coordination_status text not null default 'pending_coordination'
    check (coordination_status in ('pending_coordination', 'linked_to_visit', 'suspended')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. ACTIVIDADES DEPORTIVAS Y ESPECIALES (entrenamientos recurrentes, partidos, especiales)
create table if not exists public.sports_activities (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete restrict,
  activity_type text not null check (activity_type in ('training', 'match', 'special')),
  title text not null check (char_length(trim(title)) > 0),
  activity_date date not null,
  start_time text not null check (start_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  end_time text not null check (end_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  location text not null default '',
  team_category text not null default '',
  notes text not null default '',
  is_recurring boolean not null default false,
  recurrence_weekday int check (recurrence_weekday is null or recurrence_weekday between 1 and 7),
  recurrence_status text not null default 'active'
    check (recurrence_status in ('active', 'suspended', 'ended')),
  effective_until date,
  parent_rule_id uuid references public.sports_activities (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sports_activities_distinct_times_chk check (start_time <> end_time)
);

-- 4. EXCEPCIONES POR FECHA PARA ACTIVIDADES O RETIROS RECURRENTES
create table if not exists public.activity_exceptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete restrict,
  target_kind text not null check (target_kind in ('sports_activity', 'school_pickup')),
  target_id uuid not null,
  exception_date date not null,
  action text not null check (action in ('cancelled', 'modified')),
  override_start_time text check (override_start_time is null or override_start_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  override_end_time text check (override_end_time is null or override_end_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  override_location text,
  override_pickup_by text,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (target_kind, target_id, exception_date)
);

create index if not exists idx_school_pickups_hh_date on public.school_pickups (household_id, pickup_date);
create index if not exists idx_sports_activities_hh_date on public.sports_activities (household_id, activity_date);
create index if not exists idx_activity_exceptions_target on public.activity_exceptions (target_kind, target_id, exception_date);

drop trigger if exists trg_schools_updated_at on public.schools;
create trigger trg_schools_updated_at
  before update on public.schools
  for each row execute function public.set_updated_at();

drop trigger if exists trg_school_pickups_updated_at on public.school_pickups;
create trigger trg_school_pickups_updated_at
  before update on public.school_pickups
  for each row execute function public.set_updated_at();

drop trigger if exists trg_sports_activities_updated_at on public.sports_activities;
create trigger trg_sports_activities_updated_at
  before update on public.sports_activities
  for each row execute function public.set_updated_at();

drop trigger if exists trg_activity_exceptions_updated_at on public.activity_exceptions;
create trigger trg_activity_exceptions_updated_at
  before update on public.activity_exceptions
  for each row execute function public.set_updated_at();

-- VALIDACIÓN EN SERVIDOR DE INTEGRIDAD POR HOGAR (sin alterar ni crear visitas)
create or replace function public.enforce_activity_household_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_visit_hh uuid;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  if not public.is_household_member(new.household_id, v_actor) then
    raise exception 'No tienes acceso autorizado a este hogar.';
  end if;

  if tg_op = 'INSERT' and new.created_by <> v_actor then
    raise exception 'created_by debe coincidir con el usuario autenticado.';
  end if;

  if tg_table_name = 'school_pickups' and new.linked_visit_id is not null then
    select household_id into v_visit_hh from public.visits where id = new.linked_visit_id;
    if v_visit_hh is null or v_visit_hh <> new.household_id then
      raise exception 'La visita asociada debe pertenecer al mismo hogar.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_schools_integrity on public.schools;
create trigger trg_schools_integrity
  before insert or update on public.schools
  for each row execute function public.enforce_activity_household_integrity();

drop trigger if exists trg_school_pickups_integrity on public.school_pickups;
create trigger trg_school_pickups_integrity
  before insert or update on public.school_pickups
  for each row execute function public.enforce_activity_household_integrity();

drop trigger if exists trg_sports_activities_integrity on public.sports_activities;
create trigger trg_sports_activities_integrity
  before insert or update on public.sports_activities
  for each row execute function public.enforce_activity_household_integrity();

drop trigger if exists trg_activity_exceptions_integrity on public.activity_exceptions;
create trigger trg_activity_exceptions_integrity
  before insert or update on public.activity_exceptions
  for each row execute function public.enforce_activity_household_integrity();

-- PERMISOS Y ROW LEVEL SECURITY (RLS)
revoke all on public.schools, public.school_pickups, public.sports_activities, public.activity_exceptions from anon;

grant select, insert, update on public.schools to authenticated;
grant select, insert, update on public.school_pickups to authenticated;
grant select, insert, update on public.sports_activities to authenticated;
grant select, insert, update, delete on public.activity_exceptions to authenticated;

alter table public.schools enable row level security;
alter table public.school_pickups enable row level security;
alter table public.sports_activities enable row level security;
alter table public.activity_exceptions enable row level security;

-- POLÍTICAS: schools
drop policy if exists "schools_select_member" on public.schools;
create policy "schools_select_member"
  on public.schools for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "schools_insert_member" on public.schools;
create policy "schools_insert_member"
  on public.schools for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "schools_update_member" on public.schools;
create policy "schools_update_member"
  on public.schools for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- POLÍTICAS: school_pickups
drop policy if exists "school_pickups_select_member" on public.school_pickups;
create policy "school_pickups_select_member"
  on public.school_pickups for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "school_pickups_insert_member" on public.school_pickups;
create policy "school_pickups_insert_member"
  on public.school_pickups for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "school_pickups_update_member" on public.school_pickups;
create policy "school_pickups_update_member"
  on public.school_pickups for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- POLÍTICAS: sports_activities
drop policy if exists "sports_activities_select_member" on public.sports_activities;
create policy "sports_activities_select_member"
  on public.sports_activities for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "sports_activities_insert_member" on public.sports_activities;
create policy "sports_activities_insert_member"
  on public.sports_activities for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "sports_activities_update_member" on public.sports_activities;
create policy "sports_activities_update_member"
  on public.sports_activities for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- POLÍTICAS: activity_exceptions
drop policy if exists "activity_exceptions_select_member" on public.activity_exceptions;
create policy "activity_exceptions_select_member"
  on public.activity_exceptions for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists "activity_exceptions_insert_member" on public.activity_exceptions;
create policy "activity_exceptions_insert_member"
  on public.activity_exceptions for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "activity_exceptions_update_member" on public.activity_exceptions;
create policy "activity_exceptions_update_member"
  on public.activity_exceptions for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "activity_exceptions_delete_member" on public.activity_exceptions;
create policy "activity_exceptions_delete_member"
  on public.activity_exceptions for delete to authenticated
  using (public.is_household_member(household_id));
