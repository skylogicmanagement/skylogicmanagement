alter table public.farms
  add column total_area_ha numeric(12, 3),
  add constraint farms_total_area_nonnegative
    check (total_area_ha is null or total_area_ha >= 0);

alter table public.operations
  add column task_type text,
  add column area_mu numeric(12, 3),
  add column total_amount numeric(12, 3),
  add column amount_unit text,
  add column usage_per_mu numeric(12, 3),
  add column flight_time_seconds integer,
  add constraint operations_area_mu_nonnegative
    check (area_mu is null or area_mu >= 0),
  add constraint operations_total_amount_nonnegative
    check (total_amount is null or total_amount >= 0),
  add constraint operations_usage_per_mu_nonnegative
    check (usage_per_mu is null or usage_per_mu >= 0),
  add constraint operations_flight_time_seconds_nonnegative
    check (flight_time_seconds is null or flight_time_seconds >= 0);

create table public.operation_flight_segments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  operation_id uuid not null,
  segment_number integer not null check (segment_number > 0),
  drone_asset_id uuid,
  pilot_id uuid,
  battery_asset_id uuid,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  flight_time_seconds integer not null check (flight_time_seconds >= 0),
  task_type text,
  area_mu numeric(12, 3) check (area_mu is null or area_mu >= 0),
  total_amount numeric(12, 3) check (total_amount is null or total_amount >= 0),
  amount_unit text,
  usage_per_mu numeric(12, 3) check (usage_per_mu is null or usage_per_mu >= 0),
  battery_start_level numeric(5, 2) check (battery_start_level is null or battery_start_level between 0 and 100),
  battery_end_level numeric(5, 2) check (battery_end_level is null or battery_end_level between 0 and 100),
  battery_serial_number text,
  speed_ms numeric(8, 2) check (speed_ms is null or speed_ms >= 0),
  height_m numeric(8, 2) check (height_m is null or height_m >= 0),
  row_spacing numeric(8, 2) check (row_spacing is null or row_spacing >= 0),
  body_code text,
  plot_id text,
  created_at timestamptz not null default now(),
  check (ended_at >= started_at),
  unique (operation_id, segment_number),
  constraint operation_flight_segments_operation_fk
    foreign key (operation_id, org_id) references public.operations(id, org_id) on delete cascade,
  foreign key (drone_asset_id, org_id) references public.assets(id, org_id),
  foreign key (pilot_id, org_id) references public.pilots(id, org_id),
  foreign key (battery_asset_id, org_id) references public.assets(id, org_id)
);

create index operation_flight_segments_battery_date_idx
  on public.operation_flight_segments (org_id, battery_asset_id, ended_at desc)
  where battery_asset_id is not null;

create or replace function public.recalculate_drone_operation_hours(
  p_org_id uuid,
  p_drone_asset_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  last_service_at timestamptz;
begin
  select max(coalesce(m.completed_at, m.performed_at))
  into last_service_at
  from public.maintenance_records m
  where m.asset_id = p_drone_asset_id
    and m.org_id = p_org_id
    and m.status = 'completed';

  update public.drone_details dd
  set total_flight_hours = coalesce((
        select sum(flight.flight_hours)
        from (
          select
            coalesce(o.flight_time_seconds::numeric / 3600, o.flight_time_minutes::numeric / 60) as flight_hours
          from public.operations o
          where o.org_id = p_org_id
            and o.drone_asset_id = p_drone_asset_id
            and o.status <> 'cancelled'
            and not exists (
              select 1 from public.operation_flight_segments s
              where s.org_id = o.org_id and s.operation_id = o.id
            )
          union all
          select s.flight_time_seconds::numeric / 3600
          from public.operation_flight_segments s
          join public.operations o on o.id = s.operation_id and o.org_id = s.org_id
          where s.org_id = p_org_id
            and s.drone_asset_id = p_drone_asset_id
            and o.status <> 'cancelled'
        ) flight
      ), 0),
      hours_since_maintenance = coalesce((
        select sum(flight.flight_hours)
        from (
          select
            coalesce(o.flight_time_seconds::numeric / 3600, o.flight_time_minutes::numeric / 60) as flight_hours,
            o.departure_at as flight_at
          from public.operations o
          where o.org_id = p_org_id
            and o.drone_asset_id = p_drone_asset_id
            and o.status <> 'cancelled'
            and not exists (
              select 1 from public.operation_flight_segments s
              where s.org_id = o.org_id and s.operation_id = o.id
            )
          union all
          select s.flight_time_seconds::numeric / 3600, s.started_at
          from public.operation_flight_segments s
          join public.operations o on o.id = s.operation_id and o.org_id = s.org_id
          where s.org_id = p_org_id
            and s.drone_asset_id = p_drone_asset_id
            and o.status <> 'cancelled'
        ) flight
        where last_service_at is null or flight.flight_at >= last_service_at
      ), 0)
  where dd.asset_id = p_drone_asset_id and dd.org_id = p_org_id;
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
begin
  for target in
    select distinct target_org_id, target_asset_id
    from (
      select old.org_id as target_org_id, old.drone_asset_id as target_asset_id
      where tg_op in ('DELETE', 'UPDATE')
      union
      select new.org_id as target_org_id, new.drone_asset_id as target_asset_id
      where tg_op in ('INSERT', 'UPDATE')
    ) targets
  loop
    if target.target_asset_id is not null then
      perform public.recalculate_drone_operation_hours(target.target_org_id, target.target_asset_id);
    end if;
  end loop;
  return coalesce(new, old);
end;
$$;

create function public.sync_drone_segment_hours()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target record;
begin
  for target in
    select distinct target_org_id, target_asset_id
    from (
      select old.org_id as target_org_id, old.drone_asset_id as target_asset_id
      where tg_op in ('DELETE', 'UPDATE')
      union
      select new.org_id as target_org_id, new.drone_asset_id as target_asset_id
      where tg_op in ('INSERT', 'UPDATE')
    ) targets
  loop
    if target.target_asset_id is not null then
      perform public.recalculate_drone_operation_hours(target.target_org_id, target.target_asset_id);
    end if;
  end loop;
  return coalesce(new, old);
end;
$$;

revoke all on function public.recalculate_drone_operation_hours(uuid, uuid) from public, anon, authenticated;
revoke all on function public.sync_drone_segment_hours() from public, anon, authenticated;

create trigger sync_drone_segment_hours
after insert or update or delete on public.operation_flight_segments
for each row execute function public.sync_drone_segment_hours();

alter table public.operation_flight_segments enable row level security;
alter table public.operation_flight_segments force row level security;

create policy operation_flight_segments_read
  on public.operation_flight_segments for select to authenticated
  using (
    public.has_org_permission(org_id, 'operations.read')
    or public.has_org_permission(org_id, 'operations.manage')
    or public.has_org_permission(org_id, 'reports.read')
  );

revoke all on public.operation_flight_segments from public, anon, authenticated;
grant select on public.operation_flight_segments to authenticated;

create table public.operation_import_batches (
  org_id uuid not null references public.organizations(id),
  import_hash text not null,
  source_filename text not null,
  imported_by uuid not null references auth.users(id),
  imported_at timestamptz not null default now(),
  primary key (org_id, import_hash)
);

revoke all on public.operation_import_batches from public, anon, authenticated;

create function public.import_excel_operations(
  p_org_id uuid,
  p_import_hash text,
  p_source_filename text,
  p_operations jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  operation_data jsonb;
  segment_data jsonb;
  resolved_segments jsonb;
  farm_id uuid;
  pilot_id uuid;
  drone_id uuid;
  battery_id uuid;
  created_operation_id uuid;
  farm_name text;
  pilot_name text;
  battery_serial text;
  asset_type text;
  generated_code text;
  segment_number integer;
  total_seconds integer;
  distinct_drone_count integer;
  distinct_pilot_count integer;
  single_drone_id uuid;
  single_pilot_id uuid;
  imported_count integer := 0;
  farm_area_ha numeric;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'operations.manage') then
    raise exception 'Not authorized to import operations for this organization';
  end if;
  if p_import_hash is null or p_import_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid workbook import identifier';
  end if;
  if p_operations is null or jsonb_typeof(p_operations) is distinct from 'array'
    or coalesce(jsonb_array_length(p_operations), 0) = 0 then
    raise exception 'The workbook contains no operations to import';
  end if;
  if exists (
    select 1 from public.operation_import_batches
    where org_id = p_org_id and import_hash = p_import_hash
  ) then
    raise exception 'This workbook has already been imported';
  end if;

  insert into public.operation_import_batches (org_id, import_hash, source_filename, imported_by)
  values (p_org_id, p_import_hash, left(coalesce(nullif(btrim(p_source_filename), ''), 'Excel workbook'), 255), auth.uid());

  for operation_data in select value from jsonb_array_elements(p_operations)
  loop
    farm_name := nullif(btrim(operation_data->>'farmName'), '');
    if farm_name is null or jsonb_typeof(operation_data->'segments') is distinct from 'array'
      or coalesce(jsonb_array_length(operation_data->'segments'), 0) = 0 then
      raise exception 'An imported operation is missing its location or flight segments';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || lower(farm_name), 0));
    select id, total_area_ha into farm_id, farm_area_ha
    from public.farms
    where org_id = p_org_id and lower(btrim(name)) = lower(farm_name)
    order by active desc, created_at
    limit 1
    for update;

    if farm_id is null then
      insert into public.farms (org_id, name, total_area_ha)
      values (p_org_id, farm_name, nullif(operation_data->>'farmAreaHa', '')::numeric)
      returning id, total_area_ha into farm_id, farm_area_ha;
    elsif farm_area_ha is null and nullif(operation_data->>'farmAreaHa', '') is not null then
      update public.farms
      set total_area_ha = (operation_data->>'farmAreaHa')::numeric
      where id = farm_id and org_id = p_org_id
      returning total_area_ha into farm_area_ha;
    end if;

    resolved_segments := '[]'::jsonb;
    distinct_drone_count := 0;
    distinct_pilot_count := 0;
    single_drone_id := null;
    single_pilot_id := null;
    total_seconds := 0;
    segment_number := 0;

    for segment_data in select value from jsonb_array_elements(operation_data->'segments')
    loop
      segment_number := segment_number + 1;
      drone_id := nullif(segment_data->>'droneAssetId', '')::uuid;
      pilot_id := null;
      pilot_name := nullif(btrim(segment_data->>'pilotName'), '');

      if drone_id is not null then
        if not exists (
          select 1 from public.assets
          where id = drone_id and org_id = p_org_id and asset_type_code = 'drone' and active
        ) then
          raise exception 'The selected aircraft is not an active drone in this organization';
        end if;
        if distinct_drone_count = 0 then
          distinct_drone_count := 1;
          single_drone_id := drone_id;
        elsif single_drone_id is distinct from drone_id then
          distinct_drone_count := 2;
        end if;
      end if;

      if pilot_name is not null then
        perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':pilot:' || lower(pilot_name), 0));
        select id into pilot_id
        from public.pilots
        where org_id = p_org_id and lower(btrim(full_name)) = lower(pilot_name)
        order by active desc, created_at
        limit 1
        for update;
        if pilot_id is null then
          insert into public.pilots (org_id, full_name)
          values (p_org_id, pilot_name)
          returning id into pilot_id;
        end if;
        if distinct_pilot_count = 0 then
          distinct_pilot_count := 1;
          single_pilot_id := pilot_id;
        elsif single_pilot_id is distinct from pilot_id then
          distinct_pilot_count := 2;
        end if;
      end if;

      total_seconds := total_seconds + coalesce(nullif(segment_data->>'flightTimeSeconds', '')::integer, 0);
      resolved_segments := resolved_segments || jsonb_build_array(
        jsonb_set(
          jsonb_set(segment_data, '{resolvedDroneId}', coalesce(to_jsonb(drone_id::text), 'null'::jsonb), true),
          '{resolvedPilotId}', coalesce(to_jsonb(pilot_id::text), 'null'::jsonb), true
        )
      );
    end loop;

    insert into public.operations (
      org_id, farm_id, municipality, field_location, status, operator_user_id,
      departure_at, operation_ended_at, drone_asset_id, pilot_id,
      flight_time_minutes, flight_time_seconds, task_type, area_ha, area_mu,
      total_amount, amount_unit, usage_per_mu
    )
    values (
      p_org_id,
      farm_id,
      null,
      farm_name,
      'completed',
      auth.uid(),
      (operation_data->>'startedAt')::timestamptz,
      (operation_data->>'endedAt')::timestamptz,
      case when distinct_drone_count = 1 then single_drone_id else null end,
      case when distinct_pilot_count = 1 then single_pilot_id else null end,
      total_seconds / 60,
      total_seconds,
      nullif(btrim(operation_data->>'taskType'), ''),
      nullif(operation_data->>'farmAreaHa', '')::numeric,
      nullif(operation_data->>'areaMu', '')::numeric,
      nullif(operation_data->>'totalAmount', '')::numeric,
      nullif(btrim(operation_data->>'amountUnit'), ''),
      nullif(operation_data->>'usagePerMu', '')::numeric
    )
    returning id into created_operation_id;

    segment_number := 0;
    for segment_data in select value from jsonb_array_elements(resolved_segments)
    loop
      segment_number := segment_number + 1;
      drone_id := nullif(segment_data->>'resolvedDroneId', '')::uuid;
      pilot_id := nullif(segment_data->>'resolvedPilotId', '')::uuid;
      battery_id := null;
      battery_serial := nullif(btrim(segment_data->>'batterySerialNumber'), '');

      if battery_serial is not null then
        perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':battery:' || lower(battery_serial), 0));
        select id, asset_type_code into battery_id, asset_type
        from public.assets
        where org_id = p_org_id and lower(btrim(serial_number)) = lower(battery_serial)
        order by active desc, created_at
        limit 1
        for update;
        if battery_id is not null and asset_type <> 'battery' then
          raise exception 'Serial number % already belongs to a non-battery asset', battery_serial;
        end if;
        if battery_id is null then
          generated_code := 'BAT-IMP-' || upper(substr(md5(lower(battery_serial)), 1, 16));
          insert into public.assets (
            org_id, asset_type_code, internal_code, name, serial_number, status
          )
          values (
            p_org_id, 'battery', generated_code, 'Batería ' || battery_serial,
            battery_serial, 'available'
          )
          returning id into battery_id;
        end if;
      end if;

      insert into public.operation_flight_segments (
        org_id, operation_id, segment_number, drone_asset_id, pilot_id, battery_asset_id,
        started_at, ended_at, flight_time_seconds, task_type, area_mu, total_amount,
        amount_unit, usage_per_mu, battery_start_level, battery_end_level,
        battery_serial_number, speed_ms, height_m, row_spacing, body_code, plot_id
      )
      values (
        p_org_id,
        created_operation_id,
        segment_number,
        drone_id,
        pilot_id,
        battery_id,
        (segment_data->>'startedAt')::timestamptz,
        (segment_data->>'endedAt')::timestamptz,
        coalesce(nullif(segment_data->>'flightTimeSeconds', '')::integer, 0),
        nullif(btrim(segment_data->>'taskType'), ''),
        nullif(segment_data->>'areaMu', '')::numeric,
        nullif(segment_data->>'totalAmount', '')::numeric,
        nullif(btrim(segment_data->>'amountUnit'), ''),
        nullif(segment_data->>'usagePerMu', '')::numeric,
        nullif(segment_data->>'batteryStartLevel', '')::numeric,
        nullif(segment_data->>'batteryEndLevel', '')::numeric,
        battery_serial,
        nullif(segment_data->>'speedMs', '')::numeric,
        nullif(segment_data->>'heightM', '')::numeric,
        nullif(segment_data->>'rowSpacing', '')::numeric,
        nullif(btrim(segment_data->>'bodyCode'), ''),
        nullif(btrim(segment_data->>'plotId'), '')
      );
    end loop;

    imported_count := imported_count + 1;
  end loop;

  return imported_count;
end;
$$;

revoke all on function public.import_excel_operations(uuid, text, text, jsonb) from public, anon;
grant execute on function public.import_excel_operations(uuid, text, text, jsonb) to authenticated;

create function public.get_battery_operation_stats(p_org_id uuid)
returns table (
  battery_asset_id uuid,
  battery_name text,
  battery_serial_number text,
  flight_hours numeric,
  last_battery_level numeric,
  last_flight_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not (
    public.has_org_permission(p_org_id, 'operations.read')
    or public.has_org_permission(p_org_id, 'operations.manage')
    or public.has_org_permission(p_org_id, 'reports.read')
  ) then
    raise exception 'Not authorized to read battery operation statistics';
  end if;

  return query
  select
    a.id,
    a.name,
    a.serial_number,
    sum(s.flight_time_seconds)::numeric / 3600,
    latest.battery_end_level,
    latest.ended_at
  from public.operation_flight_segments s
  join public.assets a on a.id = s.battery_asset_id and a.org_id = s.org_id
  left join lateral (
    select segment.battery_end_level, segment.ended_at
    from public.operation_flight_segments segment
    where segment.org_id = p_org_id
      and segment.battery_asset_id = a.id
      and segment.battery_end_level is not null
    order by segment.ended_at desc, segment.created_at desc
    limit 1
  ) latest on true
  where s.org_id = p_org_id and s.battery_asset_id is not null
  group by a.id, a.name, a.serial_number, latest.battery_end_level, latest.ended_at
  order by a.name;
end;
$$;

revoke all on function public.get_battery_operation_stats(uuid) from public, anon;
grant execute on function public.get_battery_operation_stats(uuid) to authenticated;
