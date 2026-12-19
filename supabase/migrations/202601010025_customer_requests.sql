begin;

create table public.customer_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  customer_name text not null check (length(trim(customer_name)) between 1 and 140),
  customer_phone text not null check (length(trim(customer_phone)) between 1 and 32),
  customer_address text not null default '',
  request_type text not null check (request_type in ('new_product','out_of_stock','other')),
  item_requested text not null check (length(trim(item_requested)) between 1 and 200),
  quantity integer not null default 1 check (quantity between 1 and 9999),
  notes text not null default '',
  status text not null default 'requested' check (status in ('requested','ordered','received','completed','cancelled')),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references auth.users(id)
);

create index customer_requests_shop_created on public.customer_requests(shop_id,created_at desc);
create trigger audit_change after insert or update or delete on public.customer_requests
  for each row execute function private.audit_change();

alter table public.customer_requests enable row level security;
revoke all on public.customer_requests from anon,authenticated;
grant select on public.customer_requests to authenticated;
grant insert(shop_id,customer_name,customer_phone,customer_address,request_type,item_requested,quantity,notes,status)
  on public.customer_requests to authenticated;
grant update(customer_name,customer_phone,customer_address,request_type,item_requested,quantity,notes,status)
  on public.customer_requests to authenticated;
create policy customer_requests_read on public.customer_requests for select to authenticated
  using (private.can(shop_id,'bill'));
create policy customer_requests_insert on public.customer_requests for insert to authenticated
  with check (private.can(shop_id,'bill'));
create policy customer_requests_update on public.customer_requests for update to authenticated
  using (private.can(shop_id,'bill')) with check (private.can(shop_id,'bill'));

commit;
