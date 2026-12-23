drop trigger if exists add_drone_flight_hours on public.flight_logs;

create or replace function public.guard_drone_hours()
returns trigger
language plpgsql
as $$
begin
  if current_setting('app.allow_drone_hours_recalculation', true) = 'on' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if pg_trigger_depth() < 2
      and (new.total_flight_hours is not null or new.hours_since_maintenance is not null) then
      raise exception 'Flight-hour totals are derived from operation flight time';
    end if;
    return new;
  end if;

  if pg_trigger_depth() < 2 and (
    new.total_flight_hours is distinct from old.total_flight_hours
    or new.hours_since_maintenance is distinct from old.hours_since_maintenance
  ) then
    raise exception 'Flight-hour totals are derived from operation flight time';
  end if;

  return new;
end;
$$;

create or replace function public.sync_drone_operation_hours()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target record;
  last_service_at timestamptz;
begin
  for target in
    select distinct target_org_id, target_asset_id
    from (
      select
        old.org_id as target_org_id,
        old.drone_asset_id as target_asset_id
      where tg_op in ('DELETE', 'UPDATE')
      union
      select
        new.org_id as target_org_id,
        new.drone_asset_id as target_asset_id
      where tg_op in ('INSERT', 'UPDATE')
    ) targets
  loop
    if target.target_asset_id is null then
      continue;
    end if;

    select max(coalesce(m.completed_at, m.performed_at))
    into last_service_at
    from public.maintenance_records m
    where m.asset_id = target.target_asset_id
      and m.org_id = target.target_org_id
      and m.status = 'completed';

    update public.drone_details dd
    set
      total_flight_hours = coalesce((
        select sum(o.flight_time_minutes::numeric / 60)
        from public.operations o
        where o.org_id = target.target_org_id
          and o.drone_asset_id = target.target_asset_id
          and o.status <> 'cancelled'
          and o.flight_time_minutes is not null
      ), 0),
      hours_since_maintenance = coalesce((
        select sum(o.flight_time_minutes::numeric / 60)
        from public.operations o
        where o.org_id = target.target_org_id
          and o.drone_asset_id = target.target_asset_id
          and o.status <> 'cancelled'
          and o.flight_time_minutes is not null
          and (last_service_at is null or o.departure_at >= last_service_at)
      ), 0)
    where dd.asset_id = target.target_asset_id
      and dd.org_id = target.target_org_id;
  end loop;

  return coalesce(new, old);
end;
$$;

drop trigger if exists sync_drone_operation_hours_insert on public.operations;
drop trigger if exists sync_drone_operation_hours_update on public.operations;
drop trigger if exists sync_drone_operation_hours_delete on public.operations;
create trigger sync_drone_operation_hours_insert
after insert on public.operations
for each row execute function public.sync_drone_operation_hours();
create trigger sync_drone_operation_hours_update
after update of drone_asset_id, flight_time_minutes, status, departure_at on public.operations
for each row execute function public.sync_drone_operation_hours();
create trigger sync_drone_operation_hours_delete
after delete on public.operations
for each row execute function public.sync_drone_operation_hours();

select set_config('app.allow_drone_hours_recalculation', 'on', false);

update public.drone_details dd
set
  total_flight_hours = coalesce((
    select sum(o.flight_time_minutes::numeric / 60)
    from public.operations o
    where o.org_id = dd.org_id
      and o.drone_asset_id = dd.asset_id
      and o.status <> 'cancelled'
      and o.flight_time_minutes is not null
  ), 0),
  hours_since_maintenance = coalesce((
    select sum(o.flight_time_minutes::numeric / 60)
    from public.operations o
    where o.org_id = dd.org_id
      and o.drone_asset_id = dd.asset_id
      and o.status <> 'cancelled'
      and o.flight_time_minutes is not null
      and (
        not exists (
          select 1
          from public.maintenance_records m
          where m.asset_id = dd.asset_id
            and m.org_id = dd.org_id
            and m.status = 'completed'
        )
        or o.departure_at >= (
          select max(coalesce(m.completed_at, m.performed_at))
          from public.maintenance_records m
          where m.asset_id = dd.asset_id
            and m.org_id = dd.org_id
            and m.status = 'completed'
        )
      )
  ), 0);

select set_config('app.allow_drone_hours_recalculation', 'off', false);

create or replace function public.delete_operation_with_history(p_org_id uuid, p_operation_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  operation_row public.operations%rowtype;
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

create or replace function public.get_equipment_service_projection(
  p_org_id uuid,
  p_period_days integer default 90
)
returns table (
  asset_id uuid,
  asset_name text,
  internal_code text,
  plan_id uuid,
  plan_name text,
  total_flight_hours numeric,
  hours_since_maintenance numeric,
  interval_flight_hours numeric,
  hours_remaining numeric,
  recent_flight_hours numeric,
  average_daily_hours numeric,
  estimated_service_date date,
  last_maintenance_at date
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  period_days integer := coalesce(p_period_days, 90);
  period_start timestamptz;
  period_end timestamptz;
  local_today date := (now() at time zone 'America/Bogota')::date;
begin
  if auth.uid() is null
    or not (
      public.has_org_permission(p_org_id, 'maintenance.read')
      or public.has_org_permission(p_org_id, 'maintenance.manage')
    ) then
    raise exception 'Not authorized to consult equipment service projections';
  end if;
  if period_days not in (30, 60, 90) then
    raise exception 'Projection period must be 30, 60, or 90 days';
  end if;

  period_start := (local_today - (period_days - 1))::timestamp at time zone 'America/Bogota';
  period_end := (local_today + 1)::timestamp at time zone 'America/Bogota';

  return query
  with drone_base as (
    select
      a.id as asset_id,
      a.name as asset_name,
      a.internal_code,
      dd.total_flight_hours,
      dd.hours_since_maintenance,
      coalesce(latest_service.service_at::date, dd.last_maintenance_at) as last_maintenance_at,
      coalesce(
        latest_service.service_at,
        dd.last_maintenance_at::timestamp at time zone 'America/Bogota'
      ) as service_at
    from public.assets a
    left join public.drone_details dd
      on dd.asset_id = a.id and dd.org_id = a.org_id
    left join lateral (
      select coalesce(m.completed_at, m.performed_at) as service_at
      from public.maintenance_records m
      where m.org_id = a.org_id
        and m.asset_id = a.id
        and m.status = 'completed'
      order by coalesce(m.completed_at, m.performed_at) desc
      limit 1
    ) latest_service on true
    where a.org_id = p_org_id
      and a.active
      and a.asset_type_code = 'drone'
  ),
  hour_plans as (
    select d.*, p.id as plan_id, p.name as plan_name, p.interval_flight_hours
    from drone_base d
    join public.maintenance_plans p
      on p.org_id = p_org_id
      and p.asset_type_code = 'drone'
      and p.active
      and p.interval_flight_hours is not null
  ),
  recent_activity as (
    select
      o.drone_asset_id,
      sum(o.flight_time_minutes::numeric / 60) as recent_flight_hours
    from public.operations o
    where o.org_id = p_org_id
      and o.drone_asset_id is not null
      and o.flight_time_minutes is not null
      and o.status <> 'cancelled'
      and o.departure_at >= period_start
      and o.departure_at < period_end
    group by o.drone_asset_id
  ),
  measured as (
    select
      p.*,
      coalesce(r.recent_flight_hours, 0) as recent_flight_hours
    from hour_plans p
    left join recent_activity r on r.drone_asset_id = p.asset_id
  )
  select
    m.asset_id,
    m.asset_name,
    m.internal_code,
    m.plan_id,
    m.plan_name,
    m.total_flight_hours,
    m.hours_since_maintenance,
    m.interval_flight_hours,
    m.interval_flight_hours - m.hours_since_maintenance,
    m.recent_flight_hours,
    m.recent_flight_hours / period_days,
    case
      when m.interval_flight_hours - m.hours_since_maintenance > 0
        and m.recent_flight_hours > 0
        then local_today + ceil(
          (m.interval_flight_hours - m.hours_since_maintenance)
          / (m.recent_flight_hours / period_days)
        )::integer
      else null
    end,
    m.last_maintenance_at
  from measured m;
end;
$$;
