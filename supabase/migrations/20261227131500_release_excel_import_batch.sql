create function public.release_excel_operation_import(p_org_id uuid, p_import_hash text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.has_org_permission(p_org_id, 'operations.manage') then
    raise exception 'Not authorized to manage Excel operation imports';
  end if;
  if p_import_hash is null or p_import_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid workbook import identifier';
  end if;

  delete from public.operation_import_batches
  where org_id = p_org_id and import_hash = p_import_hash;

  return found;
end;
$$;

revoke all on function public.release_excel_operation_import(uuid, text) from public, anon, authenticated;
grant execute on function public.release_excel_operation_import(uuid, text) to authenticated;
