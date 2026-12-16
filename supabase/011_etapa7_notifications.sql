-- ============================================================================
-- SAMITIME — ETAPA 7: Notificaciones internas, preferencias y RLS estricto
-- Ejecutar en Supabase -> SQL Editor (después de 001, 003, 005, 007 y 009)
-- ============================================================================

-- 1. PREFERENCIAS DE NOTIFICACIONES POR USUARIO
create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  new_proposal boolean not null default true,
  proposal_response boolean not null default true,
  change_request boolean not null default true,
  visit_confirmed boolean not null default true,
  visit_cancelled boolean not null default true,
  upcoming_visit boolean not null default true,
  relevant_activity boolean not null default true,
  browser_notifications_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_notification_preferences_updated_at on public.notification_preferences;
create trigger trg_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

-- 2. BANDEJA DE NOTIFICACIONES INTERNAS POR USUARIO (con deduplicación única)
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  category text not null
    check (category in (
      'new_proposal',
      'proposal_response',
      'change_request',
      'visit_confirmed',
      'visit_cancelled',
      'upcoming_visit',
      'relevant_activity'
    )),
  title text not null check (char_length(trim(title)) > 0),
  body text not null default '',
  event_date date,
  event_time text,
  target_route text not null default 'visitas'
    check (target_route in ('inicio', 'calendario', 'visitas', 'actividades', 'configuracion')),
  entity_type text not null default '',
  entity_id uuid,
  dedupe_key text not null check (char_length(trim(dedupe_key)) > 0),
  metadata jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);

create index if not exists idx_notifications_user_created
  on public.notifications (user_id, created_at desc);

create index if not exists idx_notifications_user_unread
  on public.notifications (user_id, read_at)
  where read_at is null;

-- 3. FUNCIÓN AUXILIAR: VERIFICAR SI EL DESTINATARIO TIENE ACTIVA LA CATEGORÍA
create or replace function public.is_notification_category_enabled(
  p_user_id uuid,
  p_category text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pref record;
begin
  select * into v_pref
  from public.notification_preferences
  where user_id = p_user_id;

  if not found then
    return true;
  end if;

  case p_category
    when 'new_proposal' then return coalesce(v_pref.new_proposal, true);
    when 'proposal_response' then return coalesce(v_pref.proposal_response, true);
    when 'change_request' then return coalesce(v_pref.change_request, true);
    when 'visit_confirmed' then return coalesce(v_pref.visit_confirmed, true);
    when 'visit_cancelled' then return coalesce(v_pref.visit_cancelled, true);
    when 'upcoming_visit' then return coalesce(v_pref.upcoming_visit, true);
    when 'relevant_activity' then return coalesce(v_pref.relevant_activity, true);
    else return true;
  end case;
end;
$$;

-- 4. TRIGGER: GENERAR NOTIFICACIONES AL REGISTRAR EVENTOS DE VISITAS (solo al otro miembro)
create or replace function public.notify_household_on_visit_event()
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

  if new.action = 'sent_proposal' then
    v_category := 'new_proposal';
    v_title := 'Nueva propuesta de visita';
    v_body := format('%s envió una propuesta para el %s (%s).', v_actor_name, to_char(v_visit.visit_date, 'DD/MM/YYYY'), v_time_text);
  elsif new.action = 'accepted_digital' then
    v_category := 'visit_confirmed';
    v_title := 'Visita confirmada digitalmente';
    v_body := format('%s aceptó la visita del %s (%s).', v_actor_name, to_char(v_visit.visit_date, 'DD/MM/YYYY'), v_time_text);
  elsif new.action = 'accepted_external' then
    v_category := 'visit_confirmed';
    v_title := 'Acuerdo externo confirmado';
    v_body := format('%s registró acuerdo confirmado para el %s (%s).', v_actor_name, to_char(v_visit.visit_date, 'DD/MM/YYYY'), v_time_text);
  elsif new.action = 'rejected' then
    v_category := 'proposal_response';
    v_title := 'Propuesta rechazada';
    v_body := format('%s rechazó la propuesta del %s (%s).', v_actor_name, to_char(v_visit.visit_date, 'DD/MM/YYYY'), v_time_text);
  elsif new.action in ('change_requested', 'new_version_proposed') then
    v_category := 'change_request';
    v_title := 'Solicitud de cambio en visita';
    v_body := format('%s propuso un cambio para el %s (%s).', v_actor_name, to_char(v_visit.visit_date, 'DD/MM/YYYY'), v_time_text);
  elsif new.action = 'cancelled' then
    v_category := 'visit_cancelled';
    v_title := 'Visita cancelada';
    v_body := format('%s canceló la visita del %s (%s).', v_actor_name, to_char(v_visit.visit_date, 'DD/MM/YYYY'), v_time_text);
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

drop trigger if exists trg_visit_events_notify on public.visit_events;
create trigger trg_visit_events_notify
  after insert on public.visit_events
  for each row execute function public.notify_household_on_visit_event();

-- 5. TRIGGER: NOTIFICAR ACTIVIDADES DEPORTIVAS O EXCEPCIONES RELEVANTES AL OTRO MIEMBRO
create or replace function public.notify_household_on_relevant_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member record;
  v_title text;
  v_body text;
  v_date date;
  v_time text;
  v_dedupe text;
begin
  if tg_table_name = 'sports_activities' then
    if new.activity_type not in ('match', 'special') and tg_op = 'INSERT' then
      return new;
    end if;
    v_date := new.activity_date;
    v_time := coalesce(new.start_time, '') || '–' || coalesce(new.end_time, '');
    v_title := case when new.activity_type = 'match' then 'Partido programado' else 'Actividad deportiva relevante' end;
    v_body := format('%s el %s (%s)%s.', new.title, to_char(v_date, 'DD/MM/YYYY'), v_time,
      case when coalesce(new.location, '') <> '' then ' en ' || new.location else '' end);
    v_dedupe := 'sport:' || new.id::text || ':' || coalesce(new.updated_at::text, now()::text);
  elsif tg_table_name = 'activity_exceptions' then
    v_date := new.exception_date;
    v_time := coalesce(new.override_start_time, '');
    v_title := case when new.action = 'cancelled' then 'Actividad suspendida' else 'Cambio en actividad familiar' end;
    v_body := format('Cambio puntual para el %s%s.', to_char(v_date, 'DD/MM/YYYY'),
      case when coalesce(new.notes, '') <> '' then ': ' || new.notes else '' end);
    v_dedupe := 'act_ex:' || new.id::text || ':' || coalesce(new.updated_at::text, now()::text);
  else
    return new;
  end if;

  for v_member in
    select hm.user_id
    from public.household_members hm
    where hm.household_id = new.household_id
      and hm.status = 'active'
      and hm.user_id <> new.created_by
  loop
    if public.is_notification_category_enabled(v_member.user_id, 'relevant_activity') then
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
        dedupe_key
      ) values (
        v_member.user_id,
        new.household_id,
        'relevant_activity',
        v_title,
        v_body,
        v_date,
        v_time,
        'actividades',
        tg_table_name,
        new.id,
        v_dedupe
      )
      on conflict (user_id, dedupe_key) do nothing;
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists trg_sports_activities_notify on public.sports_activities;
create trigger trg_sports_activities_notify
  after insert on public.sports_activities
  for each row execute function public.notify_household_on_relevant_activity();

drop trigger if exists trg_activity_exceptions_notify on public.activity_exceptions;
create trigger trg_activity_exceptions_notify
  after insert or update on public.activity_exceptions
  for each row execute function public.notify_household_on_relevant_activity();

-- 6. PERMISOS Y ROW LEVEL SECURITY (RLS)
revoke all on public.notification_preferences, public.notifications from anon;

grant select, insert, update on public.notification_preferences to authenticated;
grant select, insert, update on public.notifications to authenticated;

alter table public.notification_preferences enable row level security;
alter table public.notifications enable row level security;

-- POLÍTICAS: notification_preferences
drop policy if exists "notification_preferences_select_own" on public.notification_preferences;
create policy "notification_preferences_select_own"
  on public.notification_preferences
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "notification_preferences_insert_own" on public.notification_preferences;
create policy "notification_preferences_insert_own"
  on public.notification_preferences
  for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "notification_preferences_update_own" on public.notification_preferences;
create policy "notification_preferences_update_own"
  on public.notification_preferences
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- POLÍTICAS: notifications (cada usuario solo lee y marca sus propias notificaciones)
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "notifications_insert_own" on public.notifications;
create policy "notifications_insert_own"
  on public.notifications
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and (household_id is null or public.is_household_member(household_id))
  );

drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own"
  on public.notifications
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on function public.is_notification_category_enabled(uuid, text) from anon;
grant execute on function public.is_notification_category_enabled(uuid, text) to authenticated;
