alter table public.inventory_items
  drop constraint inventory_items_condition_tracking_check,
  add constraint inventory_items_condition_tracking_check check (
    (
      is_serialized
      and (
        (condition_status = 'installed' and installed_asset_id is not null and quantity_on_hand = 0 and active)
        or (condition_status = 'disposed' and installed_asset_id is null and quantity_on_hand = 0 and not active)
        or (
          condition_status in ('available', 'used', 'damaged')
          and installed_asset_id is null
          and quantity_on_hand in (0, 1)
          and active
        )
        or (condition_status = 'repair' and installed_asset_id is null and quantity_on_hand = 0 and active)
        or (condition_status = 'available' and installed_asset_id is null and quantity_on_hand = 0 and active)
      )
    )
    or (
      not is_serialized
      and condition_status in ('available', 'used', 'damaged', 'repair')
      and installed_asset_id is null
    )
  );

drop function public.create_inventory_item(
  uuid, text, text, text, text, numeric, uuid, boolean, text, text, text, text, date, uuid, numeric, text
);

create function public.create_inventory_item(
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
  p_notes text,
  p_condition_status text default 'available'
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
  if p_condition_status is null
    or p_condition_status not in ('available', 'used', 'damaged', 'repair') then
    raise exception 'Bulk inventory items must have a valid stored condition';
  end if;
  if p_is_serialized and (
    p_opening_quantity <> 1
    or p_opening_quantity <> trunc(p_opening_quantity)
    or p_condition_status <> 'available'
  ) then
    raise exception 'Individually tracked items require an opening quantity of one and must start as available';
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
    model, manufacturer_reference, acquired_on, condition_status
  ) values (
    p_org_id, final_internal_code, trim(p_name), trim(p_category), trim(p_unit), 0,
    p_location_id, p_supplier_id, p_unit_value, nullif(trim(p_notes), ''),
    p_is_serialized, nullif(trim(p_serial_number), ''), nullif(trim(p_manufacturer), ''),
    nullif(trim(p_model), ''), nullif(trim(p_manufacturer_reference), ''), p_acquired_on,
    p_condition_status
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

revoke all on function public.create_inventory_item(
  uuid, text, text, text, text, numeric, uuid, boolean, text, text, text, text, date, uuid, numeric, text, text
) from public, anon;
grant execute on function public.create_inventory_item(
  uuid, text, text, text, text, numeric, uuid, boolean, text, text, text, text, date, uuid, numeric, text, text
) to authenticated;

drop function public.update_inventory_item(
  uuid, uuid, text, text, text, text, text, text, text, date, uuid, numeric, text
);

create function public.update_inventory_item(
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
  p_notes text,
  p_condition_status text default 'available'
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
  if not current_item.is_serialized
    and (p_condition_status is null or p_condition_status not in ('available', 'used', 'damaged', 'repair')) then
    raise exception 'Bulk inventory items must have a valid stored condition';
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
      notes = nullif(trim(p_notes), ''),
      condition_status = case
        when current_item.is_serialized then current_item.condition_status
        else p_condition_status
      end
  where id = p_item_id and org_id = p_org_id;
end;
$$;

revoke all on function public.update_inventory_item(
  uuid, uuid, text, text, text, text, text, text, text, date, uuid, numeric, text, text
) from public, anon;
grant execute on function public.update_inventory_item(
  uuid, uuid, text, text, text, text, text, text, text, date, uuid, numeric, text, text
) to authenticated;
