create function private.add_payment(p_shop uuid,p_invoice uuid,p_method text,p_amount bigint) returns void
language sql set search_path = '' as $$
  insert into public.payments(shop_id,invoice_id,method,amount,created_by)
  values(p_shop,p_invoice,p_method,p_amount,auth.uid());
$$;

create function public.create_sale(p_shop uuid,p_request uuid,p_data jsonb) returns uuid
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
  insert into public.sales_invoices(shop_id,request_id,number,customer_id,customer,shop_snapshot,mode,interstate,paper,created_by)
  values(p_shop,p_request,shop.invoice_prefix||'/'||right(financial_year::text,2)||right((financial_year+1)::text,2)||'/'||
    lpad(counter::text,greatest(4,length(counter::text)),'0'),customer_id,customer_data,to_jsonb(shop),mode,interstate,
    coalesce(supplied_paper,shop.paper),auth.uid())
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
      if not found then raise exception 'This IMEI is unavailable'; end if;
      update public.mobile_units set status='sold' where id=mobile.id;
      select unit_cost into strict cost from private.mobile_costs where mobile_id=mobile.id;
      rate := mobile.rate;
    elsif line->>'mobileId' is not null then
      raise exception 'Only a serialized product can have an IMEI';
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
      'hsn',product.hsn,'warranty_days',product.warranty_days);
    if mobile.id is not null then
      details := details || jsonb_build_object('ram',mobile.ram,'storage',mobile.storage,'colour',mobile.colour) ||
        coalesce((select jsonb_object_agg(kind,code) from public.item_codes where shop_id=p_shop and mobile_id=mobile.id and kind<>'barcode'),'{}'::jsonb);
    end if;
    if product.kind<>'service' then perform private.move_stock(p_shop,product.id,-quantity,'sale',bill_id,''); end if;

    insert into public.sales_invoice_items(shop_id,invoice_id,product_id,mobile_id,snapshot,qty,rate,gst_bps,discount,taxable,tax,total)
    values(p_shop,bill_id,product.id,mobile.id,details,quantity,rate,tax_bps,discount,taxable,tax,total)
    returning id into item_id;
    insert into private.sale_costs values(item_id,cost);
    if product.warranty_days>0 then
      insert into public.warranties(shop_id,item_id,starts_on,expires_on)
      values(p_shop,item_id,local_date,local_date+product.warranty_days);
    end if;

    sum_discount := sum_discount+discount;
    sum_taxable := sum_taxable+taxable;
    sum_tax := sum_tax+tax;
    sum_total := sum_total+total;
  end loop;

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

create function public.collect_payment(p_shop uuid,p_invoice uuid,p_method text,p_amount bigint,p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare bill public.sales_invoices;
declare returned bigint;
declare refunded bigint;
begin
  perform private.require(p_shop,'bill');
  perform private.lock_shop(p_shop);
  if exists(select 1 from public.payments where id=p_request and shop_id=p_shop and invoice_id=p_invoice) then return; end if;
  select * into strict bill from public.sales_invoices where shop_id=p_shop and id=p_invoice and status='confirmed' for update;
  select coalesce(sum(amount),0),coalesce(sum(r.refunded),0) into returned,refunded from public.sales_returns r where invoice_id=p_invoice;
  if p_amount is null or p_amount<=0 or p_amount>bill.total-returned-bill.paid+refunded then raise exception 'Payment exceeds the outstanding balance'; end if;
  insert into public.payments(id,shop_id,invoice_id,method,amount,created_by)
  values(p_request,p_shop,p_invoice,p_method,p_amount,auth.uid());
  -- paid holds gross collections. Net collections subtract amounts separately recorded as refunds.
  update public.sales_invoices set paid=paid+p_amount where id=p_invoice;
end;
$$;

create function public.return_sale_item(p_shop uuid,p_invoice uuid,p_line uuid,p_qty integer,p_reason text,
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
  select * into strict product from public.products where id=line.product_id;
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
  if p_restock and product.kind<>'service' then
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

create function public.revise_invoice_details(p_shop uuid,p_invoice uuid,p_issued timestamptz,p_customer jsonb,p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare prior public.sales_invoices;
declare revised public.sales_invoices;
begin
  perform private.require(p_shop,'revise');
  perform private.lock_shop(p_shop);
  if coalesce(length(trim(p_reason)),0)=0 or p_issued>now() then raise exception 'A reason and a valid date are required'; end if;
  select * into strict prior from public.sales_invoices where shop_id=p_shop and id=p_invoice and status='confirmed' for update;
  if prior.mode<>'none' then raise exception 'Use a credit or debit correction for a posted GST invoice'; end if;
  if p_issued<>prior.issued_at then
    perform private.require(p_shop,'settings');
    if date_trunc('month',p_issued at time zone 'Asia/Kolkata')<>date_trunc('month',prior.issued_at at time zone 'Asia/Kolkata')
      or exists(select 1 from public.warranties w join public.sales_invoice_items i on i.id=w.item_id where i.invoice_id=p_invoice) then
      raise exception 'This invoice date cannot be changed here';
    end if;
  end if;
  if prior.customer_id is not null and (p_customer->>'id') is distinct from prior.customer_id::text then
    raise exception 'Keep the original customer linked to this invoice';
  end if;
  update public.sales_invoices set issued_at=p_issued,customer=p_customer where id=p_invoice returning * into revised;
  insert into public.invoice_revisions(shop_id,invoice_id,changed_by,reason,previous,current)
  values(p_shop,p_invoice,auth.uid(),p_reason,to_jsonb(prior),to_jsonb(revised));
end;
$$;

revoke execute on function private.add_payment(uuid,uuid,text,bigint) from public,anon,authenticated;
revoke execute on function public.create_sale(uuid,uuid,jsonb),public.collect_payment(uuid,uuid,text,bigint,uuid),
  public.return_sale_item(uuid,uuid,uuid,integer,text,boolean,text,uuid),
  public.revise_invoice_details(uuid,uuid,timestamptz,jsonb,text) from public,anon;
grant execute on function public.create_sale(uuid,uuid,jsonb),public.collect_payment(uuid,uuid,text,bigint,uuid),
  public.return_sale_item(uuid,uuid,uuid,integer,text,boolean,text,uuid),
  public.revise_invoice_details(uuid,uuid,timestamptz,jsonb,text) to authenticated;

