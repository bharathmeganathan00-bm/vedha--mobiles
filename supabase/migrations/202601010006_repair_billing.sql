create table private.repair_part_costs (
  part_id uuid primary key references public.repair_parts(id),
  unit_cost integer not null check (unit_cost>=0),
  rate integer not null check (rate>=0)
);

create function private.snapshot_part_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.repair_part_costs(part_id,unit_cost,rate)
  select new.id,c.unit_cost,p.rate from public.products p join private.product_costs c on c.product_id=p.id
    where p.id=new.product_id and p.shop_id=new.shop_id;
  if not found then raise exception 'The spare part has no recorded inventory cost'; end if;
  return new;
end;
$$;

create trigger snapshot_part_cost after insert on public.repair_parts
for each row execute function private.snapshot_part_cost();

create function public.bill_repair(p_shop uuid,p_job uuid,p_request uuid,p_method text,p_paid bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare job public.repair_jobs;
declare bill_id uuid;
declare service_product uuid;
declare cost integer;
declare rate integer;
declare service_item uuid;
declare parts text;
declare payments jsonb := '[]'::jsonb;
begin
  perform private.require(p_shop,'repair');
  perform private.require(p_shop,'bill');
  perform private.lock_shop(p_shop);
  select * into strict job from public.repair_jobs where shop_id=p_shop and id=p_job for update;
  if job.invoice_id is not null then return job.invoice_id; end if;
  if job.status<>'ready' or p_paid is null or p_paid<0 then raise exception 'Set the job to ready and enter a valid payment'; end if;
  if exists(select 1 from public.sales_invoices where shop_id=p_shop and request_id=p_request) then
    raise exception 'This request belongs to another invoice';
  end if;
  select coalesce(sum(c.unit_cost::bigint*r.qty),0)::integer,
         (job.labour+coalesce(sum(c.rate::bigint*r.qty),0))::integer,
         string_agg(p.name||' x '||r.qty::text,', ' order by r.created_at)
    into cost,rate,parts
    from public.repair_parts r join private.repair_part_costs c on c.part_id=r.id
    join public.products p on p.id=r.product_id where r.shop_id=p_shop and r.job_id=p_job;
  if rate<=0 then raise exception 'Record labour or parts charges before invoicing'; end if;
  insert into public.products(shop_id,name,sku,kind,rate,gst_bps,warranty_days,minimum_stock)
    values(p_shop,'Mobile repair · '||job.device,'REPAIR-'||upper(replace(p_job::text,'-','')),'service',rate,1800,job.warranty_days,0)
    returning id into service_product;
  insert into private.product_costs(product_id,unit_cost) values(service_product,cost);
  if p_paid>0 then payments:=jsonb_build_array(jsonb_build_object('method',p_method,'amount',p_paid)); end if;
  bill_id := public.create_sale(p_shop,p_request,jsonb_build_object(
    'mode','inclusive','customer',jsonb_build_object('id',job.customer_id),'payments',payments,
    'lines',jsonb_build_array(jsonb_build_object('productId',service_product,'qty',1))));
  select id into strict service_item from public.sales_invoice_items where shop_id=p_shop and invoice_id=bill_id;
  update public.sales_invoice_items set snapshot=snapshot||jsonb_build_object(
    'repair_number',upper(left(p_job::text,8)),'issue',job.issue,'serial',job.imei,
    'work_notes',concat_ws(' · ',nullif(job.work_notes,''),'Labour INR '||to_char(job.labour::numeric/100,'FM9999999990.00'),case when parts is not null then 'Parts: '||parts end)
  ) where id=service_item;
  update public.products set active=false where id=service_product;
  update public.repair_jobs set invoice_id=bill_id where id=p_job;
  return bill_id;
end;
$$;

revoke execute on function private.snapshot_part_cost() from public,anon,authenticated;
revoke execute on function public.bill_repair(uuid,uuid,uuid,text,bigint) from public,anon;
grant execute on function public.bill_repair(uuid,uuid,uuid,text,bigint) to authenticated;

