create table public.operation_number_counters (
  org_id uuid primary key references public.organizations(id),
  last_number bigint not null check (last_number > 0)
);

do $$
declare
  number_offset bigint;
begin
  select coalesce(max(operation_number), 0) + count(*) + 1
  into number_offset
  from public.operations;

  update public.operations
  set operation_number = operation_number + number_offset;

  with numbered_operations as (
    select
      id,
      row_number() over (
        partition by org_id
        order by departure_at asc nulls last, created_at asc, id asc
      ) as operation_number
    from public.operations
  )
  update public.operations operation
  set operation_number = numbered_operations.operation_number
  from numbered_operations
  where operation.id = numbered_operations.id;
end;
$$;

insert into public.operation_number_counters (org_id, last_number)
select org_id, max(operation_number)
from public.operations
group by org_id;

select setval(
  pg_get_serial_sequence('public.operations', 'operation_number'),
  coalesce(max(operation_number), 1),
  count(*) > 0
)
from public.operations;

revoke all on public.operation_number_counters from public, anon, authenticated;

create or replace function public.assign_operation_number()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.operation_number_counters (org_id, last_number)
  values (new.org_id, 1)
  on conflict (org_id) do update
  set last_number = public.operation_number_counters.last_number + 1
  returning last_number into new.operation_number;

  return new;
end;
$$;

revoke all on function public.assign_operation_number() from public, anon, authenticated;

create trigger assign_operation_number_before_insert
  before insert on public.operations
  for each row execute function public.assign_operation_number();
