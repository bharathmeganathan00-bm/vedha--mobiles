create or replace function public.add_product_stock(p_shop uuid,p_product uuid,p_qty integer,p_cost integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_stock integer;
  previous_cost integer;
begin
  perform private.require(p_shop,'inventory');
  perform private.lock_shop(p_shop);

  if p_qty < 1 or p_cost < 0 then
    raise exception 'Enter a positive quantity and a valid purchase cost';
  end if;
  if p_qty > 2147483647 then
    raise exception 'The stock quantity is too large';
  end if;

  select p.stock into strict previous_stock
  from public.products p
  where p.shop_id=p_shop and p.id=p_product and p.kind='quantity' and p.active
  for update;

  if previous_stock::bigint+p_qty > 2147483647 then
    raise exception 'The new stock balance is too large';
  end if;

  select c.unit_cost into previous_cost
  from private.product_costs c
  where c.product_id=p_product;

  insert into private.product_costs(product_id,unit_cost)
  values(p_product,
    round((previous_stock::numeric*coalesce(previous_cost,0)+p_qty::numeric*p_cost)/(previous_stock+p_qty))::integer)
  on conflict on constraint product_costs_pkey do update set unit_cost=excluded.unit_cost;

  perform private.move_stock(p_shop,p_product,p_qty,'stock_received',null,'Stock added from product inventory');
end;
$$;

revoke execute on function public.add_product_stock(uuid,uuid,integer,integer) from public,anon;
grant execute on function public.add_product_stock(uuid,uuid,integer,integer) to authenticated;
