begin;

create table public.spare_part_categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null check (length(trim(name)) between 1 and 60),
  created_at timestamptz not null default now(),
  unique (shop_id,id)
);
create unique index spare_part_categories_shop_name on public.spare_part_categories(shop_id,lower(trim(name)));

alter table public.spare_parts
  add column category_id uuid,
  add constraint spare_parts_category_fk foreign key (shop_id,category_id)
    references public.spare_part_categories(shop_id,id);

alter table public.spare_part_categories enable row level security;
revoke all on public.spare_part_categories from anon,authenticated;
grant select,insert,update,delete on public.spare_part_categories to authenticated;

create policy spare_part_categories_read on public.spare_part_categories for select to authenticated
  using (private.can(shop_id,'inventory') or private.can(shop_id,'bill'));
create policy spare_part_categories_insert on public.spare_part_categories for insert to authenticated
  with check (private.can(shop_id,'owner'));
create policy spare_part_categories_update on public.spare_part_categories for update to authenticated
  using (private.can(shop_id,'owner')) with check (private.can(shop_id,'owner'));
create policy spare_part_categories_delete on public.spare_part_categories for delete to authenticated
  using (private.can(shop_id,'owner'));

create trigger audit_change after insert or update or delete on public.spare_part_categories
  for each row execute function private.audit_change();

create function private.seed_spare_part_categories() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.spare_part_categories(shop_id,name)
  values(new.id,'Original'),(new.id,'Compatible')
  on conflict do nothing;
  return new;
end;
$$;

create trigger seed_spare_part_categories after insert on public.shops
  for each row execute function private.seed_spare_part_categories();

insert into public.spare_part_categories(shop_id,name)
select shops.id,category.name
from public.shops
cross join (values('Original'),('Compatible')) as category(name)
on conflict do nothing;

create function private.snapshot_spare_category() returns trigger
language plpgsql security definer set search_path = '' as $$
declare category_name text;
begin
  if new.spare_part_id is not null then
    select category.name into category_name
    from public.spare_parts spare
    left join public.spare_part_categories category
      on category.shop_id=spare.shop_id and category.id=spare.category_id
    where spare.shop_id=new.shop_id and spare.id=new.spare_part_id;
    if category_name is not null then
      new.snapshot:=new.snapshot||jsonb_build_object('spare_category',category_name);
    end if;
  end if;
  return new;
end;
$$;

create trigger snapshot_spare_category before insert on public.sales_invoice_items
  for each row execute function private.snapshot_spare_category();

revoke execute on function private.seed_spare_part_categories(),private.snapshot_spare_category() from public,anon,authenticated;
notify pgrst, 'reload schema';
commit;
