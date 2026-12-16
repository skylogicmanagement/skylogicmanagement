do $$
begin
  if exists (
    with serials as (
      select org_id, lower(btrim(serial_number)) as normalized_serial
      from public.assets
      where nullif(btrim(serial_number), '') is not null
      union all
      select org_id, lower(btrim(serial_number)) as normalized_serial
      from public.inventory_items
      where nullif(btrim(serial_number), '') is not null
    )
    select 1
    from serials
    group by org_id, normalized_serial
    having count(*) > 1
  ) then
    raise exception 'Duplicate serial numbers already exist across assets and inventory. Resolve them before applying this migration.';
  end if;
end;
$$;

create table public.asset_serial_registry (
  org_id uuid not null references public.organizations(id) on delete cascade,
  normalized_serial text not null,
  source_table text not null check (source_table in ('assets', 'inventory_items')),
  source_id uuid not null,
  primary key (org_id, normalized_serial),
  unique (source_table, source_id)
);

insert into public.asset_serial_registry (org_id, normalized_serial, source_table, source_id)
select org_id, lower(btrim(serial_number)), 'assets', id
from public.assets
where nullif(btrim(serial_number), '') is not null
union all
select org_id, lower(btrim(serial_number)), 'inventory_items', id
from public.inventory_items
where nullif(btrim(serial_number), '') is not null;

alter table public.asset_serial_registry enable row level security;
revoke all on public.asset_serial_registry from public, anon, authenticated;

drop index if exists public.inventory_items_org_serial_unique;
create unique index inventory_items_org_serial_unique
  on public.inventory_items (org_id, lower(btrim(serial_number)))
  where nullif(btrim(serial_number), '') is not null;

create or replace function public.sync_asset_serial_registry()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_serial text;
begin
  if tg_op = 'DELETE' then
    delete from public.asset_serial_registry
    where source_table = tg_table_name and source_id = old.id;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    delete from public.asset_serial_registry
    where source_table = tg_table_name and source_id = old.id;
  end if;

  normalized_serial := nullif(lower(btrim(new.serial_number)), '');
  if normalized_serial is null then
    return new;
  end if;

  begin
    insert into public.asset_serial_registry (org_id, normalized_serial, source_table, source_id)
    values (new.org_id, normalized_serial, tg_table_name, new.id);
  exception when unique_violation then
    raise exception using
      errcode = '23505',
      message = 'Serial number is already registered in this organization';
  end;
  return new;
end;
$$;

create trigger assets_sync_serial_registry
before insert or update of org_id, serial_number on public.assets
for each row execute function public.sync_asset_serial_registry();

create trigger assets_delete_serial_registry
before delete on public.assets
for each row execute function public.sync_asset_serial_registry();

create trigger inventory_items_sync_serial_registry
before insert or update of org_id, serial_number on public.inventory_items
for each row execute function public.sync_asset_serial_registry();

create trigger inventory_items_delete_serial_registry
before delete on public.inventory_items
for each row execute function public.sync_asset_serial_registry();

create or replace function public.is_serial_number_available(
  p_org_id uuid,
  p_serial_number text,
  p_exclude_asset_id uuid default null,
  p_exclude_inventory_item_id uuid default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_serial text := nullif(lower(btrim(p_serial_number)), '');
begin
  if auth.uid() is null
    or not (
      public.has_org_permission(p_org_id, 'assets.manage')
      or public.has_org_permission(p_org_id, 'inventory.manage')
    ) then
    raise exception 'Not authorized to check serial numbers for this organization';
  end if;

  if normalized_serial is null then
    return true;
  end if;

  return not exists (
    select 1
    from public.assets
    where org_id = p_org_id
      and id is distinct from p_exclude_asset_id
      and nullif(lower(btrim(serial_number)), '') = normalized_serial
  ) and not exists (
    select 1
    from public.inventory_items
    where org_id = p_org_id
      and id is distinct from p_exclude_inventory_item_id
      and nullif(lower(btrim(serial_number)), '') = normalized_serial
  );
end;
$$;

revoke all on function public.sync_asset_serial_registry() from public, anon, authenticated;
revoke all on function public.is_serial_number_available(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.is_serial_number_available(uuid, text, uuid, uuid) to authenticated;
