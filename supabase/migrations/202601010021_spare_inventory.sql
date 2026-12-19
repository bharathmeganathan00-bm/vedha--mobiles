begin;

create table public.spare_parts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null check (length(trim(name)) > 0),
  part_number text not null default '',
  compatible_models text[] not null default '{}',
  details text not null default '',
  quantity integer not null default 0 check (quantity >= 0),
  created_at timestamptz not null default now(),
  unique (shop_id,id)
);
create index spare_parts_shop_name on public.spare_parts(shop_id,name);

alter table public.spare_parts enable row level security;
revoke all on public.spare_parts from anon,authenticated;
grant select,insert,update,delete on public.spare_parts to authenticated;

create policy spare_parts_read on public.spare_parts for select to authenticated
  using (private.can(shop_id,'inventory'));
create policy spare_parts_insert on public.spare_parts for insert to authenticated
  with check (private.can(shop_id,'inventory'));
create policy spare_parts_update on public.spare_parts for update to authenticated
  using (private.can(shop_id,'inventory')) with check (private.can(shop_id,'inventory'));
create policy spare_parts_delete on public.spare_parts for delete to authenticated
  using (private.can(shop_id,'inventory'));

create trigger audit_change after insert or update or delete on public.spare_parts
  for each row execute function private.audit_change();

commit;
