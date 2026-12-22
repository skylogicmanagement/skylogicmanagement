create or replace function public.delete_operation_with_history(p_org_id uuid, p_operation_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  operation_row public.operations%rowtype;
  drone_row record;
  current_total numeric;
  current_since_maintenance numeric;
  document_paths text[];
  number_offset bigint;
  remaining_count bigint;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'operations.manage') then
    raise exception 'Not authorized to delete operations';
  end if;

  perform 1
  from public.operation_number_counters
  where org_id = p_org_id
  for update;
  if not found then
    raise exception 'Operation number counter was not found';
  end if;

  perform oa.id
  from public.operation_assets oa
  where oa.operation_id = p_operation_id and oa.org_id = p_org_id
  order by oa.id
  for update;

  perform aa.id
  from public.asset_assignments aa
  where aa.operation_id = p_operation_id and aa.org_id = p_org_id
  order by aa.id
  for update;

  select * into operation_row
  from public.operations
  where id = p_operation_id and org_id = p_org_id
  for update;
  if not found then
    raise exception 'Operation was not found';
  end if;

  if exists (
    select 1 from public.operation_assets
    where operation_id = p_operation_id and org_id = p_org_id and returned_at is null
  ) or exists (
    select 1 from public.asset_assignments
    where operation_id = p_operation_id and org_id = p_org_id and ended_at is null
  ) then
    raise exception 'Return all operation assets before deleting the operation';
  end if;

  select coalesce(array_agg(storage_path), array[]::text[])
  into document_paths
  from public.documents
  where operation_id = p_operation_id and org_id = p_org_id;

  perform set_config('app.allow_operation_history_delete', 'on', true);

  perform dd.asset_id
  from public.drone_details dd
  where dd.org_id = p_org_id
    and dd.asset_id in (
      select fl.drone_asset_id
      from public.flight_logs fl
      where fl.operation_id = p_operation_id and fl.org_id = p_org_id
    )
  order by dd.asset_id
  for update;

  for drone_row in
    select
      fl.drone_asset_id,
      sum(fl.flight_hours) as removed_total,
      coalesce(sum(fl.flight_hours) filter (
        where fl.logged_at >= coalesce((
          select max(coalesce(m.completed_at, m.performed_at))
          from public.maintenance_records m
          where m.asset_id = fl.drone_asset_id
            and m.org_id = p_org_id
            and m.status = 'completed'
        ), '-infinity'::timestamptz)
      ), 0) as removed_since_maintenance
    from public.flight_logs fl
    where fl.operation_id = p_operation_id and fl.org_id = p_org_id
    group by fl.drone_asset_id
  loop
    select total_flight_hours, hours_since_maintenance
    into current_total, current_since_maintenance
    from public.drone_details
    where asset_id = drone_row.drone_asset_id and org_id = p_org_id
    for update;
    if not found
      or current_total is null
      or current_since_maintenance is null
      or current_total < drone_row.removed_total
      or current_since_maintenance < drone_row.removed_since_maintenance then
      raise exception 'Drone flight-hour totals are inconsistent; operation was not deleted';
    end if;

    update public.drone_details
    set total_flight_hours = current_total - drone_row.removed_total,
        hours_since_maintenance = current_since_maintenance - drone_row.removed_since_maintenance
    where asset_id = drone_row.drone_asset_id and org_id = p_org_id;
  end loop;

  delete from public.flight_logs
  where operation_id = p_operation_id and org_id = p_org_id;
  delete from public.operation_assets
  where operation_id = p_operation_id and org_id = p_org_id;
  delete from public.asset_assignments
  where operation_id = p_operation_id and org_id = p_org_id;
  delete from public.documents
  where operation_id = p_operation_id and org_id = p_org_id;
  delete from public.operations
  where id = p_operation_id and org_id = p_org_id;

  select count(*) into remaining_count
  from public.operations
  where org_id = p_org_id;

  if remaining_count = 0 then
    delete from public.operation_number_counters
    where org_id = p_org_id;
  else
    select max(operation_number) + remaining_count + 1
    into number_offset
    from public.operations
    where org_id = p_org_id;

    update public.operations
    set operation_number = operation_number + number_offset
    where org_id = p_org_id;

    with numbered_operations as (
      select
        id,
        row_number() over (order by operation_number) as operation_number
      from public.operations
      where org_id = p_org_id
    )
    update public.operations operation
    set operation_number = numbered_operations.operation_number
    from numbered_operations
    where operation.id = numbered_operations.id;

    update public.operation_number_counters
    set last_number = remaining_count
    where org_id = p_org_id;
  end if;

  return document_paths;
end;
$$;

revoke all on function public.delete_operation_with_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_operation_with_history(uuid, uuid) to authenticated;
