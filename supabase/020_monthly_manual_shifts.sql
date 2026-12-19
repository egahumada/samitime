-- ============================================================================
-- SAMITIME — TURNOS MANUALES MES A MES (MESES POSTERIORES EN BLANCO)
-- 1) Permite el modo 'manual' en shift_cycles además de 'forward', 'reverse', 'none'
-- 2) Actualiza get_household_shared_calendar_shifts y get_household_availability_summary
--    para que cuando el propietario usa el modo "Manual mes a mes" (name = 'Manual mes a mes'
--    o rotation_mode = 'manual'), solo se muestren los días designados explícitamente en
--    shift_corrections / shift_exceptions, manteniendo los meses posteriores en blanco.
-- Script aditivo, idempotente y sin pérdida de datos existentes.
-- ============================================================================

alter table public.shift_cycles
  drop constraint if exists shift_cycles_rotation_mode_chk;

alter table public.shift_cycles
  add constraint shift_cycles_rotation_mode_chk
  check (rotation_mode in ('forward', 'reverse', 'none', 'manual'));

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
  v_manual_cycle record;
  v_cycle record;
  v_cur date;
  v_diff int;
  v_cycle_day int;
  v_cycle_num int;
  v_steps int;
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
  v_rot text;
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

  select * into v_manual_cycle
  from public.shift_cycles
  where user_id = v_owner_id
    and is_active = true
    and (rotation_mode = 'manual' or name = 'Manual mes a mes')
  order by updated_at desc
  limit 1;

  v_cur := p_start_date;
  while v_cur <= least(p_end_date, p_start_date + 100) loop
    if v_manual_cycle.id is not null then
      if v_manual_cycle.shift_sharing_mode = 'none' then
        v_cur := v_cur + 1;
        continue;
      end if;

      v_has_corr := false;
      v_has_ex := false;
      v_ex_kind := null;
      v_notes := '';
      v_shift_type := null;
      v_label := null;
      v_start := '';
      v_end := '';

      select * into v_corr
      from public.shift_corrections
      where user_id = v_owner_id and correction_date = v_cur
      limit 1;

      if found then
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

      if v_shift_type is null then
        v_cur := v_cur + 1;
        continue;
      end if;

      v_is_work := (v_shift_type not in ('off', 'holiday'));
      shift_date := v_cur;
      cycle_day := null;
      cycle_number := null;
      is_work_day := v_is_work;

      if v_manual_cycle.shift_sharing_mode = 'availability_only' then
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
        has_correction := false;
        has_exception := v_has_ex;
        exception_kind := v_ex_kind;
        notes := v_notes;
      end if;

      return next;
      v_cur := v_cur + 1;
      continue;
    end if;

    select * into v_cycle
    from public.shift_cycles
    where user_id = v_owner_id
      and is_active = true
      and start_date <= v_cur
    order by start_date desc, updated_at desc
    limit 1;

    if not found or v_cycle.shift_sharing_mode = 'none' then
      v_cur := v_cur + 1;
      continue;
    end if;

    v_diff := v_cur - v_cycle.start_date;
    v_cycle_day := (v_diff % 8) + 1;
    v_cycle_num := floor(v_diff / 8.0)::int + 1;
    v_rot := coalesce(v_cycle.rotation_mode, 'none');

    if v_cycle_day <= 6 then
      v_base_el := v_cycle.pattern_days -> (v_cycle_day - 1);
      v_shift_type := coalesce(v_base_el ->> 'shiftType', 'morning');
      v_start := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_base_el ->> 'startTime', '') end;
      v_end := case when v_shift_type in ('off', 'holiday') then '' else coalesce(v_base_el ->> 'endTime', '') end;

      if v_cycle_num > 1 and v_rot in ('forward', 'reverse') and v_shift_type in ('morning', 'afternoon', 'night') then
        v_steps := (v_cycle_num - 1) % 3;
        if v_steps > 0 then
          if v_rot = 'forward' then
            v_shift_type := case v_shift_type
              when 'morning' then case when v_steps = 1 then 'afternoon' else 'night' end
              when 'afternoon' then case when v_steps = 1 then 'night' else 'morning' end
              when 'night' then case when v_steps = 1 then 'morning' else 'afternoon' end
            end;
          else
            v_shift_type := case v_shift_type
              when 'morning' then case when v_steps = 1 then 'night' else 'afternoon' end
              when 'night' then case when v_steps = 1 then 'afternoon' else 'morning' end
              when 'afternoon' then case when v_steps = 1 then 'morning' else 'night' end
            end;
          end if;
          v_start := case v_shift_type
            when 'morning' then '07:00'
            when 'afternoon' then '15:00'
            when 'night' then '23:00'
            else ''
          end;
          v_end := case v_shift_type
            when 'morning' then '15:00'
            when 'afternoon' then '23:00'
            when 'night' then '07:00'
            else ''
          end;
        end if;
      end if;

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
revoke all on function public.get_household_shared_calendar_shifts(uuid, date, date) from public;
grant execute on function public.get_household_shared_calendar_shifts(uuid, date, date) to authenticated;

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
security definer
set search_path = public
as $$
begin
  return query
  select
    s.shift_date as availability_date,
    case when s.is_work_day then 'unavailable' else 'available' end as availability_status
  from public.get_household_shared_calendar_shifts(p_household_id, p_start_date, p_end_date) s;
end;
$$;

revoke all on function public.get_household_availability_summary(uuid, date, date) from anon;
revoke all on function public.get_household_availability_summary(uuid, date, date) from public;
grant execute on function public.get_household_availability_summary(uuid, date, date) to authenticated;
