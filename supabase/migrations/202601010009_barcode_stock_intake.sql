alter table public.products
  add column if not exists received_by_label boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid='public.products'::regclass and conname='products_label_stock_identity'
  ) then
    alter table public.products add constraint products_label_stock_identity
      check (not received_by_label or (kind='quantity' and category_id is not null and rate>0));
  end if;
end;
$$;

create unique index if not exists products_one_stock_item_per_label
  on public.products (shop_id,category_id,rate)
  where received_by_label;

create table if not exists private.barcode_stock_receipts (
  shop_id uuid not null,
  request_id uuid not null,
  code text not null,
  product_id uuid not null,
  quantity integer not null check (quantity>0),
  unit_cost integer not null check (unit_cost>=0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (shop_id,request_id),
  foreign key (shop_id,product_id) references public.products(shop_id,id)
);

create or replace function private.stock_barcode_target(p_shop uuid,p_code text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  target public.products;
  label_fields text[];
  label_rate integer;
  category_ids uuid[];
  category_name text;
begin
  select p.* into target
  from public.item_codes i
  join public.products p on p.shop_id=i.shop_id and p.id=i.product_id
  where i.shop_id=p_shop and i.code=p_code;
  if not found then
    if exists(select 1 from public.item_codes i where i.shop_id=p_shop and i.code=p_code and i.mobile_id is not null) then
      raise exception 'Use Mobile Inventory to receive devices tracked by IMEI';
    end if;
    select p.* into target from public.products p where p.shop_id=p_shop and p.sku=p_code;
  end if;

  if target.id is null then
    -- Match the compact category key and checksum used by Barcode Labels.
    label_fields := regexp_match(p_code,'^VC([0-9]{8})([1-9][0-9]{0,9})([0-9]{2})$');
    if label_fields is null or label_fields[2]::bigint>2147483647
      or mod((label_fields[1]||label_fields[2])::bigint,97)<>label_fields[3]::integer then
      raise exception 'Scan a Vedha category label or a registered product barcode';
    end if;
    label_rate := label_fields[2]::integer;
    select array_agg(c.id) into category_ids
    from public.categories c
    where c.shop_id=p_shop
      and lpad(mod((('x'||right(c.id::text,12))::bit(48)::bigint),100000000)::text,8,'0')=label_fields[1];
    if category_ids is null then raise exception 'This label does not match a category in this shop'; end if;
    if cardinality(category_ids)>1 then raise exception 'This label matches more than one category'; end if;

    select p.* into target from public.products p
    where p.shop_id=p_shop and p.category_id=category_ids[1] and p.rate=label_rate and p.received_by_label;
    if not found then
      select c.name into strict category_name from public.categories c where c.shop_id=p_shop and c.id=category_ids[1];
      return jsonb_build_object('id',null,'category_id',category_ids[1],'name',category_name,'rate',label_rate,'stock',0);
    end if;
  end if;

  if target.kind='serialized' then raise exception 'Use Mobile Inventory to receive devices tracked by IMEI'; end if;
  if target.kind<>'quantity' then raise exception 'This item does not track stock quantities'; end if;
  if not target.active then raise exception 'Reactivate this product in Products before receiving stock'; end if;
  return jsonb_build_object('id',target.id,'category_id',target.category_id,'name',target.name,'rate',target.rate,'stock',target.stock);
end;
$$;

create or replace function public.inspect_stock_barcode(p_shop uuid,p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require(p_shop,'inventory');
  perform private.require(p_shop,'cost');
  return private.stock_barcode_target(p_shop,upper(trim(p_code)));
end;
$$;

create or replace function public.receive_stock_barcode(p_shop uuid,p_code text,p_qty integer,p_cost integer,p_request uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  scan text := upper(trim(p_code));
  target jsonb;
  target_id uuid;
  previous_cost integer;
  previous_stock integer;
  receipt private.barcode_stock_receipts;
begin
  perform private.require(p_shop,'inventory');
  perform private.require(p_shop,'cost');
  perform private.lock_shop(p_shop);
  if p_request is null or p_qty is null or p_qty<=0 or p_cost is null or p_cost<0 then
    raise exception 'Enter a purchase price and a positive whole quantity';
  end if;

  select * into receipt from private.barcode_stock_receipts r where r.shop_id=p_shop and r.request_id=p_request;
  if found then
    if receipt.created_by<>auth.uid() or receipt.code is distinct from scan
      or receipt.quantity<>p_qty or receipt.unit_cost<>p_cost then
      raise exception 'This receipt has already been recorded with different details';
    end if;
    return receipt.product_id;
  end if;

  target := private.stock_barcode_target(p_shop,scan);
  target_id := (target->>'id')::uuid;
  if target_id is null then
    -- Use the catalog defaults for a newly created quantity item.
    insert into public.products(shop_id,name,sku,category_id,kind,rate,received_by_label)
    values(p_shop,target->>'name','STOCK-'||upper(replace(gen_random_uuid()::text,'-','')),
      (target->>'category_id')::uuid,'quantity',(target->>'rate')::integer,true)
    returning id into target_id;
    insert into public.item_codes(shop_id,code,product_id,kind)
    values(p_shop,'VM'||upper(replace(target_id::text,'-','')),target_id,'barcode');
  end if;

  select p.stock into strict previous_stock from public.products p where p.shop_id=p_shop and p.id=target_id for update;
  if previous_stock::bigint+p_qty>2147483647 then raise exception 'The new stock balance is too large'; end if;
  select c.unit_cost into previous_cost from private.product_costs c where c.product_id=target_id;
  if previous_stock>0 and previous_cost is null then raise exception 'Current inventory cost is missing'; end if;
  insert into private.product_costs(product_id,unit_cost)
  values(target_id,round((previous_stock::numeric*coalesce(previous_cost,0)+p_qty::numeric*p_cost)/(previous_stock+p_qty))::integer)
  on conflict on constraint product_costs_pkey do update set unit_cost=excluded.unit_cost;

  insert into private.barcode_stock_receipts(shop_id,request_id,code,product_id,quantity,unit_cost,created_by)
  values(p_shop,p_request,scan,target_id,p_qty,p_cost,auth.uid());
  perform private.move_stock(p_shop,target_id,p_qty,'barcode_receipt',p_request,'Stock received by barcode');
  return target_id;
end;
$$;

revoke all on private.barcode_stock_receipts from public,anon,authenticated;
revoke execute on function private.stock_barcode_target(uuid,text) from public,anon,authenticated;
revoke execute on function public.inspect_stock_barcode(uuid,text),public.receive_stock_barcode(uuid,text,integer,integer,uuid)
  from public,anon;
grant execute on function public.inspect_stock_barcode(uuid,text),public.receive_stock_barcode(uuid,text,integer,integer,uuid)
  to authenticated;

notify pgrst, 'reload schema';
