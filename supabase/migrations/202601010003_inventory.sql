create function private.lock_shop(p_shop uuid) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(p_shop::text, 4923));
$$;

create function private.move_stock(p_shop uuid,p_product uuid,p_qty integer,p_kind text,p_reference uuid,p_reason text)
returns void language plpgsql set search_path = '' as $$
declare product public.products;
begin
  if p_qty=0 then return; end if;
  select * into strict product from public.products where shop_id=p_shop and id=p_product for update;
  if product.kind='service' or product.stock+p_qty<0 then
    raise exception 'Stock movement unavailable for % (available %)',product.name,product.stock;
  end if;
  update public.products set stock=product.stock+p_qty where id=p_product;
  insert into public.stock_movements(shop_id,product_id,previous,quantity,updated,kind,reference_id,reason,created_by)
  values(p_shop,p_product,product.stock,p_qty,product.stock+p_qty,p_kind,p_reference,coalesce(p_reason,''),auth.uid());
end;
$$;

create function private.valid_imei(p_imei text) returns boolean
language sql immutable set search_path = '' as $$
  select case when p_imei ~ '^[0-9]{15}$' then (
    select sum(case when pos%2=0 then digit*2 - case when digit>4 then 9 else 0 end else digit end)%10=0
    from (select i as pos, substring(p_imei from i for 1)::integer as digit from generate_series(1,15) i) digits
  ) else false end;
$$;

create function public.save_product(p_shop uuid,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  product_id uuid;
  old_product public.products;
  cost integer := (p_data->>'unit_cost')::integer;
  barcode text := upper(nullif(trim(p_data->>'barcode'),''));
  opening integer := coalesce((p_data->>'opening')::integer,0);
begin
  perform private.require(p_shop,'inventory');
  perform private.lock_shop(p_shop);
  if coalesce(length(trim(p_data->>'name')),0)=0 or coalesce(length(trim(p_data->>'sku')),0)=0 or opening<0 then
    raise exception 'Product name, SKU and valid opening stock are required';
  end if;
  if p_id is null then
    insert into public.products(shop_id,name,sku,category_id,kind,brand,model,description,rate,gst_bps,hsn,minimum_stock,warranty_days)
    values (p_shop,trim(p_data->>'name'),upper(trim(p_data->>'sku')),(p_data->>'category_id')::uuid,p_data->>'kind',
      coalesce(p_data->>'brand',''),coalesce(p_data->>'model',''),coalesce(p_data->>'description',''),(p_data->>'rate')::integer,
      (p_data->>'gst_bps')::integer,coalesce(p_data->>'hsn',''),(p_data->>'minimum_stock')::integer,(p_data->>'warranty_days')::integer)
    returning id into product_id;
    if opening>0 then
      if p_data->>'kind'<>'quantity' or cost is null then raise exception 'Opening stock requires a quantity product and recorded cost'; end if;
      perform private.move_stock(p_shop,product_id,opening,'opening',product_id,'Opening stock');
    end if;
  else
    select * into strict old_product from public.products where id=p_id and shop_id=p_shop for update;
    if old_product.kind <> p_data->>'kind' or opening<>0 then raise exception 'Product type and opening stock are fixed after creation'; end if;
    update public.products set name=trim(p_data->>'name'),sku=upper(trim(p_data->>'sku')),category_id=(p_data->>'category_id')::uuid,
      brand=coalesce(p_data->>'brand',''),model=coalesce(p_data->>'model',''),description=coalesce(p_data->>'description',''),
      rate=(p_data->>'rate')::integer,gst_bps=(p_data->>'gst_bps')::integer,hsn=coalesce(p_data->>'hsn',''),
      minimum_stock=(p_data->>'minimum_stock')::integer,warranty_days=(p_data->>'warranty_days')::integer,
      active=coalesce((p_data->>'active')::boolean,true) where id=p_id returning id into product_id;
    if cost is not null and old_product.stock>0 then raise exception 'Receive stock through Purchases to update inventory cost'; end if;
  end if;
  if cost is not null then
    perform private.require(p_shop,'cost');
    insert into private.product_costs(product_id,unit_cost) values(product_id,cost)
    on conflict on constraint product_costs_pkey do update set unit_cost=excluded.unit_cost;
  end if;
  if barcode is not null then
    insert into public.item_codes(shop_id,code,product_id,kind) values(p_shop,barcode,product_id,'barcode');
  elsif p_id is null and p_data->>'kind'<>'serialized' then
    insert into public.item_codes(shop_id,code,product_id,kind)
    values(p_shop,'VM'||upper(replace(product_id::text,'-','')),product_id,'barcode');
  end if;
  return product_id;
end;
$$;

create function public.assign_barcode(p_shop uuid,p_product uuid,p_code text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare value text := coalesce(upper(nullif(trim(p_code),'')),'VM'||upper(replace(gen_random_uuid()::text,'-','')));
begin
  perform private.require(p_shop,'inventory');
  insert into public.item_codes(shop_id,code,product_id,kind) values(p_shop,value,p_product,'barcode');
  return value;
end;
$$;

create function public.register_mobile(p_shop uuid,p_product uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  unit_id uuid;
  imei_one text := trim(p_data->>'imei1');
  imei_two text := nullif(trim(p_data->>'imei2'),'');
  serial text := upper(nullif(trim(p_data->>'serial'),''));
begin
  perform private.require(p_shop,'inventory');
  perform private.require(p_shop,'cost');
  perform private.lock_shop(p_shop);
  if private.valid_imei(imei_one) is not true or (imei_two is not null and private.valid_imei(imei_two) is not true) then
    raise exception 'Enter valid 15-digit IMEIs';
  end if;
  if not exists(select 1 from public.products where shop_id=p_shop and id=p_product and kind='serialized' and active) then
    raise exception 'Select an active serialized product';
  end if;
  insert into public.mobile_units(shop_id,product_id,ram,storage,colour,rate)
  values(p_shop,p_product,coalesce(p_data->>'ram',''),coalesce(p_data->>'storage',''),coalesce(p_data->>'colour',''),(p_data->>'rate')::integer)
  returning id into unit_id;
  insert into private.mobile_costs values(unit_id,(p_data->>'unit_cost')::integer);
  insert into public.item_codes(shop_id,code,mobile_id,kind)
  select p_shop,code,unit_id,kind from (values(imei_one,'imei1'),(imei_two,'imei2'),(serial,'serial')) as codes(code,kind)
  where code is not null;
  perform private.move_stock(p_shop,p_product,1,'mobile_received',unit_id,'IMEI registration');
  return unit_id;
end;
$$;

create function public.adjust_stock(p_shop uuid,p_product uuid,p_qty integer,p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(p_shop,'inventory');
  perform private.lock_shop(p_shop);
  if coalesce(length(trim(p_reason)),0)=0 or p_qty=0 then raise exception 'Enter a reason and a nonzero quantity'; end if;
  if not exists(select 1 from public.products where shop_id=p_shop and id=p_product and kind='quantity') then
    raise exception 'Manual adjustment is for quantity products';
  end if;
  if p_qty>0 and not exists(select 1 from private.product_costs where product_id=p_product) then
    raise exception 'Record the unit cost or receive a purchase before adding stock';
  end if;
  perform private.move_stock(p_shop,p_product,p_qty,'adjustment',null,p_reason);
end;
$$;

create function public.receive_purchase(p_shop uuid,p_supplier uuid,p_reference text,p_product uuid,p_qty integer,
  p_cost integer,p_paid bigint,p_date date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  purchase_id uuid;
  current_stock integer;
  current_cost integer;
begin
  perform private.require(p_shop,'purchase');
  perform private.lock_shop(p_shop);
  select stock into strict current_stock from public.products where id=p_product and shop_id=p_shop and kind='quantity' and active for update;
  insert into public.purchases(shop_id,supplier_id,reference,product_id,qty,unit_cost,paid,purchased_on,created_by)
  values(p_shop,p_supplier,trim(p_reference),p_product,p_qty,p_cost,p_paid,p_date,auth.uid())
  returning id into purchase_id;
  select unit_cost into current_cost from private.product_costs where product_id=p_product;
  if current_stock>0 and current_cost is null then raise exception 'Current inventory cost is missing'; end if;
  insert into private.product_costs(product_id,unit_cost)
  values(p_product,round((current_stock::numeric*coalesce(current_cost,0)+p_qty::numeric*p_cost)/(current_stock+p_qty))::integer)
  on conflict (product_id) do update set unit_cost=excluded.unit_cost;
  perform private.move_stock(p_shop,p_product,p_qty,'purchase',purchase_id,p_reference);
  return purchase_id;
end;
$$;

revoke all on all functions in schema private from public,anon,authenticated;
grant execute on function private.can(uuid,text) to authenticated;
revoke execute on function public.save_product(uuid,uuid,jsonb),public.assign_barcode(uuid,uuid,text),public.register_mobile(uuid,uuid,jsonb),
  public.adjust_stock(uuid,uuid,integer,text),public.receive_purchase(uuid,uuid,text,uuid,integer,integer,bigint,date) from public,anon;
grant execute on function public.save_product(uuid,uuid,jsonb),public.assign_barcode(uuid,uuid,text),public.register_mobile(uuid,uuid,jsonb),
  public.adjust_stock(uuid,uuid,integer,text),public.receive_purchase(uuid,uuid,text,uuid,integer,integer,bigint,date) to authenticated;

