create or replace function public.save_product(p_shop uuid,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  product_id uuid;
  old_product public.products;
  cost integer := (p_data->>'unit_cost')::integer;
  cost_provided boolean := p_data ? 'unit_cost' and p_data->>'unit_cost' is not null;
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
      if p_data->>'kind'<>'quantity' then raise exception 'Opening stock requires a quantity product'; end if;
      if not cost_provided then cost:=0; end if;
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
    if cost_provided then perform private.require(p_shop,'cost'); end if;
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
