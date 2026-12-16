create or replace function public.reject_business_delete()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_setting('app.allow_operation_history_delete', true) = 'on' then
    return old;
  end if;
  raise exception 'Historical records cannot be deleted; deactivate or record a correction instead';
end;
$$;

create function public.purge_inventory(p_org_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  storage_paths text[];
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'inventory.manage') then
    raise exception 'Not authorized to reset inventory';
  end if;

  lock table public.documents, public.inventory_movements,
    public.inventory_location_balances, public.inventory_items
    in share row exclusive mode nowait;

  select coalesce(array_agg(d.storage_path), array[]::text[])
  into storage_paths
  from public.documents d
  where d.org_id = p_org_id and d.inventory_item_id is not null;

  perform set_config('app.allow_operation_history_delete', 'on', true);

  delete from public.documents
  where org_id = p_org_id and inventory_item_id is not null;

  delete from public.inventory_movements
  where org_id = p_org_id;

  delete from public.inventory_location_balances
  where org_id = p_org_id;

  delete from public.inventory_items
  where org_id = p_org_id;

  return storage_paths;
end;
$$;

create or replace function public.can_delete_removed_inventory_document(p_storage_path text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, storage, pg_temp
as $$
  select auth.uid() is not null
    and not exists (
      select 1 from public.documents d where d.storage_path = p_storage_path
    )
    and exists (
      select 1
      from public.audit_events ae
      where ae.entity_table = 'documents'
        and ae.event_type = 'delete'
        and ae.before_state ->> 'inventory_item_id' is not null
        and ae.before_state ->> 'storage_path' = p_storage_path
        and ae.org_id::text = (storage.foldername(p_storage_path))[1]
        and public.has_org_permission(ae.org_id, 'inventory.manage')
    );
$$;

revoke all on function public.purge_inventory(uuid) from public, anon;
grant execute on function public.purge_inventory(uuid) to authenticated;
revoke all on function public.can_delete_removed_inventory_document(text) from public, anon;
grant execute on function public.can_delete_removed_inventory_document(text) to authenticated;

drop policy if exists sky_logic_deleted_inventory_files_delete on storage.objects;
create policy sky_logic_deleted_inventory_files_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'sky-logic-private'
    and public.can_delete_removed_inventory_document(name)
  );
