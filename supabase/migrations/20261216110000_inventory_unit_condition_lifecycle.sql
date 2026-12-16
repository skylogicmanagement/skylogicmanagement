alter table public.inventory_movements
  drop constraint inventory_movements_movement_type_check,
  add constraint inventory_movements_movement_type_check
    check (movement_type in ('purchase', 'installation', 'consumption', 'transfer', 'return', 'repair_sent', 'repair_return', 'write_off', 'disposal', 'correction'));

alter table public.inventory_items
  drop constraint inventory_items_condition_status_check,
  drop constraint inventory_items_condition_tracking_check;

alter table public.inventory_items
  add constraint inventory_items_condition_status_check
    check (condition_status in ('available', 'installed', 'used', 'damaged', 'repair', 'disposed')),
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
      and condition_status = 'available'
      and installed_asset_id is null
    )
  );

create or replace function public.apply_inventory_movement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  item_row public.inventory_items%rowtype;
  source_balance numeric(14, 3);
  amount numeric(14, 3);
begin
  perform pg_advisory_xact_lock(hashtextextended(new.item_id::text, 2));

  select * into item_row
  from public.inventory_items
  where id = new.item_id and org_id = new.org_id and active
  for update;
  if not found then
    raise exception 'Inventory item not found';
  end if;

  if item_row.is_serialized then
    if new.movement_type = 'installation'
      and item_row.condition_status not in ('available', 'used') then
      raise exception 'Only available or used items can be installed';
    end if;
    if new.movement_type = 'consumption' then
      raise exception 'Individually tracked items must be installed, returned, or disposed';
    end if;
    if new.movement_type = 'write_off' then
      raise exception 'Mark the item as damaged and dispose it to permanently remove it';
    end if;
    if new.movement_type = 'disposal'
      and (item_row.condition_status <> 'damaged' or item_row.quantity_on_hand <> 1) then
      raise exception 'Only damaged items stored in the base can be disposed';
    end if;
    if new.movement_type = 'return' and item_row.condition_status <> 'available' then
      raise exception 'Use the item return workflow to record its condition';
    end if;
    if new.movement_type in ('repair_sent', 'transfer')
      and item_row.condition_status not in ('available', 'used') then
      raise exception 'Only available or used items can be transferred or sent to repair';
    end if;
  end if;

  if new.movement_type in ('purchase', 'return', 'repair_return') then
    if new.quantity_delta <= 0 then
      raise exception 'This inventory movement must add stock';
    end if;
    new.target_location_id := coalesce(new.target_location_id, item_row.location_id);
    amount := new.quantity_delta;
  elsif new.movement_type in ('installation', 'consumption', 'repair_sent', 'write_off', 'disposal') then
    if new.quantity_delta >= 0 then
      raise exception 'This inventory movement must reduce stock';
    end if;
    new.source_location_id := coalesce(new.source_location_id, item_row.location_id);
    amount := abs(new.quantity_delta);
  elsif new.movement_type = 'transfer' then
    if new.quantity_delta >= 0
      or new.source_location_id is null
      or new.target_location_id is null
      or new.source_location_id = new.target_location_id then
      raise exception 'A transfer requires a positive quantity and two different locations';
    end if;
    amount := abs(new.quantity_delta);
  elsif new.movement_type = 'correction' then
    if new.quantity_delta = 0 or nullif(trim(new.reason), '') is null then
      raise exception 'A correction requires a non-zero quantity and reason';
    end if;
    if new.quantity_delta > 0 then
      new.target_location_id := coalesce(new.target_location_id, item_row.location_id);
    else
      new.source_location_id := coalesce(new.source_location_id, item_row.location_id);
    end if;
    amount := abs(new.quantity_delta);
  else
    raise exception 'Unsupported inventory movement type';
  end if;

  if new.target_location_id is not null and not exists (
    select 1 from public.locations
    where id = new.target_location_id and org_id = new.org_id and active
  ) then
    raise exception 'Target location is inactive or does not belong to this organization';
  end if;
  if item_row.is_serialized and (amount <> 1 or amount <> trunc(amount)) then
    raise exception 'Serialized inventory must move one whole item at a time';
  end if;

  if new.movement_type in ('purchase', 'return', 'repair_return')
    or (new.movement_type = 'correction' and new.quantity_delta > 0) then
    insert into public.inventory_location_balances (org_id, item_id, location_id, quantity_on_hand)
    values (new.org_id, new.item_id, new.target_location_id, amount)
    on conflict (item_id, balance_key) do update
    set quantity_on_hand = public.inventory_location_balances.quantity_on_hand + excluded.quantity_on_hand,
        updated_at = now();
  elsif new.movement_type = 'transfer' then
    select quantity_on_hand into source_balance
    from public.inventory_location_balances
    where item_id = new.item_id and location_id is not distinct from new.source_location_id
    for update;
    if source_balance is null or source_balance < amount then
      raise exception 'Transfer exceeds the stock at the source location';
    end if;
    update public.inventory_location_balances
    set quantity_on_hand = quantity_on_hand - amount, updated_at = now()
    where item_id = new.item_id and location_id is not distinct from new.source_location_id;
    insert into public.inventory_location_balances (org_id, item_id, location_id, quantity_on_hand)
    values (new.org_id, new.item_id, new.target_location_id, amount)
    on conflict (item_id, balance_key) do update
    set quantity_on_hand = public.inventory_location_balances.quantity_on_hand + excluded.quantity_on_hand,
        updated_at = now();
  else
    select quantity_on_hand into source_balance
    from public.inventory_location_balances
    where item_id = new.item_id and location_id is not distinct from new.source_location_id
    for update;
    if source_balance is null or source_balance < amount then
      raise exception 'Inventory movement exceeds stock at the selected location';
    end if;
    update public.inventory_location_balances
    set quantity_on_hand = quantity_on_hand - amount, updated_at = now()
    where item_id = new.item_id and location_id is not distinct from new.source_location_id;
  end if;

  if new.movement_type <> 'transfer' then
    if item_row.quantity_on_hand + new.quantity_delta < 0 then
      raise exception 'Inventory movement exceeds available quantity';
    end if;
    if item_row.is_serialized and item_row.quantity_on_hand + new.quantity_delta > 1 then
      raise exception 'Serialized inventory cannot exceed one unit per item';
    end if;
    update public.inventory_items
    set quantity_on_hand = item_row.quantity_on_hand + new.quantity_delta,
        condition_status = case
          when item_row.is_serialized and new.movement_type = 'disposal' then 'disposed'
          when item_row.is_serialized and new.movement_type in (
            'installation', 'repair_sent', 'purchase', 'return', 'repair_return'
          ) then 'available'
          else condition_status
        end,
        installed_asset_id = case
          when item_row.is_serialized and new.movement_type in (
            'installation', 'repair_sent', 'disposal', 'purchase', 'return', 'repair_return'
          ) then null
          else installed_asset_id
        end,
        active = case
          when item_row.is_serialized and new.movement_type = 'disposal' then false
          else active
        end
    where id = new.item_id and org_id = new.org_id;
  end if;

  return new;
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
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to manage inventory';
  end if;
  if p_condition is null or p_condition not in ('available', 'used', 'damaged')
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

  update public.inventory_items
  set condition_status = 'available', installed_asset_id = null
  where id = p_item_id and org_id = p_org_id;

  insert into public.inventory_movements (
    org_id, item_id, movement_type, quantity_delta, asset_id,
    target_location_id, reason
  ) values (
    p_org_id, p_item_id, 'return', 1, current_item.installed_asset_id,
    p_location_id, 'Retiro del activo: ' || trim(p_reason)
  )
  returning id into return_movement_id;

  update public.inventory_items
  set condition_status = p_condition,
      installed_asset_id = null,
      location_id = p_location_id
  where id = p_item_id and org_id = p_org_id;

  return return_movement_id;
end;
$$;

create function public.update_inventory_unit_condition(
  p_org_id uuid,
  p_item_id uuid,
  p_condition text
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
    raise exception 'Not authorized to update inventory item condition';
  end if;
  if p_condition is null or p_condition not in ('available', 'used', 'damaged') then
    raise exception 'Unsupported inventory item condition';
  end if;

  select * into current_item
  from public.inventory_items
  where id = p_item_id and org_id = p_org_id and active and is_serialized
  for update;
  if not found or current_item.condition_status = 'installed'
    or current_item.quantity_on_hand <> 1 or current_item.installed_asset_id is not null then
    raise exception 'Only individually tracked items stored in the base can change condition';
  end if;

  update public.inventory_items
  set condition_status = p_condition
  where id = p_item_id and org_id = p_org_id;
end;
$$;

create function public.dispose_inventory_unit(
  p_org_id uuid,
  p_item_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_item public.inventory_items%rowtype;
  disposal_movement_id uuid;
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to dispose inventory items';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason is required to dispose an inventory item';
  end if;

  select * into current_item
  from public.inventory_items
  where id = p_item_id and org_id = p_org_id and active and is_serialized
  for update;
  if not found or current_item.condition_status <> 'damaged'
    or current_item.quantity_on_hand <> 1 or current_item.location_id is null then
    raise exception 'Only damaged items stored at a location can be disposed';
  end if;

  insert into public.inventory_movements (
    org_id, item_id, movement_type, quantity_delta, source_location_id, reason
  ) values (
    p_org_id, p_item_id, 'disposal', -1, current_item.location_id, trim(p_reason)
  )
  returning id into disposal_movement_id;

  return disposal_movement_id;
end;
$$;

create or replace function public.get_maintenance_inventory_options(p_org_id uuid)
returns table (
  item_id uuid,
  internal_code text,
  item_name text,
  unit text,
  is_serialized boolean,
  location_id uuid,
  location_name text,
  quantity_available numeric
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'maintenance.manage') then
    raise exception 'Not authorized to consult maintenance inventory';
  end if;

  return query
  select i.id, i.internal_code, i.name, i.unit, i.is_serialized,
         b.location_id, l.name, b.quantity_on_hand
  from public.inventory_items i
  join public.inventory_location_balances b
    on b.item_id = i.id and b.org_id = i.org_id
  join public.locations l
    on l.id = b.location_id and l.org_id = b.org_id and l.active
  where i.org_id = p_org_id
    and i.active
    and b.quantity_on_hand > 0
    and (not i.is_serialized or i.condition_status in ('available', 'used'))
  order by i.name, l.name;
end;
$$;

revoke all on function public.update_inventory_unit_condition(uuid, uuid, text) from public, anon;
revoke all on function public.dispose_inventory_unit(uuid, uuid, text) from public, anon;
grant execute on function public.update_inventory_unit_condition(uuid, uuid, text) to authenticated;
grant execute on function public.dispose_inventory_unit(uuid, uuid, text) to authenticated;
