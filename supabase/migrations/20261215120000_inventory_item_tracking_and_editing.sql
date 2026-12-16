alter table public.inventory_items
  drop constraint inventory_serialized_quantity_check,
  add constraint inventory_serialized_quantity_check check (
    not is_serialized
    or (
      quantity_on_hand <= 1
      and quantity_on_hand = trunc(quantity_on_hand)
    )
  ),
  add column condition_status text not null default 'available'
    check (condition_status in ('available', 'installed', 'used', 'damaged', 'repair')),
  add column installed_asset_id uuid,
  add constraint inventory_items_installed_asset_fk
    foreign key (installed_asset_id, org_id) references public.assets(id, org_id),
  add constraint inventory_items_condition_tracking_check check (
    (
      is_serialized
      and (
        (condition_status = 'installed' and installed_asset_id is not null and quantity_on_hand = 0)
        or (condition_status <> 'installed' and installed_asset_id is null)
      )
      and (condition_status not in ('used', 'damaged', 'repair') or quantity_on_hand = 0)
    )
    or (
      not is_serialized
      and condition_status = 'available'
      and installed_asset_id is null
    )
  );

create or replace function public.create_inventory_item(
  p_org_id uuid,
  p_internal_code text,
  p_name text,
  p_category text,
  p_unit text,
  p_opening_quantity numeric,
  p_location_id uuid,
  p_is_serialized boolean,
  p_serial_number text,
  p_manufacturer text,
  p_model text,
  p_manufacturer_reference text,
  p_acquired_on date,
  p_supplier_id uuid,
  p_unit_value numeric,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  created_item_id uuid;
  final_internal_code text;
  code_prefix text;
  next_code_number bigint;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to manage inventory';
  end if;
  if nullif(trim(p_name), '') is null
    or nullif(trim(p_category), '') is null
    or nullif(trim(p_unit), '') is null
    or p_opening_quantity is null
    or p_opening_quantity < 0 then
    raise exception 'Required inventory data is missing or invalid';
  end if;
  if p_is_serialized and (
    p_opening_quantity <> 1
    or p_opening_quantity <> trunc(p_opening_quantity)
  ) then
    raise exception 'Individually tracked items require an opening quantity of one';
  end if;
  if p_serial_number is not null and nullif(trim(p_serial_number), '') is null then
    raise exception 'A serial number cannot contain only whitespace';
  end if;
  if p_opening_quantity > 0 and p_location_id is null then
    raise exception 'A storage location is required for opening stock';
  end if;
  if p_location_id is not null and not exists (
    select 1 from public.locations
    where id = p_location_id and org_id = p_org_id and active
  ) then
    raise exception 'The selected storage location is inactive or does not belong to this organization';
  end if;
  if p_supplier_id is not null and not exists (
    select 1 from public.suppliers
    where id = p_supplier_id and org_id = p_org_id and active
  ) then
    raise exception 'The selected supplier is inactive or does not belong to this organization';
  end if;

  if nullif(trim(p_internal_code), '') is null then
    code_prefix := trim(both '-' from left(
      regexp_replace(
        translate(upper(trim(p_name)), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'),
        '[^A-Z0-9]+',
        '-',
        'g'
      ),
      32
    ));
    if code_prefix = '' then
      code_prefix := 'ARTICULO';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || code_prefix, 0));
    select coalesce(max(substring(internal_code from length(code_prefix) + 2)::bigint), 0) + 1
    into next_code_number
    from public.inventory_items
    where org_id = p_org_id
      and internal_code ~ ('^' || code_prefix || '-[0-9]+$');
    final_internal_code := code_prefix || '-' ||
      lpad(next_code_number::text, greatest(3, length(next_code_number::text)), '0');
  else
    final_internal_code := trim(p_internal_code);
  end if;

  insert into public.inventory_items (
    org_id, internal_code, name, category, unit, quantity_on_hand, location_id,
    supplier_id, unit_value, notes, is_serialized, serial_number, manufacturer,
    model, manufacturer_reference, acquired_on
  ) values (
    p_org_id, final_internal_code, trim(p_name), trim(p_category), trim(p_unit), 0,
    p_location_id, p_supplier_id, p_unit_value, nullif(trim(p_notes), ''),
    p_is_serialized, nullif(trim(p_serial_number), ''), nullif(trim(p_manufacturer), ''),
    nullif(trim(p_model), ''), nullif(trim(p_manufacturer_reference), ''), p_acquired_on
  )
  returning id into created_item_id;

  if p_opening_quantity > 0 then
    insert into public.inventory_movements (
      org_id, item_id, movement_type, quantity_delta, target_location_id, reason
    ) values (
      p_org_id, created_item_id, 'purchase', p_opening_quantity, p_location_id,
      'Existencia inicial al registrar el artículo'
    );
  end if;

  return created_item_id;
end;
$$;

create or replace function public.update_inventory_item(
  p_org_id uuid,
  p_item_id uuid,
  p_name text,
  p_category text,
  p_unit text,
  p_manufacturer_reference text,
  p_manufacturer text,
  p_model text,
  p_serial_number text,
  p_acquired_on date,
  p_supplier_id uuid,
  p_unit_value numeric,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_item public.inventory_items%rowtype;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to manage inventory';
  end if;
  if nullif(trim(p_name), '') is null
    or nullif(trim(p_category), '') is null
    or nullif(trim(p_unit), '') is null
    or (p_unit_value is not null and p_unit_value < 0) then
    raise exception 'Required inventory data is missing or invalid';
  end if;
  if p_supplier_id is not null and not exists (
    select 1 from public.suppliers
    where id = p_supplier_id and org_id = p_org_id and active
  ) then
    raise exception 'The selected supplier is inactive or does not belong to this organization';
  end if;

  select * into current_item
  from public.inventory_items
  where id = p_item_id and org_id = p_org_id and active
  for update;
  if not found then
    raise exception 'Inventory item not found';
  end if;
  if current_item.quantity_on_hand > 0 and current_item.unit <> trim(p_unit) then
    raise exception 'The unit of measure cannot change while the item has stock';
  end if;
  if current_item.is_serialized and current_item.serial_number is distinct from nullif(trim(p_serial_number), '')
    and exists (
      select 1 from public.inventory_items
      where org_id = p_org_id
        and id <> p_item_id
        and serial_number = nullif(trim(p_serial_number), '')
    ) then
    raise exception 'The serial number is already registered';
  end if;

  update public.inventory_items
  set name = trim(p_name),
      category = trim(p_category),
      unit = trim(p_unit),
      manufacturer_reference = nullif(trim(p_manufacturer_reference), ''),
      manufacturer = nullif(trim(p_manufacturer), ''),
      model = nullif(trim(p_model), ''),
      serial_number = nullif(trim(p_serial_number), ''),
      acquired_on = p_acquired_on,
      supplier_id = p_supplier_id,
      unit_value = p_unit_value,
      notes = nullif(trim(p_notes), '')
  where id = p_item_id and org_id = p_org_id;
end;
$$;

create or replace function public.archive_inventory_item(
  p_org_id uuid,
  p_item_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_item public.inventory_items%rowtype;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to manage inventory';
  end if;

  select * into current_item
  from public.inventory_items
  where id = p_item_id and org_id = p_org_id and active
  for update;
  if not found then
    raise exception 'Inventory item not found';
  end if;
  if current_item.quantity_on_hand <> 0 or current_item.condition_status = 'installed' then
    raise exception 'Inventory items with stock or installed status must be moved or retired before archiving';
  end if;

  update public.inventory_items
  set active = false
  where id = p_item_id and org_id = p_org_id;
end;
$$;

create or replace function public.sync_inventory_unit_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.movement_type = 'installation' then
    update public.inventory_items
    set condition_status = 'installed', installed_asset_id = new.asset_id
    where id = new.item_id and org_id = new.org_id and is_serialized;
  elsif new.movement_type = 'consumption' then
    update public.inventory_items
    set condition_status = 'used', installed_asset_id = null
    where id = new.item_id and org_id = new.org_id and is_serialized;
  elsif new.movement_type = 'write_off' then
    update public.inventory_items
    set condition_status = 'damaged', installed_asset_id = null
    where id = new.item_id and org_id = new.org_id and is_serialized;
  elsif new.movement_type = 'repair_sent' then
    update public.inventory_items
    set condition_status = 'repair', installed_asset_id = null
    where id = new.item_id and org_id = new.org_id and is_serialized;
  elsif new.movement_type in ('purchase', 'return', 'repair_return') then
    update public.inventory_items
    set condition_status = 'available', installed_asset_id = null
    where id = new.item_id and org_id = new.org_id and is_serialized;
  end if;
  return new;
end;
$$;

create trigger sync_inventory_unit_status_after_movement
  after insert on public.inventory_movements
  for each row execute function public.sync_inventory_unit_status();

create or replace function public.return_inventory_unit(
  p_org_id uuid,
  p_item_id uuid,
  p_condition text,
  p_location_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_item public.inventory_items%rowtype;
  return_movement_id uuid;
  movement_reason text;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to manage inventory';
  end if;
  if p_condition is null
    or p_condition not in ('available', 'used', 'damaged')
    or nullif(trim(p_reason), '') is null then
    raise exception 'A valid return condition and reason are required';
  end if;
  if not exists (
    select 1 from public.locations
    where id = p_location_id and org_id = p_org_id and active
  ) then
    raise exception 'The selected storage location is inactive or does not belong to this organization';
  end if;

  select * into current_item
  from public.inventory_items
  where id = p_item_id and org_id = p_org_id and active and is_serialized
  for update;
  if not found or current_item.condition_status <> 'installed'
    or current_item.quantity_on_hand <> 0 or current_item.installed_asset_id is null then
    raise exception 'The selected individual item is not installed on an asset';
  end if;

  movement_reason := trim(p_reason);
  insert into public.inventory_movements (
    org_id, item_id, movement_type, quantity_delta, asset_id,
    target_location_id, reason
  ) values (
    p_org_id, p_item_id, 'return', 1, current_item.installed_asset_id,
    p_location_id, 'Retiro del activo: ' || movement_reason
  )
  returning id into return_movement_id;

  if p_condition in ('used', 'damaged') then
    insert into public.inventory_movements (
      org_id, item_id, movement_type, quantity_delta, asset_id,
      source_location_id, reason
    ) values (
      p_org_id, p_item_id, 'write_off', -1, current_item.installed_asset_id,
      p_location_id, 'Retirado como ' || p_condition || ': ' || movement_reason
    );
  end if;

  update public.inventory_items
  set condition_status = p_condition,
      installed_asset_id = null,
      location_id = p_location_id
  where id = p_item_id and org_id = p_org_id;

  return return_movement_id;
end;
$$;

revoke all on function public.update_inventory_item(uuid, uuid, text, text, text, text, text, text, text, date, uuid, numeric, text) from public, anon;
revoke all on function public.archive_inventory_item(uuid, uuid) from public, anon;
revoke all on function public.return_inventory_unit(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function public.update_inventory_item(uuid, uuid, text, text, text, text, text, text, text, date, uuid, numeric, text) to authenticated;
grant execute on function public.archive_inventory_item(uuid, uuid) to authenticated;
grant execute on function public.return_inventory_unit(uuid, uuid, text, uuid, text) to authenticated;
