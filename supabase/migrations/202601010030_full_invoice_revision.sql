begin;

alter table public.sales_invoice_items add column superseded boolean not null default false;
alter table public.invoice_revisions add column request_id uuid;
create unique index invoice_revisions_shop_request on public.invoice_revisions(shop_id,request_id) where request_id is not null;

create or replace function private.deduct_invoice_spares(p_shop uuid,p_invoice uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare item record;
begin
  for item in
    select spare_part_id,sum(qty-returned_qty)::integer as quantity
    from public.sales_invoice_items
    where shop_id=p_shop and invoice_id=p_invoice and spare_part_id is not null and not spare_stock_deducted and not superseded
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
    where shop_id=p_shop and invoice_id=p_invoice and spare_part_id=item.spare_part_id and not spare_stock_deducted and not superseded;
  end loop;
end;
$$;

create function public.revise_invoice(
  p_shop uuid,p_invoice uuid,p_request uuid,p_issued timestamptz,p_customer jsonb,p_mode text,p_interstate boolean,
  p_paper text,p_lines jsonb,p_payments jsonb,p_reason text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  prior public.sales_invoices;
  revised public.sales_invoices;
  shop public.shops;
  product public.products;
  spare public.spare_parts;
  mobile public.mobile_units;
  old_line public.sales_invoice_items;
  return_row record;
  line jsonb;
  payment jsonb;
  details jsonb;
  coverage jsonb;
  customer_data jsonb;
  previous_state jsonb;
  current_state jsonb;
  existing_invoice uuid;
  item_id uuid;
  quantity integer;
  rate integer;
  cost integer;
  payment_amount bigint;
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
  sum_refunded bigint := 0;
  return_total bigint := 0;
  return_refunded bigint := 0;
  remaining_refund bigint := 0;
  refund_amount bigint := 0;
  returned_qty integer;
  tax_bps integer;
  starts_on date;
  expires_on date;
  has_coverage boolean := false;
  identifiers text[] := array[]::text[];
  covered_identifiers text[];
  local_date date;
  summary text;
  billing_type text;
begin
  perform private.require(p_shop,'revise');
  perform private.lock_shop(p_shop);
  if p_request is null then raise exception 'A revision request ID is required'; end if;
  select invoice_id into existing_invoice
  from public.invoice_revisions where shop_id=p_shop and request_id=p_request;
  if found then
    if existing_invoice<>p_invoice then raise exception 'Revision request ID was already used'; end if;
    return;
  end if;
  if p_issued is null or not isfinite(p_issued) then raise exception 'Enter a valid invoice date and time'; end if;
  if p_issued>clock_timestamp() then raise exception 'Invoice date and time cannot be in the future'; end if;
  if jsonb_typeof(p_customer) is distinct from 'object' then raise exception 'Enter valid invoice customer details'; end if;
  if p_mode is null or p_mode not in ('none','inclusive','exclusive') then raise exception 'Choose a valid tax mode'; end if;
  if p_paper is null or p_paper not in ('58mm','80mm','A5','A4') then raise exception 'Choose a valid paper size'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 300 then
    raise exception 'Add between 1 and 300 bill lines';
  end if;
  if jsonb_typeof(p_payments) is distinct from 'array' or jsonb_array_length(p_payments)>10 then
    raise exception 'Supply a valid payment breakdown';
  end if;
  if coalesce(length(trim(p_reason)),0)=0 or length(trim(p_reason))>300 then
    raise exception 'Enter a revision reason of up to 300 characters';
  end if;

  select * into strict prior from public.sales_invoices
  where shop_id=p_shop and id=p_invoice and status='confirmed' for update;
  select * into strict shop from public.shops where id=p_shop;
  if p_mode='none' and not shop.allow_no_tax then raise exception 'No-tax billing is unavailable for this shop'; end if;
  if p_mode='none' and p_interstate then raise exception 'Interstate setting applies to GST bills'; end if;
  if p_mode<>'none' and length(trim(shop.gstin))<>15 then raise exception 'Configure the shop GSTIN before issuing GST bills'; end if;
  if p_issued is distinct from prior.issued_at then perform private.require(p_shop,'settings'); end if;
  if prior.customer_id is not null and (p_customer->>'id') is distinct from prior.customer_id::text then
    raise exception 'Keep the original customer linked to this invoice';
  end if;
  if prior.customer_id is null and nullif(p_customer->>'id','') is not null then
    raise exception 'Linking a saved customer requires selecting it in the customer picker';
  end if;

  select coalesce(sum(amount),0),coalesce(sum(refunded),0) into return_total,return_refunded
  from public.sales_returns where shop_id=p_shop and invoice_id=p_invoice;
  billing_type := coalesce(prior.billing_type,'normal');
  local_date := (p_issued at time zone 'Asia/Kolkata')::date;
  previous_state := to_jsonb(prior) || jsonb_build_object(
    'items',(select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb) from public.sales_invoice_items i where i.shop_id=p_shop and i.invoice_id=p_invoice),
    'payments',(select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb) from public.payments p where p.shop_id=p_shop and p.invoice_id=p_invoice),
    'returns',(select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb) from public.sales_returns r where r.shop_id=p_shop and r.invoice_id=p_invoice)
  );

  for old_line in
    select * from public.sales_invoice_items
    where shop_id=p_shop and invoice_id=p_invoice and not superseded
    order by id for update
  loop
    select coalesce(sum(r.qty),0)::integer into returned_qty
    from public.sales_returns r where r.shop_id=p_shop and r.invoice_id=p_invoice and r.item_id=old_line.id;
    if returned_qty<>old_line.returned_qty then raise exception 'Return quantities changed; reload this invoice and try again'; end if;
    if old_line.product_id is not null then
      select * into strict product from public.products where shop_id=p_shop and id=old_line.product_id;
      if old_line.mobile_id is not null and old_line.returned_qty=0 then
        if exists(select 1 from public.sales_invoice_items i
          where i.shop_id=p_shop and i.mobile_id=old_line.mobile_id and not i.superseded and i.invoice_id<>p_invoice) then
          raise exception 'A device on this invoice has since been sold on another invoice';
        end if;
        update public.mobile_units set status='available'
        where shop_id=p_shop and id=old_line.mobile_id and status='sold';
        if not found then raise exception 'A device on this invoice is no longer available to revise'; end if;
      end if;
      if product.kind<>'service' and old_line.qty-old_line.returned_qty>0 then
        perform private.move_stock(p_shop,product.id,old_line.qty-old_line.returned_qty,'invoice_revision',p_invoice,p_reason);
      end if;
    elsif old_line.spare_part_id is not null and old_line.spare_stock_deducted and old_line.qty-old_line.returned_qty>0 then
      update public.spare_parts as part
      set quantity=part.quantity+old_line.qty-old_line.returned_qty
      where part.shop_id=p_shop and part.id=old_line.spare_part_id;
      if not found then raise exception 'A spare part on this invoice is unavailable'; end if;
    end if;
    update public.warranties as warranty set active=false where warranty.shop_id=p_shop and warranty.item_id=old_line.id;
    update public.sales_invoice_items set superseded=true where shop_id=p_shop and id=old_line.id;
  end loop;

  for line in select value from jsonb_array_elements(p_lines) loop
    product := null;
    spare := null;
    mobile := null;
    item_id := null;
    quantity := (line->>'qty')::integer;
    discount := coalesce((line->>'discount')::bigint,0);
    rate := (line->>'rate')::integer;
    if quantity is null or quantity not between 1 and 10000 then raise exception 'Quantity must be between 1 and 10,000'; end if;
    if rate is null or rate<0 or discount<0 or discount>quantity::bigint*rate then raise exception 'Invalid rate or discount'; end if;

    if line->>'sparePartId' is not null then
      if line->>'productId' is not null or line->>'mobileId' is not null then raise exception 'A bill line must refer to one inventory item'; end if;
      select * into strict spare from public.spare_parts where shop_id=p_shop and id=(line->>'sparePartId')::uuid for update;
      if spare.quantity < quantity + coalesce((select sum(i.qty) from public.sales_invoice_items i
        where i.shop_id=p_shop and i.invoice_id=p_invoice and i.spare_part_id=spare.id and not i.superseded),0) then
        raise exception 'Not enough stock for spare part %', spare.name;
      end if;
      cost := spare.unit_cost;
      tax_bps := case when p_mode='none' then 0 else spare.gst_bps end;
      if rate<>spare.rate or discount<>0 then perform private.require(p_shop,'discount'); end if;
      details := jsonb_build_object('name',spare.name,'sku',spare.part_number,'brand','','model','',
        'hsn','','warranty_days',0,'compatible_models',spare.compatible_models,'details',spare.details);
    else
      if line->>'sparePartId' is not null then raise exception 'A bill line must refer to one inventory item'; end if;
      select * into strict product from public.products where shop_id=p_shop and id=(line->>'productId')::uuid for update;
      if product.kind='serialized' or private.is_phone_product(p_shop,product.id) then
        if quantity<>1 then raise exception 'A registered phone must have quantity one'; end if;
        if line->>'mobileId' is null then raise exception 'Select a registered phone by IMEI or serial number'; end if;
        select * into mobile from public.mobile_units
        where id=(line->>'mobileId')::uuid and shop_id=p_shop and product_id=product.id and status='available' for update;
        if not found then raise exception 'This device is unavailable'; end if;
        update public.mobile_units set status='sold' where id=mobile.id;
        select unit_cost into strict cost from private.mobile_costs where mobile_id=mobile.id;
        if rate<>mobile.rate or discount<>0 then perform private.require(p_shop,'discount'); end if;
        rate := coalesce((line->>'rate')::integer,mobile.rate);
        details := jsonb_build_object('name',product.name,'sku',product.sku,'brand',product.brand,'model',product.model,
          'hsn',product.hsn,'warranty_days',case when billing_type='warranty' then 0 else product.warranty_days end,
          'ram',mobile.ram,'storage',mobile.storage,'colour',mobile.colour) ||
          coalesce((select jsonb_object_agg(kind,code) from public.item_codes where shop_id=p_shop and mobile_id=mobile.id and kind<>'barcode'),'{}'::jsonb);
      else
        if line->>'mobileId' is not null then raise exception 'Only a registered device can use an IMEI'; end if;
        if product.kind='quantity' then
          select unit_cost into strict cost from private.product_costs where product_id=product.id;
        else
          select coalesce((select unit_cost from private.product_costs where product_id=product.id),0) into cost;
        end if;
        if rate<>product.rate or discount<>0 then perform private.require(p_shop,'discount'); end if;
        details := jsonb_build_object('name',product.name,'sku',product.sku,'brand',product.brand,'model',product.model,
          'hsn',product.hsn,'warranty_days',case when billing_type='warranty' then 0 else product.warranty_days end);
      end if;
      tax_bps := case when p_mode='none' then 0 else product.gst_bps end;
      if product.kind<>'service' then perform private.move_stock(p_shop,product.id,-quantity,'invoice_revision',p_invoice,p_reason); end if;
    end if;

    if line->>'rate' is null then
      rate := case when spare.id is not null then spare.rate when mobile.id is not null then mobile.rate else product.rate end;
    end if;
    if rate<0 or discount<0 or discount>quantity::bigint*rate then raise exception 'Invalid rate or discount'; end if;
    gross := quantity::bigint*rate-discount;
    taxable := case when p_mode='inclusive' then round(gross::numeric*10000/(10000+tax_bps)) else gross end;
    tax := case when p_mode='inclusive' then gross-taxable when p_mode='exclusive' then round(taxable::numeric*tax_bps/10000) else 0 end;
    total := taxable+tax;

    starts_on := null;
    expires_on := null;
    coverage := line->'warranty';
    if spare.id is null and billing_type='warranty' and coverage is not null and coverage<>'null'::jsonb then
      if jsonb_typeof(coverage)<>'object'
        or coalesce(coverage->>'starts_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or coalesce(coverage->>'expires_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'Enter both warranty dates';
      end if;
      starts_on := (coverage->>'starts_on')::date;
      expires_on := (coverage->>'expires_on')::date;
      if expires_on<starts_on or expires_on-starts_on>3650 then raise exception 'Warranty end must be within 3,650 days of the start date'; end if;
      details := private.warranty_item_details(details,coverage,mobile.id is not null,quantity)
        || jsonb_build_object('warranty_start',starts_on,'warranty_end',expires_on);
      covered_identifiers := array_remove(array[details->>'imei1',details->>'imei2',details->>'serial'],null);
      if identifiers && covered_identifiers then raise exception 'An IMEI or serial number can only appear once on a warranty bill'; end if;
      identifiers := identifiers || covered_identifiers;
      has_coverage := true;
    elsif spare.id is null and billing_type='normal' and product.warranty_days>0 then
      starts_on := local_date;
      expires_on := local_date+product.warranty_days;
    end if;

    insert into public.sales_invoice_items(shop_id,invoice_id,product_id,spare_part_id,mobile_id,snapshot,qty,rate,gst_bps,discount,taxable,tax,total)
    values(p_shop,p_invoice,product.id,spare.id,mobile.id,details,quantity,rate,tax_bps,discount,taxable,tax,total)
    returning id into item_id;
    insert into private.sale_costs values(item_id,cost);
    if starts_on is not null then insert into public.warranties(shop_id,item_id,starts_on,expires_on) values(p_shop,item_id,starts_on,expires_on); end if;
    sum_discount := sum_discount+discount;
    sum_taxable := sum_taxable+taxable;
    sum_tax := sum_tax+tax;
    sum_total := sum_total+total;
  end loop;

  if billing_type='warranty' and not has_coverage then raise exception 'Add warranty dates to at least one item'; end if;
  delete from public.payments where shop_id=p_shop and invoice_id=p_invoice;
  for payment in select value from jsonb_array_elements(p_payments) loop
    if payment->>'method' not in ('Cash','UPI','Card','Bank transfer') then raise exception 'Choose a valid payment method'; end if;
    payment_amount := (payment->>'amount')::bigint;
    if payment_amount is null or payment_amount=0 then raise exception 'Payment and refund amounts cannot be zero'; end if;
    perform private.add_payment(p_shop,p_invoice,payment->>'method',payment_amount);
    if payment_amount>0 then sum_paid := sum_paid+payment_amount;
    else sum_refunded := sum_refunded-payment_amount;
    end if;
  end loop;
  if sum_refunded>return_total then raise exception 'Refunds cannot exceed the total amount of prior returns'; end if;
  remaining_refund := sum_refunded;
  for return_row in
    select id,amount from public.sales_returns
    where shop_id=p_shop and invoice_id=p_invoice order by created_at,id for update
  loop
    refund_amount := least(return_row.amount,remaining_refund);
    update public.sales_returns as refund
    set refunded=refund_amount where refund.shop_id=p_shop and refund.id=return_row.id;
    remaining_refund := remaining_refund-refund_amount;
  end loop;
  return_refunded := sum_refunded;
  if sum_total<return_total-return_refunded then raise exception 'Edited total cannot be lower than the remaining credit from prior returns'; end if;
  if sum_paid>sum_total-return_total+return_refunded then raise exception 'Payments exceed the revised balance after prior returns'; end if;
  if sum_paid<sum_total-return_total+return_refunded and prior.customer_id is null then
    raise exception 'Choose a saved customer before leaving a balance on this bill';
  end if;

  update public.sales_invoices
  set issued_at=p_issued,customer=p_customer,mode=p_mode,interstate=coalesce(p_interstate,false),paper=p_paper,
    subtotal=sum_taxable,discount=sum_discount,tax=sum_tax,total=sum_total,paid=sum_paid
  where shop_id=p_shop and id=p_invoice returning * into revised;
  if sum_paid>0 then perform private.deduct_invoice_spares(p_shop,p_invoice); end if;

  current_state := to_jsonb(revised) || jsonb_build_object(
    'items',(select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb) from public.sales_invoice_items i where i.shop_id=p_shop and i.invoice_id=p_invoice),
    'payments',(select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb) from public.payments p where p.shop_id=p_shop and p.invoice_id=p_invoice),
    'returns',(select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb) from public.sales_returns r where r.shop_id=p_shop and r.invoice_id=p_invoice)
  );
  summary := left(trim(p_reason),300);
  insert into public.invoice_revisions(shop_id,invoice_id,changed_by,reason,previous,current,request_id)
  values(p_shop,p_invoice,auth.uid(),summary,previous_state,current_state,p_request);
end;
$$;

revoke execute on function public.revise_invoice(uuid,uuid,uuid,timestamptz,jsonb,text,boolean,text,jsonb,jsonb,text) from public,anon;
grant execute on function public.revise_invoice(uuid,uuid,uuid,timestamptz,jsonb,text,boolean,text,jsonb,jsonb,text) to authenticated;

create or replace function public.shop_report(p_shop uuid,p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare starts timestamptz;
declare ends timestamptz;
begin
  perform private.require(p_shop,'reports');
  if p_end<p_start or p_end-p_start>366 then raise exception 'Select a report period of up to one year'; end if;
  starts:=p_start::timestamp at time zone 'Asia/Kolkata';
  ends:=(p_end+1)::timestamp at time zone 'Asia/Kolkata';
  return (
    with sales as (
      select i.id,i.total,i.tax,i.paid,(i.issued_at at time zone 'Asia/Kolkata')::date as day
      from public.sales_invoices i where i.shop_id=p_shop and i.issued_at>=starts and i.issued_at<ends and i.status='confirmed'
    ), returned as (
      select r.amount,r.tax,(r.created_at at time zone 'Asia/Kolkata')::date as day,
        r.qty,r.item_id,r.restock from public.sales_returns r where r.shop_id=p_shop and r.created_at>=starts and r.created_at<ends
    ), activity as (
      select day,total as revenue from sales
      union all select day,-amount from returned
    ), days as (
      select d::date as day, coalesce((select sum(revenue) from activity a where a.day=d::date),0) as sales,
        coalesce((select sum(amount) from public.expenses e where e.shop_id=p_shop and e.incurred_on=d::date and not cancelled),0) as expenses
      from generate_series(p_start::timestamp,p_end::timestamp,interval '1 day') d
    )
    select jsonb_build_object('sales',(select coalesce(sum(sales),0) from days),
      'expenses',(select coalesce(sum(expenses),0) from days),
      'count',(select count(*) from sales),
      'tax',(select coalesce(sum(tax),0) from sales)-(select coalesce(sum(tax),0) from returned),
      'profit',(select coalesce(sum(l.taxable-l.qty::bigint*c.unit_cost),0)
        from sales s join public.sales_invoice_items l on l.invoice_id=s.id and not l.superseded join private.sale_costs c on c.item_id=l.id)
        -(select coalesce(sum(r.amount-r.tax-case when r.restock then r.qty::bigint*c.unit_cost else 0 end),0)
          from returned r join private.sale_costs c on c.item_id=r.item_id),
      'stock',(select coalesce(sum(stock),0) from public.products where shop_id=p_shop and active),
      'low_stock',(select count(*) from public.products where shop_id=p_shop and active and kind<>'service' and stock<=minimum_stock),
      'repairs',(select count(*) from public.repair_jobs where shop_id=p_shop and status not in ('delivered','cancelled')),
      'customers_due',(select coalesce(sum(i.total-i.paid-coalesce(r.net,0)),0) from public.sales_invoices i
        left join lateral (select sum(sr.amount-sr.refunded) as net from public.sales_returns sr where sr.invoice_id=i.id) r on true
        where i.shop_id=p_shop and i.status='confirmed'),
      'supplier_due',(select coalesce(sum(total-paid),0) from public.purchases where shop_id=p_shop),
      'series',(select jsonb_agg(to_jsonb(days) order by day) from days),
      'payments',(select coalesce(jsonb_object_agg(method,value),'{}'::jsonb)
        from (select method,sum(amount) as value from public.payments where shop_id=p_shop and created_at>=starts and created_at<ends group by method) p)
    )
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
