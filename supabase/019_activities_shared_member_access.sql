-- ============================================================================
-- SAMITIME — ACTIVIDADES ESCOLARES Y DEPORTIVAS COMPARTIDAS (PROPIETARIO Y MIEMBRO)
-- Permite que tanto el propietario como los miembros activos del hogar puedan
-- ingresar y actualizar actividades escolares (trabajos escolares, reuniones
-- de apoderados, estudio, horarios y retiros) y deportivas (entrenamientos,
-- partidos), manteniendo el aislamiento por hogar y protegiendo los turnos.
-- Ejecutar en Supabase -> SQL Editor (después de 018).
-- ============================================================================

-- 1. Ampliar tipos permitidos en sports_activities (incluye colegio/estudio/reuniones)
do $$
declare
  v_cname text;
begin
  for v_cname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'sports_activities'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%activity_type%'
  loop
    execute format('alter table public.sports_activities drop constraint if exists %I', v_cname);
  end loop;
end
$$;

alter table public.sports_activities
  add constraint sports_activities_activity_type_chk
  check (
    activity_type in (
      'training',
      'match',
      'school_work',
      'parent_meeting',
      'study',
      'school_event',
      'special'
    )
  );

-- 2. Función de integridad: permite propietario y miembros activos del hogar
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

  if not public.is_household_member(v_hh, v_actor) then
    raise exception 'Solo miembros activos del hogar pueden gestionar actividades escolares y deportivas.';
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

-- 3. Políticas RLS compartidas entre propietario y miembros activos del hogar
drop policy if exists "schools_insert_owner" on public.schools;
drop policy if exists "schools_insert_member" on public.schools;
create policy "schools_insert_member"
  on public.schools for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "schools_update_owner" on public.schools;
drop policy if exists "schools_update_member" on public.schools;
create policy "schools_update_member"
  on public.schools for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "school_pickups_insert_owner" on public.school_pickups;
drop policy if exists "school_pickups_insert_member" on public.school_pickups;
create policy "school_pickups_insert_member"
  on public.school_pickups for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "school_pickups_update_owner" on public.school_pickups;
drop policy if exists "school_pickups_update_member" on public.school_pickups;
create policy "school_pickups_update_member"
  on public.school_pickups for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "sports_activities_insert_owner" on public.sports_activities;
drop policy if exists "sports_activities_insert_member" on public.sports_activities;
create policy "sports_activities_insert_member"
  on public.sports_activities for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "sports_activities_update_owner" on public.sports_activities;
drop policy if exists "sports_activities_update_member" on public.sports_activities;
create policy "sports_activities_update_member"
  on public.sports_activities for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "activity_exceptions_insert_owner" on public.activity_exceptions;
drop policy if exists "activity_exceptions_insert_member" on public.activity_exceptions;
create policy "activity_exceptions_insert_member"
  on public.activity_exceptions for insert to authenticated
  with check (created_by = auth.uid() and public.is_household_member(household_id));

drop policy if exists "activity_exceptions_update_owner" on public.activity_exceptions;
drop policy if exists "activity_exceptions_update_member" on public.activity_exceptions;
create policy "activity_exceptions_update_member"
  on public.activity_exceptions for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "activity_exceptions_delete_owner" on public.activity_exceptions;
drop policy if exists "activity_exceptions_delete_member" on public.activity_exceptions;
create policy "activity_exceptions_delete_member"
  on public.activity_exceptions for delete to authenticated
  using (public.is_household_member(household_id));
