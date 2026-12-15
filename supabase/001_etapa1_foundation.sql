-- ============================================================================
-- SAMITIME — ETAPA 1: Fundación, perfiles, hogares, invitaciones, auditoría y RLS
-- Ejecutar en Supabase -> SQL Editor
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. TABLA DE PERFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  display_name text not null default '',
  avatar_url text,
  theme_preference text not null default 'light'
    check (theme_preference in ('light', 'dark')),
  active_mode text not null default 'individual'
    check (active_mode in ('individual', 'family')),
  default_household_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. TABLA DE HOGARES / FAMILIAS (base para modo individual y futuras etapas familiares)
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Mi espacio personal',
  kind text not null default 'personal'
    check (kind in ('personal', 'family')),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_default_household_id_fkey'
  ) then
    alter table public.profiles
      add constraint profiles_default_household_id_fkey
      foreign key (default_household_id)
      references public.households (id)
      on delete set null;
  end if;
end $$;

-- 3. MIEMBROS DE HOGAR
create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'owner'
    check (role in ('owner', 'admin', 'member', 'viewer')),
  status text not null default 'active'
    check (status in ('active', 'suspended')),
  joined_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (household_id, user_id)
);

-- 4. INVITACIONES (preparada para etapas familiares futuras)
create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  invited_by uuid references public.profiles (id) on delete set null,
  invited_email text not null,
  role text not null default 'member'
    check (role in ('admin', 'member', 'viewer')),
  token_hash text not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- 5. REGISTRO DE AUDITORÍA (inmutable para usuarios)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households (id) on delete set null,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ÍNDICES PARA RENDIMIENTO Y FUTURAS ETAPAS
create index if not exists idx_households_owner_id on public.households (owner_id);
create index if not exists idx_household_members_user_id on public.household_members (user_id);
create index if not exists idx_household_members_household_id on public.household_members (household_id);
create index if not exists idx_invitations_household_id on public.invitations (household_id);
create index if not exists idx_invitations_email_lower on public.invitations (lower(invited_email));
create index if not exists idx_audit_logs_household_created on public.audit_logs (household_id, created_at desc);
create index if not exists idx_audit_logs_actor_created on public.audit_logs (actor_id, created_at desc);

-- TRIGGER DE ACTUALIZACIÓN DE TIMESTAMP
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_households_updated_at on public.households;
create trigger trg_households_updated_at
  before update on public.households
  for each row execute function public.set_updated_at();

-- FUNCIONES AUXILIARES DE SEGURIDAD PARA RLS (sin recursión y con search_path fijo)
create or replace function public.is_household_member(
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
    from public.household_members hm
    where hm.household_id = p_household_id
      and hm.user_id = p_user_id
      and hm.status = 'active'
  );
$$;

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
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = p_household_id
      and hm.user_id = p_user_id
      and hm.status = 'active'
      and hm.role in ('owner', 'admin')
  );
$$;

create or replace function public.share_household(
  p_other_user_id uuid,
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
    from public.household_members hm1
    join public.household_members hm2
      on hm1.household_id = hm2.household_id
    where hm1.user_id = p_user_id
      and hm2.user_id = p_other_user_id
      and hm1.status = 'active'
      and hm2.status = 'active'
  );
$$;

-- APROVISIONAMIENTO AUTOMÁTICO DE MODO INDIVIDUAL AL REGISTRARSE
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_id uuid;
  v_full_name text;
  v_display_name text;
begin
  v_full_name := coalesce(new.raw_user_meta_data ->> 'full_name', '');
  v_display_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'display_name', ''),
    nullif(split_part(v_full_name, ' ', 1), ''),
    split_part(coalesce(new.email, 'usuario'), '@', 1)
  );

  insert into public.profiles (id, email, full_name, display_name, active_mode)
  values (new.id, coalesce(new.email, ''), v_full_name, v_display_name, 'individual')
  on conflict (id) do nothing;

  insert into public.households (name, kind, owner_id)
  values ('Mi espacio personal', 'personal', new.id)
  returning id into v_household_id;

  insert into public.household_members (household_id, user_id, role, status)
  values (v_household_id, new.id, 'owner', 'active')
  on conflict (household_id, user_id) do nothing;

  update public.profiles
  set default_household_id = v_household_id
  where id = new.id
    and default_household_id is null;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    v_household_id,
    new.id,
    'user.provisioned',
    'profile',
    new.id,
    jsonb_build_object('mode', 'individual')
  );

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- PERMISOS BASE Y ROW LEVEL SECURITY (RLS)
revoke all on public.profiles, public.households, public.household_members, public.invitations, public.audit_logs from anon;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.households to authenticated;
grant select, insert, update, delete on public.household_members to authenticated;
grant select, insert, update, delete on public.invitations to authenticated;
grant select, insert on public.audit_logs to authenticated;

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.invitations enable row level security;
alter table public.audit_logs enable row level security;

-- POLÍTICAS: profiles
drop policy if exists "profiles_select_self_or_shared_household" on public.profiles;
create policy "profiles_select_self_or_shared_household"
  on public.profiles
  for select
  to authenticated
  using (id = auth.uid() or public.share_household(id));

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles
  for insert
  to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
  on public.profiles
  for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- POLÍTICAS: households
drop policy if exists "households_select_member_or_owner" on public.households;
create policy "households_select_member_or_owner"
  on public.households
  for select
  to authenticated
  using (owner_id = auth.uid() or public.is_household_member(id));

drop policy if exists "households_insert_owner" on public.households;
create policy "households_insert_owner"
  on public.households
  for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "households_update_admin" on public.households;
create policy "households_update_admin"
  on public.households
  for update
  to authenticated
  using (owner_id = auth.uid() or public.is_household_admin(id))
  with check (owner_id = auth.uid() or public.is_household_admin(id));

drop policy if exists "households_delete_owner" on public.households;
create policy "households_delete_owner"
  on public.households
  for delete
  to authenticated
  using (owner_id = auth.uid());

-- POLÍTICAS: household_members
drop policy if exists "household_members_select_same_household" on public.household_members;
create policy "household_members_select_same_household"
  on public.household_members
  for select
  to authenticated
  using (user_id = auth.uid() or public.is_household_member(household_id));

drop policy if exists "household_members_insert_admin_or_initial_owner" on public.household_members;
create policy "household_members_insert_admin_or_initial_owner"
  on public.household_members
  for insert
  to authenticated
  with check (
    public.is_household_admin(household_id)
    or (
      user_id = auth.uid()
      and role = 'owner'
      and exists (
        select 1 from public.households h
        where h.id = household_id and h.owner_id = auth.uid()
      )
    )
  );

drop policy if exists "household_members_update_admin" on public.household_members;
create policy "household_members_update_admin"
  on public.household_members
  for update
  to authenticated
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

drop policy if exists "household_members_delete_admin_or_self" on public.household_members;
create policy "household_members_delete_admin_or_self"
  on public.household_members
  for delete
  to authenticated
  using (public.is_household_admin(household_id) or user_id = auth.uid());

-- POLÍTICAS: invitations
drop policy if exists "invitations_select_admin_or_invitee" on public.invitations;
create policy "invitations_select_admin_or_invitee"
  on public.invitations
  for select
  to authenticated
  using (
    public.is_household_admin(household_id)
    or (
      lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and status = 'pending'
    )
  );

drop policy if exists "invitations_insert_admin" on public.invitations;
create policy "invitations_insert_admin"
  on public.invitations
  for insert
  to authenticated
  with check (public.is_household_admin(household_id));

drop policy if exists "invitations_update_admin" on public.invitations;
create policy "invitations_update_admin"
  on public.invitations
  for update
  to authenticated
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

drop policy if exists "invitations_delete_admin" on public.invitations;
create policy "invitations_delete_admin"
  on public.invitations
  for delete
  to authenticated
  using (public.is_household_admin(household_id));

-- POLÍTICAS: audit_logs (solo lectura por hogar/actor e inserción validada; sin update/delete)
drop policy if exists "audit_logs_select_member_or_actor" on public.audit_logs;
create policy "audit_logs_select_member_or_actor"
  on public.audit_logs
  for select
  to authenticated
  using (
    actor_id = auth.uid()
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "audit_logs_insert_authenticated_member" on public.audit_logs;
create policy "audit_logs_insert_authenticated_member"
  on public.audit_logs
  for insert
  to authenticated
  with check (
    actor_id = auth.uid()
    and (household_id is null or public.is_household_member(household_id))
  );
