begin;

alter table public.spare_parts
  add column rate integer not null default 0 check (rate >= 0),
  add column unit_cost integer not null default 0 check (unit_cost >= 0),
  add column gst_bps integer not null default 1800 check (gst_bps between 0 and 10000);

drop policy spare_parts_read on public.spare_parts;
create policy spare_parts_read on public.spare_parts for select to authenticated
  using (private.can(shop_id,'inventory') or private.can(shop_id,'bill'));

alter table public.sales_invoice_items
  alter column product_id drop not null,
  add column spare_part_id uuid,
  add column spare_stock_deducted boolean not null default false,
  add constraint sale_line_inventory_reference check ((product_id is null) <> (spare_part_id is null)),
  add constraint sale_line_spare_has_no_mobile check (spare_part_id is null or mobile_id is null),
  add constraint sale_line_spare_fk foreign key (shop_id,spare_part_id) references public.spare_parts(shop_id,id);

create function private.deduct_invoice_spares(p_shop uuid,p_invoice uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare item record;
begin
  for item in
    select spare_part_id,sum(qty-returned_qty)::integer as quantity
    from public.sales_invoice_items
    where shop_id=p_shop and invoice_id=p_invoice and spare_part_id is not null and not spare_stock_deducted
    group by spare_part_id order by spare_part_id
  loop
    if item.quantity>0 then
      update public.spare_parts
      set quantity=quantity-item.quantity
      where shop_id=p_shop and id=item.spare_part_id and quantity>=item.quantity;
      if not found then
        raise exception 'Not enough stock for spare part %', item.spare_part_id;
      end if;
    end if;
    update public.sales_invoice_items
    set spare_stock_deducted=true
    where shop_id=p_shop and invoice_id=p_invoice and spare_part_id=item.spare_part_id and not spare_stock_deducted;
  end loop;
end;
$$;

create function private.restock_returned_spare() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.restock then
    update public.spare_parts spare set quantity=spare.quantity+new.qty
    from public.sales_invoice_items item
    where item.shop_id=new.shop_id and item.id=new.item_id
      and item.spare_part_id=spare.id and item.spare_stock_deducted;
  end if;
  return new;
end;
$$;

create trigger restock_returned_spare after insert on public.sales_returns
  for each row execute function private.restock_returned_spare();

create or replace function public.collect_payment(p_shop uuid,p_invoice uuid,p_method text,p_amount bigint,p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare bill public.sales_invoices;
declare returned bigint;
declare refunded bigint;
begin
  perform private.require(p_shop,'sales');
  perform private.lock_shop(p_shop);
  if exists(select 1 from public.payments where id=p_request and shop_id=p_shop and invoice_id=p_invoice) then return; end if;
  select * into strict bill from public.sales_invoices where shop_id=p_shop and id=p_invoice and status='confirmed' for update;
  select coalesce(sum(amount),0),coalesce(sum(r.refunded),0) into returned,refunded from public.sales_returns r where invoice_id=p_invoice;
  if p_amount is null or p_amount<=0 or p_amount>bill.total-returned-bill.paid+refunded then raise exception 'Payment exceeds the outstanding balance'; end if;
  insert into public.payments(id,shop_id,invoice_id,method,amount,created_by)
  values(p_request,p_shop,p_invoice,p_method,p_amount,auth.uid());
  update public.sales_invoices set paid=paid+p_amount where id=p_invoice;
  perform private.deduct_invoice_spares(p_shop,p_invoice);
end;
$$;

create or replace function public.return_sale_item(p_shop uuid,p_invoice uuid,p_line uuid,p_qty integer,p_reason text,
  p_restock boolean,p_method text,p_request uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare bill public.sales_invoices;
declare line public.sales_invoice_items;
declare product public.products;
declare return_id uuid;
declare amount bigint;
declare tax bigint;
declare prior_total bigint;
declare prior_refunds bigint;
declare refund bigint;
begin
  perform private.require(p_shop,'revise');
  perform private.lock_shop(p_shop);
  select id into return_id from public.sales_returns where shop_id=p_shop and request_id=p_request;
  if found then return return_id; end if;
  select * into strict bill from public.sales_invoices where shop_id=p_shop and id=p_invoice and status='confirmed' for update;
  select * into strict line from public.sales_invoice_items where shop_id=p_shop and id=p_line and invoice_id=p_invoice for update;
  if line.product_id is not null then
    select * into strict product from public.products where id=line.product_id;
  else
    product := null;
  end if;
  if p_qty is null or p_qty<=0 or p_qty+line.returned_qty>line.qty then raise exception 'Return quantity exceeds the remaining sold units'; end if;
  tax := round(line.tax::numeric*(line.returned_qty+p_qty)/line.qty)-round(line.tax::numeric*line.returned_qty/line.qty);
  amount := tax+round(line.taxable::numeric*(line.returned_qty+p_qty)/line.qty)-round(line.taxable::numeric*line.returned_qty/line.qty);
  select coalesce(sum(r.amount),0),coalesce(sum(r.refunded),0) into prior_total,prior_refunds from public.sales_returns r where invoice_id=p_invoice;
  refund := greatest(0,bill.paid-prior_refunds-(bill.total-prior_total-amount));
  insert into public.sales_returns(shop_id,request_id,invoice_id,item_id,qty,amount,tax,refunded,reason,restock,created_by)
    values(p_shop,p_request,p_invoice,p_line,p_qty,amount,tax,refund,p_reason,p_restock,auth.uid()) returning id into return_id;
  update public.sales_invoice_items set returned_qty=returned_qty+p_qty where id=p_line;
  if line.mobile_id is not null then
    update public.mobile_units set status=case when p_restock then 'available' else 'damaged' end
    where shop_id=p_shop and id=line.mobile_id and status='sold';
    if not found then raise exception 'The device state has changed'; end if;
  end if;
  if p_restock and product.id is not null and product.kind<>'service' then
    if product.kind='quantity' then
      update private.product_costs set unit_cost=(
        select round((unit_cost::numeric*product.stock+sale_costs.unit_cost::numeric*p_qty)/(product.stock+p_qty))::integer
        from private.sale_costs where item_id=p_line
      ) where product_id=product.id;
    end if;
    perform private.move_stock(p_shop,product.id,p_qty,'return',return_id,p_reason);
  end if;
  if line.returned_qty+p_qty=line.qty then update public.warranties set active=false where item_id=p_line; end if;
  if refund>0 then perform private.add_payment(p_shop,p_invoice,p_method,-refund); end if;
  return return_id;
end;
$$;

create or replace function public.create_sale(p_shop uuid,p_request uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  shop public.shops;
  bill_id uuid;
  item_id uuid;
  product public.products;
  spare public.spare_parts;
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
  interstate boolean := coalesce((p_data->'interstate')::boolean,false);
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
    mobile := null;
    product := null;
    spare := null;
    quantity := (line->>'qty')::integer;
    discount := coalesce((line->>'discount')::bigint,0);
    if quantity is null or quantity not between 1 and 10000 then raise exception 'Quantity must be between 1 and 10,000'; end if;

    if line->>'sparePartId' is not null then
      if line->>'productId' is not null or line->>'mobileId' is not null then
        raise exception 'A bill line must refer to one inventory item';
      end if;
      select * into strict spare from public.spare_parts
      where shop_id=p_shop and id=(line->>'sparePartId')::uuid for update;
      if spare.rate<=0 then raise exception 'Set a selling price for spare part % before billing', spare.name; end if;
      if spare.quantity<quantity then raise exception 'Not enough stock for spare part %', spare.name; end if;
      rate := spare.rate;
      tax_bps := spare.gst_bps;
      cost := spare.unit_cost;
      details := jsonb_build_object('name',spare.name,'sku',spare.part_number,'brand','','model','',
        'hsn','','warranty_days',0,'compatible_models',spare.compatible_models,'details',spare.details);
    else
      select * into strict product from public.products
      where shop_id=p_shop and id=(line->>'productId')::uuid and active for update;
      rate := product.rate;
      cost := 0;
      if product.kind='serialized' or private.is_phone_product(p_shop,product.id) then
        if quantity<>1 then raise exception 'A registered phone must have quantity one'; end if;
        if line->>'mobileId' is null then raise exception 'Select a registered phone by IMEI or serial number'; end if;
        select * into mobile from public.mobile_units
        where id=(line->>'mobileId')::uuid and shop_id=p_shop and product_id=product.id and status='available' for update;
        if not found then raise exception 'This device is unavailable'; end if;
        update public.mobile_units set status='sold' where id=mobile.id;
        select unit_cost into strict cost from private.mobile_costs where mobile_id=mobile.id;
        rate := mobile.rate;
      elsif line->>'mobileId' is not null then
        raise exception 'Only a registered device can use an IMEI';
      elsif product.kind='quantity' then
        select unit_cost into strict cost from private.product_costs where product_id=product.id;
      else
        select coalesce((select unit_cost from private.product_costs where product_id=product.id),0) into cost;
      end if;
      tax_bps := case when mode='none' then 0 else product.gst_bps end;
      details := jsonb_build_object('name',product.name,'sku',product.sku,'brand',product.brand,'model',product.model,
        'hsn',product.hsn,'warranty_days',case when billing_type is null then product.warranty_days else 0 end);
      if mobile.id is not null then
        details := details || jsonb_build_object('ram',mobile.ram,'storage',mobile.storage,'colour',mobile.colour) ||
          coalesce((select jsonb_object_agg(kind,code) from public.item_codes where shop_id=p_shop and mobile_id=mobile.id and kind<>'barcode'),'{}'::jsonb);
      end if;
    end if;
    if mode='none' then tax_bps:=0; end if;
    if line->>'rate' is not null and (line->>'rate')::integer<>rate then
      perform private.require(p_shop,'discount');
      rate := (line->>'rate')::integer;
    end if;
    if discount<>0 then perform private.require(p_shop,'discount'); end if;
    if rate<0 or discount<0 or discount>quantity::bigint*rate then raise exception 'Invalid rate or discount'; end if;

    gross := quantity::bigint*rate-discount;
    taxable := case when mode='inclusive' then round(gross::numeric*10000/(10000+tax_bps)) else gross end;
    tax := case when mode='inclusive' then gross-taxable else round(taxable::numeric*tax_bps/10000) end;
    total := taxable+tax;
    starts_on := null;
    expires_on := null;
    coverage := line->'warranty';
    if spare.id is null and billing_type='warranty' and coverage is not null and coverage <> 'null'::jsonb then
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
    elsif spare.id is null and billing_type is null and product.warranty_days>0 then
      starts_on := local_date;
      expires_on := local_date+product.warranty_days;
    end if;

    if product.id is not null and product.kind<>'service' then
      perform private.move_stock(p_shop,product.id,-quantity,'sale',bill_id,'');
    end if;

    insert into public.sales_invoice_items(shop_id,invoice_id,product_id,spare_part_id,mobile_id,snapshot,qty,rate,gst_bps,discount,taxable,tax,total)
    values(p_shop,bill_id,product.id,spare.id,mobile.id,details,quantity,rate,tax_bps,discount,taxable,tax,total)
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
  if sum_paid>0 then perform private.deduct_invoice_spares(p_shop,bill_id); end if;
  return bill_id;
end;
$$;

revoke execute on function private.deduct_invoice_spares(uuid,uuid),private.restock_returned_spare() from public,anon,authenticated;
notify pgrst, 'reload schema';
commit;
