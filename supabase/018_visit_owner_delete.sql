-- ============================================================================
-- SAMITIME — ELIMINACIÓN SEGURA DE VISITAS / PROPUESTAS (SOLO PROPIETARIO)
-- Permite al propietario eliminar permanentemente una propuesta o visita
-- ingresada por error mediante RPC SECURITY DEFINER sin abrir DELETE directo.
-- Los miembros nunca pueden eliminar visitas ni historial.
-- ============================================================================

create or replace function public.delete_visit_proposal(p_visit_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_visit record;
begin
  if v_actor is null then
    raise exception 'Autenticación requerida.';
  end if;

  if p_visit_id is null then
    raise exception 'Visita inválida.';
  end if;

  select * into v_visit
  from public.visits
  where id = p_visit_id;

  if not found then
    return false;
  end if;

  if not public.is_household_member(v_visit.household_id, v_actor)
     or not public.is_household_owner(v_visit.household_id, v_actor) then
    raise exception 'Solo el propietario puede eliminar visitas o propuestas.';
  end if;

  insert into public.audit_logs (household_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    v_visit.household_id,
    v_actor,
    'visit.deleted',
    'visit',
    v_visit.id,
    jsonb_build_object('visit_date', v_visit.visit_date, 'end_date', v_visit.end_date, 'status', v_visit.status)
  );

  delete from public.notifications
  where household_id = v_visit.household_id
    and entity_type = 'visit'
    and entity_id = v_visit.id;

  delete from public.visits
  where id = v_visit.id;

  return true;
end;
$$;

revoke all on function public.delete_visit_proposal(uuid) from anon, public;
grant execute on function public.delete_visit_proposal(uuid) to authenticated;
