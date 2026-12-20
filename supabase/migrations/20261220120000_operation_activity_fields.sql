alter table public.operations
  add column drone_asset_id uuid,
  add column pilot_id uuid,
  add column operation_ended_at timestamptz,
  add column takeoff_count integer,
  add column flight_time_minutes integer,
  add column volume_l_ha numeric(12, 3),
  add column total_liters numeric(12, 3),
  add column mixture text,
  add column area_ha numeric(12, 3),
  add column temperature_c numeric(6, 2),
  add column relative_humidity numeric(5, 2),
  add column kp numeric(10, 2),
  add column speed_ms numeric(8, 2),
  add column average_altitude_m numeric(8, 2),
  add column supervisor_name text,
  add column equipper_name text,
  add constraint operations_drone_fk
    foreign key (drone_asset_id, org_id) references public.assets(id, org_id),
  add constraint operations_pilot_fk
    foreign key (pilot_id, org_id) references public.pilots(id, org_id),
  add constraint operations_takeoff_count_nonnegative
    check (takeoff_count is null or takeoff_count >= 0),
  add constraint operations_flight_time_nonnegative
    check (flight_time_minutes is null or flight_time_minutes >= 0),
  add constraint operations_volume_nonnegative
    check (volume_l_ha is null or volume_l_ha >= 0),
  add constraint operations_total_liters_nonnegative
    check (total_liters is null or total_liters >= 0),
  add constraint operations_area_nonnegative
    check (area_ha is null or area_ha >= 0),
  add constraint operations_humidity_range
    check (relative_humidity is null or relative_humidity between 0 and 100),
  add constraint operations_kp_nonnegative
    check (kp is null or kp >= 0),
  add constraint operations_speed_nonnegative
    check (speed_ms is null or speed_ms >= 0),
  add constraint operations_altitude_nonnegative
    check (average_altitude_m is null or average_altitude_m >= 0);

create index operations_activity_org_date_idx
  on public.operations (org_id, departure_at desc)
  where departure_at is not null;

drop policy if exists operation_assets_read on public.operation_assets;
create policy operation_assets_read on public.operation_assets for select to authenticated
  using (
    public.has_org_permission(org_id, 'operations.read')
    or public.has_org_permission(org_id, 'operations.manage')
    or public.has_org_permission(org_id, 'reports.read')
  );

drop policy if exists pilots_read on public.pilots;
create policy pilots_read on public.pilots for select to authenticated
  using (
    public.has_org_permission(org_id, 'operations.read')
    or public.has_org_permission(org_id, 'operations.manage')
    or public.has_org_permission(org_id, 'reports.read')
  );

create function public.create_operation_log(
  p_org_id uuid,
  p_farm_id uuid,
  p_drone_asset_id uuid,
  p_pilot_id uuid,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_takeoff_count integer default null,
  p_flight_time_minutes integer default null,
  p_volume_l_ha numeric default null,
  p_total_liters numeric default null,
  p_mixture text default null,
  p_area_ha numeric default null,
  p_temperature_c numeric default null,
  p_relative_humidity numeric default null,
  p_kp numeric default null,
  p_speed_ms numeric default null,
  p_average_altitude_m numeric default null,
  p_supervisor_name text default null,
  p_equipper_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_operation_id uuid;
  farm_municipality text;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'operations.manage') then
    raise exception 'Not authorized to create operations for this organization';
  end if;
  if p_started_at is null or p_ended_at is null or p_ended_at < p_started_at then
    raise exception 'Operation end time must be on or after its start time';
  end if;
  if p_takeoff_count is not null and p_takeoff_count < 0
    or p_flight_time_minutes is not null and p_flight_time_minutes < 0
    or p_volume_l_ha is not null and p_volume_l_ha < 0
    or p_total_liters is not null and p_total_liters < 0
    or p_area_ha is not null and p_area_ha < 0
    or p_relative_humidity is not null and p_relative_humidity not between 0 and 100
    or p_kp is not null and p_kp < 0
    or p_speed_ms is not null and p_speed_ms < 0
    or p_average_altitude_m is not null and p_average_altitude_m < 0 then
    raise exception 'Operation measurements must be nonnegative and humidity must be between 0 and 100';
  end if;

  select municipality into farm_municipality
  from public.farms
  where id = p_farm_id and org_id = p_org_id and active;
  if not found then
    raise exception 'Selected farm is not active in this organization';
  end if;
  if not exists (
    select 1 from public.assets
    where id = p_drone_asset_id
      and org_id = p_org_id
      and asset_type_code = 'drone'
      and active
  ) then
    raise exception 'Selected asset is not an active drone in this organization';
  end if;
  if not exists (
    select 1 from public.pilots
    where id = p_pilot_id and org_id = p_org_id and active
  ) then
    raise exception 'Selected pilot is not active in this organization';
  end if;

  insert into public.operations (
    org_id,
    farm_id,
    municipality,
    status,
    operator_user_id,
    departure_at,
    operation_ended_at,
    drone_asset_id,
    pilot_id,
    takeoff_count,
    flight_time_minutes,
    volume_l_ha,
    total_liters,
    mixture,
    area_ha,
    temperature_c,
    relative_humidity,
    kp,
    speed_ms,
    average_altitude_m,
    supervisor_name,
    equipper_name
  ) values (
    p_org_id,
    p_farm_id,
    farm_municipality,
    'completed',
    auth.uid(),
    p_started_at,
    p_ended_at,
    p_drone_asset_id,
    p_pilot_id,
    p_takeoff_count,
    p_flight_time_minutes,
    p_volume_l_ha,
    p_total_liters,
    nullif(btrim(p_mixture), ''),
    p_area_ha,
    p_temperature_c,
    p_relative_humidity,
    p_kp,
    p_speed_ms,
    p_average_altitude_m,
    nullif(btrim(p_supervisor_name), ''),
    nullif(btrim(p_equipper_name), '')
  )
  returning id into new_operation_id;

  return new_operation_id;
end;
$$;

revoke all on function public.create_operation_log(uuid, uuid, uuid, uuid, timestamptz, timestamptz, integer, integer, numeric, numeric, text, numeric, numeric, numeric, numeric, numeric, numeric, text, text) from public, anon;
grant execute on function public.create_operation_log(uuid, uuid, uuid, uuid, timestamptz, timestamptz, integer, integer, numeric, numeric, text, numeric, numeric, numeric, numeric, numeric, numeric, text, text) to authenticated;
