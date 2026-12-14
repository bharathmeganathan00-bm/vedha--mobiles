begin;

alter table public.sales_invoices add column if not exists billing_type text not null default 'normal'
  check (billing_type in ('normal','warranty'));

create or replace function private.warranty_item_details(p_snapshot jsonb,p_data jsonb,p_registered boolean,p_quantity integer) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  model text := nullif(trim(p_data->>'model'),'');
  variant text := nullif(trim(p_data->>'variant'),'');
  imei_one text := nullif(trim(p_data->>'imei1'),'');
  imei_two text := nullif(trim(p_data->>'imei2'),'');
  serial text := nullif(upper(trim(p_data->>'serial')),'');
begin
  p_snapshot := p_snapshot || jsonb_strip_nulls(jsonb_build_object('model',left(model,140),'variant',left(variant,140)));
  if p_registered then return p_snapshot; end if;
  if (imei_one is not null and private.valid_imei(imei_one) is not true)
    or (imei_two is not null and private.valid_imei(imei_two) is not true) then
    raise exception 'Enter valid 15-digit IMEIs';
  end if;
  if imei_one=imei_two or serial in (imei_one,imei_two) then
    raise exception 'Enter a different value for each device identifier';
  end if;
  if (imei_one is not null or imei_two is not null or serial is not null) and p_quantity<>1 then
    raise exception 'A warranty with a device identifier must cover one unit';
  end if;
  if length(serial)>120 then raise exception 'Serial numbers can contain up to 120 characters'; end if;
  return p_snapshot || jsonb_strip_nulls(jsonb_build_object('imei1',imei_one,'imei2',imei_two,'serial',serial));
end;
$$;

revoke all on function private.warranty_item_details(jsonb,jsonb,boolean,integer) from public, anon, authenticated;

create or replace function public.register_mobile(p_shop uuid,p_product uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  unit_id uuid;
  imei_one text := nullif(trim(p_data->>'imei1'),'');
  imei_two text := nullif(trim(p_data->>'imei2'),'');
  serial text := upper(nullif(trim(p_data->>'serial'),''));
begin
  perform private.require(p_shop,'inventory');
  perform private.require(p_shop,'cost');
  perform private.lock_shop(p_shop);
  if imei_one is null and imei_two is null and serial is null then
    raise exception 'Enter an IMEI or a serial number';
  end if;
  if (imei_one is not null and private.valid_imei(imei_one) is not true)
    or (imei_two is not null and private.valid_imei(imei_two) is not true) then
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
  perform private.move_stock(p_shop,p_product,1,'mobile_received',unit_id,'Device registration');
  return unit_id;
end;
$$;

create or replace function public.create_sale(p_shop uuid,p_request uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  shop public.shops;
  bill_id uuid;
  item_id uuid;
  product public.products;
  mobile public.mobile_units;
  line jsonb;
  payment jsonb;
  details jsonb;
  coverage jsonb;
  starts_on date;
  expires_on date;
  has_coverage boolean := false;
  identifiers text[] := array[]::text[];
  covered_identifiers text[];
  billing_type text := p_data->>'billing_type';
  person public.customers;
  customer_id uuid := (p_data->'customer'->>'id')::uuid;
  customer_data jsonb := coalesce(p_data->'customer','{}'::jsonb);
  quantity integer;
  rate integer;
  cost integer;
  discount bigint;
  gross bigint;
  taxable bigint;
  tax bigint;
  total bigint;
  sum_taxable bigint := 0;
  sum_discount bigint := 0;
  sum_tax bigint := 0;
  sum_total bigint := 0;
  sum_paid bigint := 0;
  paid bigint;
  counter integer;
  financial_year integer;
  mode text := p_data->>'mode';
  supplied_paper text := p_data->>'paper';
  interstate boolean := coalesce((p_data->>'interstate')::boolean,false);
  tax_bps integer;
  local_date date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform private.require(p_shop,'bill');
  perform private.lock_shop(p_shop);
  select id into bill_id from public.sales_invoices where shop_id=p_shop and request_id=p_request;
  if found then return bill_id; end if;
  select * into strict shop from public.shops where id=p_shop;
  if billing_type is not null and billing_type not in ('normal','warranty') then
    raise exception 'Choose normal billing or warranty billing';
  end if;

  if mode is null or mode not in ('none','inclusive','exclusive') or (mode='none' and not shop.allow_no_tax) then
    raise exception 'This billing tax mode is unavailable';
  end if;
  if mode='none' and interstate then raise exception 'Interstate setting applies to GST bills'; end if;
  if mode<>'none' and length(trim(shop.gstin))<>15 then raise exception 'Configure the shop GSTIN before issuing GST bills'; end if;
  if jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 300 then
    raise exception 'Add between 1 and 300 bill lines';
  end if;
  if jsonb_typeof(p_data->'payments') is distinct from 'array' or jsonb_array_length(p_data->'payments')>10 then
    raise exception 'Supply a valid payment breakdown';
  end if;

  if customer_id is not null then
    select * into strict person from public.customers where shop_id=p_shop and id=customer_id;
    customer_data := jsonb_build_object('id',person.id,'name',person.name,'phone',person.phone,'address',person.address,'gstin',person.gstin);
  else
    customer_data := jsonb_build_object('name',left(trim(customer_data->>'name'),140),'phone',left(trim(customer_data->>'phone'),40),
      'address',left(trim(customer_data->>'address'),600),'gstin',left(upper(trim(customer_data->>'gstin')),15));
  end if;

  financial_year := extract(year from local_date)::integer - case when extract(month from local_date)<4 then 1 else 0 end;
  insert into private.invoice_sequences values (p_shop,financial_year,1)
  on conflict on constraint invoice_sequences_pkey do update set last_value=invoice_sequences.last_value+1
  returning last_value into counter;
  insert into public.sales_invoices(shop_id,request_id,number,customer_id,customer,shop_snapshot,mode,interstate,paper,created_by,billing_type)
  values(p_shop,p_request,shop.invoice_prefix||'/'||right(financial_year::text,2)||right((financial_year+1)::text,2)||'/'||
    lpad(counter::text,greatest(4,length(counter::text)),'0'),customer_id,customer_data,to_jsonb(shop),mode,interstate,
    coalesce(supplied_paper,shop.paper),auth.uid(),coalesce(billing_type,'normal'))
  returning id into bill_id;

  for line in select value from jsonb_array_elements(p_data->'lines') loop
    select * into strict product from public.products
    where shop_id=p_shop and id=(line->>'productId')::uuid and active for update;
    mobile := null;
    quantity := (line->>'qty')::integer;
    discount := coalesce((line->>'discount')::bigint,0);
    rate := product.rate;
    cost := 0;
    if quantity is null or quantity not between 1 and 10000 then raise exception 'Quantity must be between 1 and 10,000'; end if;
    if product.kind='serialized' then
      if quantity<>1 then raise exception 'A serialized device must have quantity one'; end if;
      select * into mobile from public.mobile_units
      where id=(line->>'mobileId')::uuid and shop_id=p_shop and product_id=product.id and status='available' for update;
      if not found then raise exception 'This device is unavailable'; end if;
      update public.mobile_units set status='sold' where id=mobile.id;
      select unit_cost into strict cost from private.mobile_costs where mobile_id=mobile.id;
      rate := mobile.rate;
    elsif line->>'mobileId' is not null then
      raise exception 'Only a serialized product can use a registered device';
    elsif product.kind='quantity' then
      select unit_cost into strict cost from private.product_costs where product_id=product.id;
    else
      select coalesce((select unit_cost from private.product_costs where product_id=product.id),0) into cost;
    end if;
    if line->>'rate' is not null and (line->>'rate')::integer<>rate then
      perform private.require(p_shop,'discount');
      rate := (line->>'rate')::integer;
    end if;
    if discount<>0 then perform private.require(p_shop,'discount'); end if;
    if rate<0 or discount<0 or discount>quantity::bigint*rate then raise exception 'Invalid rate or discount'; end if;

    gross := quantity::bigint*rate-discount;
    tax_bps := case when mode='none' then 0 else product.gst_bps end;
    taxable := case when mode='inclusive' then round(gross::numeric*10000/(10000+tax_bps)) else gross end;
    tax := case when mode='inclusive' then gross-taxable else round(taxable::numeric*tax_bps/10000) end;
    total := taxable+tax;
    details := jsonb_build_object('name',product.name,'sku',product.sku,'brand',product.brand,'model',product.model,
      'hsn',product.hsn,'warranty_days',case when billing_type is null then product.warranty_days else 0 end);
    if mobile.id is not null then
      details := details || jsonb_build_object('ram',mobile.ram,'storage',mobile.storage,'colour',mobile.colour) ||
        coalesce((select jsonb_object_agg(kind,code) from public.item_codes where shop_id=p_shop and mobile_id=mobile.id and kind<>'barcode'),'{}'::jsonb);
    end if;
    starts_on := null;
    expires_on := null;
    coverage := line->'warranty';
    if billing_type='warranty' and coverage is not null and coverage <> 'null'::jsonb then
      if jsonb_typeof(coverage) <> 'object'
        or coalesce(coverage->>'starts_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or coalesce(coverage->>'expires_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'Enter both warranty dates';
      end if;
      starts_on := (coverage->>'starts_on')::date;
      expires_on := (coverage->>'expires_on')::date;
      if expires_on<starts_on or expires_on-starts_on>3650 then
        raise exception 'Warranty end must be within 3,650 days of the start date';
      end if;
      details := private.warranty_item_details(details,coverage,mobile.id is not null,quantity)
        || jsonb_build_object('warranty_start',starts_on,'warranty_end',expires_on);
      covered_identifiers := array_remove(array[details->>'imei1',details->>'imei2',details->>'serial'],null);
      if identifiers && covered_identifiers then
        raise exception 'An IMEI or serial number can only appear once on a warranty bill';
      end if;
      identifiers := identifiers || covered_identifiers;
      has_coverage := true;
    elsif billing_type is null and product.warranty_days>0 then
      starts_on := local_date;
      expires_on := local_date+product.warranty_days;
    end if;

    if product.kind<>'service' then perform private.move_stock(p_shop,product.id,-quantity,'sale',bill_id,''); end if;

    insert into public.sales_invoice_items(shop_id,invoice_id,product_id,mobile_id,snapshot,qty,rate,gst_bps,discount,taxable,tax,total)
    values(p_shop,bill_id,product.id,mobile.id,details,quantity,rate,tax_bps,discount,taxable,tax,total)
    returning id into item_id;
    insert into private.sale_costs values(item_id,cost);
    if starts_on is not null then
      insert into public.warranties(shop_id,item_id,starts_on,expires_on)
      values(p_shop,item_id,starts_on,expires_on);
    end if;

    sum_discount := sum_discount+discount;
    sum_taxable := sum_taxable+taxable;
    sum_tax := sum_tax+tax;
    sum_total := sum_total+total;
  end loop;

  if billing_type='warranty' and not has_coverage then raise exception 'Add warranty dates to at least one item'; end if;

  for payment in select value from jsonb_array_elements(p_data->'payments') loop
    paid := (payment->>'amount')::bigint;
    if paid is null or paid<=0 then raise exception 'Payments must be positive'; end if;
    perform private.add_payment(p_shop,bill_id,payment->>'method',paid);
    sum_paid := sum_paid+paid;
  end loop;
  if sum_paid>sum_total then raise exception 'Payments exceed the bill total'; end if;
  if sum_paid<sum_total and customer_id is null then raise exception 'Choose a saved customer for credit or a partial payment'; end if;
  update public.sales_invoices set subtotal=sum_taxable,discount=sum_discount,tax=sum_tax,total=sum_total,paid=sum_paid where id=bill_id;
  return bill_id;
end;
$$;

-- A distinct RPC also prevents warranty checkout against an older database.
create or replace function public.create_warranty_sale(p_shop uuid,p_request uuid,p_data jsonb) returns uuid
language sql set search_path = '' as $$
  select public.create_sale(p_shop,p_request,p_data || '{"billing_type":"warranty"}'::jsonb);
$$;

create or replace function public.find_warranties_at_counter(p_shop uuid,p_reference text)
returns table(id uuid, invoice_number text, item_name text, model text, variant text, imei1 text, imei2 text, serial text, starts_on date, expires_on date, active boolean)
language plpgsql stable security definer set search_path = '' as $$
declare reference text := upper(trim(p_reference));
begin
  perform private.require(p_shop,'bill');
  if reference is null or length(reference) not between 1 and 140 then return; end if;
  return query
    select w.id, invoice.number, item.snapshot->>'name', item.snapshot->>'model', item.snapshot->>'variant',
      item.snapshot->>'imei1', item.snapshot->>'imei2', item.snapshot->>'serial', w.starts_on,w.expires_on,
      w.active and invoice.status='confirmed'
    from public.warranties w
    join public.sales_invoice_items item on item.shop_id=w.shop_id and item.id=w.item_id
    join public.sales_invoices invoice on invoice.shop_id=item.shop_id and invoice.id=item.invoice_id
    where w.shop_id=p_shop and reference in (upper(invoice.number),upper(item.snapshot->>'imei1'),
      upper(item.snapshot->>'imei2'),upper(item.snapshot->>'serial'))
    order by invoice.issued_at desc, w.id;
end;
$$;

create or replace function private.open_warranty_claim(p_shop uuid,p_warranty uuid,p_issue text,p_request uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare claim_date date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform private.lock_shop(p_shop);
  if exists (select 1 from public.warranty_claims where id=p_request and shop_id=p_shop and warranty_id=p_warranty) then
    return p_request;
  end if;
  if coalesce(length(trim(p_issue)),0)=0 then raise exception 'Enter the reported issue'; end if;
  if not exists (
    select 1 from public.warranties w
    join public.sales_invoice_items item on item.shop_id=w.shop_id and item.id=w.item_id
    join public.sales_invoices invoice on invoice.shop_id=item.shop_id and invoice.id=item.invoice_id
    where w.id=p_warranty and w.shop_id=p_shop and w.active and invoice.status='confirmed'
      and claim_date between w.starts_on and w.expires_on
  ) then raise exception 'Warranty claims can only be opened during the active coverage period'; end if;

  insert into public.warranty_claims(id,shop_id,warranty_id,issue) values(p_request,p_shop,p_warranty,trim(p_issue));
  return p_request;
end;
$$;

create or replace function public.open_warranty_claim_at_counter(p_shop uuid,p_warranty uuid,p_issue text,p_request uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(p_shop,'bill');
  if p_request is null then raise exception 'A claim request ID is required'; end if;
  return private.open_warranty_claim(p_shop,p_warranty,p_issue,p_request);
end;
$$;

create or replace function public.save_claim(p_shop uuid,p_warranty uuid,p_claim uuid,p_issue text,p_status text,p_resolution text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare claim_id uuid;
begin
  perform private.require(p_shop,'repair');
  if p_claim is null then return private.open_warranty_claim(p_shop,p_warranty,p_issue,gen_random_uuid()); end if;

  if p_status in ('rejected','completed') and coalesce(length(trim(p_resolution)),0)=0 then raise exception 'Record a resolution'; end if;
  update public.warranty_claims set status=p_status,resolution=coalesce(p_resolution,'')
  where shop_id=p_shop and id=p_claim and warranty_id=p_warranty returning id into claim_id;
  if not found then raise exception 'Warranty claim unavailable'; end if;
  return claim_id;
end;
$$;

revoke all on function private.open_warranty_claim(uuid,uuid,text,uuid) from public, anon, authenticated;
revoke all on function public.create_warranty_sale(uuid,uuid,jsonb), public.find_warranties_at_counter(uuid,text),
  public.open_warranty_claim_at_counter(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.create_warranty_sale(uuid,uuid,jsonb), public.find_warranties_at_counter(uuid,text),
  public.open_warranty_claim_at_counter(uuid,uuid,text,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
