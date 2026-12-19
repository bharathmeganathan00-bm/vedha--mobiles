begin;

create or replace function private.is_phone_product(p_shop uuid,p_product uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
    from public.products p
    join public.categories c on c.shop_id=p.shop_id and c.id=p.category_id
    where p.shop_id=p_shop and p.id=p_product and p.kind<>'service'
      and lower(trim(c.name)) in ('phones','mobile phones')
  );
$$;

revoke all on function private.is_phone_product(uuid,uuid) from public,anon,authenticated;

commit;
