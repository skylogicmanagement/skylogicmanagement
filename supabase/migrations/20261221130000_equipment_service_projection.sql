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
    select
      d.*,
      p.id as plan_id,
      p.name as plan_name,
      p.interval_flight_hours
    from drone_base d
    join public.maintenance_plans p
      on p.org_id = p_org_id
      and p.asset_type_code = 'drone'
      and p.active
      and p.interval_flight_hours is not null
  ),
  recent_activity as (
    select
      activity.drone_asset_id,
      sum(activity.flight_hours) as recent_flight_hours
    from (
      select fl.drone_asset_id, fl.flight_hours
      from public.flight_logs fl
      where fl.org_id = p_org_id
        and fl.logged_at >= period_start
        and fl.logged_at < period_end
        and not exists (
          select 1
          from public.operations o
          where o.id = fl.operation_id
            and o.org_id = fl.org_id
            and o.drone_asset_id = fl.drone_asset_id
            and o.flight_time_minutes is not null
        )
      union all
      select o.drone_asset_id, o.flight_time_minutes::numeric / 60
      from public.operations o
      where o.org_id = p_org_id
        and o.drone_asset_id is not null
        and o.flight_time_minutes is not null
        and o.status <> 'cancelled'
        and o.departure_at >= period_start
        and o.departure_at < period_end
        and not exists (
          select 1
          from public.flight_logs fl
          where fl.org_id = o.org_id
            and fl.operation_id = o.id
            and fl.drone_asset_id = o.drone_asset_id
        )
    ) activity
    group by activity.drone_asset_id
  ),
  unlogged_operation_hours as (
    select
      o.drone_asset_id,
      sum(o.flight_time_minutes::numeric / 60) as total_hours,
      sum(o.flight_time_minutes::numeric / 60) filter (
        where b.service_at is null or o.departure_at > b.service_at
      ) as since_service_hours
    from public.operations o
    join drone_base b
      on b.asset_id = o.drone_asset_id
    where o.org_id = p_org_id
      and o.drone_asset_id is not null
      and o.flight_time_minutes is not null
      and o.status <> 'cancelled'
      and not exists (
        select 1
        from public.flight_logs fl
        where fl.org_id = o.org_id
          and fl.operation_id = o.id
          and fl.drone_asset_id = o.drone_asset_id
      )
    group by o.drone_asset_id, b.service_at
  ),
  meters as (
    select
      p.*,
      case
        when p.total_flight_hours is null and u.total_hours is null then null
        else coalesce(p.total_flight_hours, 0) + coalesce(u.total_hours, 0)
      end as current_total_hours,
      case
        when p.hours_since_maintenance is null
          and u.since_service_hours is null
          and p.service_at is null then null
        else coalesce(p.hours_since_maintenance, 0) + coalesce(u.since_service_hours, 0)
      end as current_service_hours,
      coalesce(r.recent_flight_hours, 0) as recent_flight_hours
    from hour_plans p
    left join unlogged_operation_hours u on u.drone_asset_id = p.asset_id
    left join recent_activity r on r.drone_asset_id = p.asset_id
  ),
  remaining as (
    select
      m.*,
      case
        when m.current_service_hours is null then null
        else m.interval_flight_hours - m.current_service_hours
      end as hours_remaining
    from meters m
  )
  select
    r.asset_id,
    r.asset_name,
    r.internal_code,
    r.plan_id,
    r.plan_name,
    r.current_total_hours,
    r.current_service_hours,
    r.interval_flight_hours,
    r.hours_remaining,
    r.recent_flight_hours,
    r.recent_flight_hours / period_days,
    case
      when r.hours_remaining > 0 and r.recent_flight_hours > 0
        then local_today + ceil(r.hours_remaining / (r.recent_flight_hours / period_days))::integer
      else null
    end,
    r.last_maintenance_at
  from remaining r
  order by r.hours_remaining nulls last, r.asset_name, r.plan_name;
end;
$$;

revoke all on function public.get_equipment_service_projection(uuid, integer) from public, anon;
grant execute on function public.get_equipment_service_projection(uuid, integer) to authenticated;
