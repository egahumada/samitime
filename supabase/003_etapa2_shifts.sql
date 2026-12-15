-- ============================================================================
-- SAMITIME — ETAPA 2: Sistema de Turnos Laborales 6x2 y Excepciones
-- Ejecutar en Supabase -> SQL Editor (después de 001_etapa1_foundation.sql)
-- ============================================================================

-- 1. CONFIGURACIÓN DE CICLO LABORAL 6x2 POR USUARIO
create table if not exists public.shift_cycles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete set null,
  name text not null default 'Ciclo 6x2',
  start_date date not null,
  pattern_days jsonb not null,
  is_active boolean not null default true,
  share_with_household boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shift_cycles_pattern_len_chk
    check (jsonb_typeof(pattern_days) = 'array' and jsonb_array_length(pattern_days) = 6)
);

-- Evita duplicar ciclos activos por usuario
create unique index if not exists uq_shift_cycles_active_user
  on public.shift_cycles (user_id)
  where is_active = true;

create index if not exists idx_shift_cycles_user_id
  on public.shift_cycles (user_id);

-- 2. EXCEPCIONES PUNTUALES POR FECHA (no alteran ciclos anteriores ni el patrón base)
create table if not exists public.shift_exceptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  cycle_id uuid not null references public.shift_cycles (id) on delete cascade,
  exception_date date not null,
  kind text not null
    check (kind in ('shift_change', 'off', 'extra_work', 'vacation', 'permit', 'holiday', 'schedule_change')),
  shift_type text not null
    check (shift_type in ('morning', 'afternoon', 'night', 'custom', 'off')),
  custom_label text not null default '',
  start_time text,
  end_time text,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, exception_date)
);

create index if not exists idx_shift_exceptions_user_date
  on public.shift_exceptions (user_id, exception_date);

create index if not exists idx_shift_exceptions_cycle_id
  on public.shift_exceptions (cycle_id);

-- Reutiliza trigger set_updated_at() de la Etapa 1
drop trigger if exists trg_shift_cycles_updated_at on public.shift_cycles;
create trigger trg_shift_cycles_updated_at
  before update on public.shift_cycles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_shift_exceptions_updated_at on public.shift_exceptions;
create trigger trg_shift_exceptions_updated_at
  before update on public.shift_exceptions
  for each row execute function public.set_updated_at();

-- PERMISOS Y ROW LEVEL SECURITY (RLS) ESTRICTO POR USUARIO
revoke all on public.shift_cycles, public.shift_exceptions from anon;
grant select, insert, update, delete on public.shift_cycles, public.shift_exceptions to authenticated;

alter table public.shift_cycles enable row level security;
alter table public.shift_exceptions enable row level security;

-- POLÍTICAS: shift_cycles (privado para el usuario dueño)
drop policy if exists "shift_cycles_select_own" on public.shift_cycles;
create policy "shift_cycles_select_own"
  on public.shift_cycles
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "shift_cycles_insert_own" on public.shift_cycles;
create policy "shift_cycles_insert_own"
  on public.shift_cycles
  for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "shift_cycles_update_own" on public.shift_cycles;
create policy "shift_cycles_update_own"
  on public.shift_cycles
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "shift_cycles_delete_own" on public.shift_cycles;
create policy "shift_cycles_delete_own"
  on public.shift_cycles
  for delete
  to authenticated
  using (user_id = auth.uid());

-- POLÍTICAS: shift_exceptions (privado para el dueño y vinculado a su propio ciclo)
drop policy if exists "shift_exceptions_select_own" on public.shift_exceptions;
create policy "shift_exceptions_select_own"
  on public.shift_exceptions
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "shift_exceptions_insert_own" on public.shift_exceptions;
create policy "shift_exceptions_insert_own"
  on public.shift_exceptions
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.shift_cycles c
      where c.id = cycle_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "shift_exceptions_update_own" on public.shift_exceptions;
create policy "shift_exceptions_update_own"
  on public.shift_exceptions
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.shift_cycles c
      where c.id = cycle_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "shift_exceptions_delete_own" on public.shift_exceptions;
create policy "shift_exceptions_delete_own"
  on public.shift_exceptions
  for delete
  to authenticated
  using (user_id = auth.uid());
