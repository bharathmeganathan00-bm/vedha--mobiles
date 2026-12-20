begin;

create function public.delete_product(p_shop uuid,p_product uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  target public.products;
begin
  perform private.require(p_shop,'inventory');
  perform private.lock_shop(p_shop);
  perform private.require(p_shop,'inventory');

  select * into target from public.products where shop_id=p_shop and id=p_product for update;
  if not found then raise exception 'This product is unavailable'; end if;

  if target.stock>0
    or exists(select 1 from public.mobile_units where shop_id=p_shop and product_id=p_product)
    or exists(select 1 from public.stock_movements where shop_id=p_shop and product_id=p_product)
    or exists(select 1 from public.sales_invoice_items where shop_id=p_shop and product_id=p_product)
    or exists(select 1 from public.purchases where shop_id=p_shop and product_id=p_product)
    or exists(select 1 from public.repair_parts where shop_id=p_shop and product_id=p_product)
    or exists(select 1 from private.barcode_stock_receipts where shop_id=p_shop and product_id=p_product) then
    update public.products set active=false where shop_id=p_shop and id=p_product;
    return 'archived';
  end if;

  delete from public.item_codes where shop_id=p_shop and product_id=p_product;
  delete from private.product_costs where product_id=p_product;
  delete from public.products where shop_id=p_shop and id=p_product;
  return 'deleted';
end;
$$;

create function public.set_product_active(p_shop uuid,p_product uuid,p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(p_shop,'inventory');
  perform private.lock_shop(p_shop);
  perform private.require(p_shop,'inventory');

  perform 1 from public.products where shop_id=p_shop and id=p_product for update;
  if not found then raise exception 'This product is unavailable'; end if;
  update public.products set active=p_active where shop_id=p_shop and id=p_product;
end;
$$;

revoke all on function public.delete_product(uuid,uuid) from public,anon,authenticated;
revoke all on function public.set_product_active(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.delete_product(uuid,uuid) to authenticated;
grant execute on function public.set_product_active(uuid,uuid,boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
