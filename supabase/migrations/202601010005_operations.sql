create function public.record_repair(p_shop uuid,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare job_id uuid;
declare prior public.repair_jobs;
declare next_status text:= coalesce(p_data->>'status','received');
declare customer uuid:= (p_data->>'customer_id')::uuid;
declare technician uuid:= (p_data->>'technician_id')::uuid;
begin
  perform private.require(p_shop,'repair');
  perform private.lock_shop(p_shop);
  if coalesce(length(trim(p_data->>'device')),0)=0 or coalesce(length(trim(p_data->>'issue')),0)=0 then
    raise exception 'Device and reported issue are required';
  end if;
  if p_id is null then
    insert into public.repair_jobs(shop_id,customer_id,device,imei,issue,work_notes,technician_id,estimate,labour,warranty_days,created_by)
    values(p_shop,customer,p_data->>'device',coalesce(p_data->>'imei',''),p_data->>'issue',coalesce(p_data->>'work_notes',''),technician,
      coalesce((p_data->>'estimate')::integer,0),coalesce((p_data->>'labour')::integer,0),coalesce((p_data->>'warranty_days')::integer,0),auth.uid())
    returning id into job_id;
  else
    select * into strict prior from public.repair_jobs where id=p_id and shop_id=p_shop for update;
    if prior.status in ('delivered','cancelled') then raise exception 'This repair is closed'; end if;
    if next_status='delivered' and prior.status<>'ready' then raise exception 'Mark the job ready before delivery'; end if;
    if next_status='cancelled' and exists(select 1 from public.repair_parts rp where rp.shop_id=p_shop and rp.job_id=p_id) then
      raise exception 'A repair that consumed parts needs a stock correction before cancellation';
    end if;
    update public.repair_jobs set customer_id=customer,device=p_data->>'device',imei=coalesce(p_data->>'imei',''),
      issue=p_data->>'issue',work_notes=coalesce(p_data->>'work_notes',''),technician_id=technician,
      estimate=coalesce((p_data->>'estimate')::integer,0),labour=coalesce((p_data->>'labour')::integer,0),
      warranty_days=coalesce((p_data->>'warranty_days')::integer,0),status=next_status where id=p_id returning id into job_id;
  end if;
  return job_id;
end;
$$;

create function public.consume_repair_part(p_shop uuid,p_job uuid,p_product uuid,p_qty integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(p_shop,'repair');
  perform private.lock_shop(p_shop);
  if p_qty<=0
    or not exists(select 1 from public.repair_jobs where shop_id=p_shop and id=p_job and status not in ('delivered','cancelled'))
    or not exists(select 1 from public.products where shop_id=p_shop and id=p_product and active and kind='quantity') then
    raise exception 'Select an open repair, a valid spare part and positive quantity';
  end if;
  perform private.move_stock(p_shop,p_product,-p_qty,'repair',p_job,'Repair part used');
  insert into public.repair_parts(shop_id,job_id,product_id,qty) values(p_shop,p_job,p_product,p_qty);
end;
$$;

create function public.save_claim(p_shop uuid,p_warranty uuid,p_claim uuid,p_issue text,p_status text,p_resolution text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare claim_id uuid;
begin
  perform private.require(p_shop,'repair');
  if p_claim is null then
    if coalesce(length(trim(p_issue)),0)=0 then raise exception 'Enter the reported issue'; end if;
    if not exists(select 1 from public.warranties where id=p_warranty and shop_id=p_shop and active
      and expires_on>=(now() at time zone 'Asia/Kolkata')::date) then raise exception 'Warranty is inactive or expired'; end if;
    insert into public.warranty_claims(shop_id,warranty_id,issue) values(p_shop,p_warranty,p_issue) returning id into claim_id;
  else
    if p_status in ('rejected','completed') and coalesce(length(trim(p_resolution)),0)=0 then raise exception 'Record a resolution'; end if;
    update public.warranty_claims set status=p_status,resolution=coalesce(p_resolution,'')
      where shop_id=p_shop and id=p_claim and warranty_id=p_warranty returning id into claim_id;
    if not found then raise exception 'Warranty claim unavailable'; end if;
  end if;
  return claim_id;
end;
$$;

create function public.open_register(p_shop uuid,p_amount bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare register_id uuid;
begin
  perform private.require(p_shop,'cash');
  perform private.lock_shop(p_shop);
  insert into public.cash_registers(shop_id,user_id,opening) values(p_shop,auth.uid(),p_amount) returning id into register_id;
  return register_id;
end;
$$;

create function public.close_register(p_shop uuid,p_id uuid,p_actual bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare register public.cash_registers;
declare expected_cash bigint;
begin
  perform private.require(p_shop,'cash');
  perform private.lock_shop(p_shop);
  select * into strict register from public.cash_registers where id=p_id and shop_id=p_shop and user_id=auth.uid() and closed_at is null for update;
  select register.opening+coalesce(sum(amount),0) into expected_cash from public.payments
    where shop_id=p_shop and created_by=auth.uid() and method='Cash' and created_at>=register.opened_at;
  update public.cash_registers set expected=expected_cash,actual=p_actual,closed_at=now() where id=p_id;
end;
$$;

create function public.shop_report(p_shop uuid,p_start date,p_end date) returns jsonb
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
        from sales s join public.sales_invoice_items l on l.invoice_id=s.id join private.sale_costs c on c.item_id=l.id)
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

create function public.change_staff(p_shop uuid,p_user uuid,p_role text,p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare prior text;
begin
  perform private.require(p_shop,'staff');
  perform private.lock_shop(p_shop);
  select role into strict prior from public.staff_members where shop_id=p_shop and user_id=p_user for update;
  if prior='owner' or p_role='owner' or p_user=auth.uid() then raise exception 'Owner and personal permissions are managed separately'; end if;
  if (prior='admin' or p_role='admin') and private.role_at(p_shop)<>'owner' then
    raise exception 'Only the owner can manage administrators';
  end if;
  update public.staff_members set role=p_role,active=p_active where shop_id=p_shop and user_id=p_user;
end;
$$;

revoke execute on function public.record_repair(uuid,uuid,jsonb),public.consume_repair_part(uuid,uuid,uuid,integer),
  public.save_claim(uuid,uuid,uuid,text,text,text),public.open_register(uuid,bigint),public.close_register(uuid,uuid,bigint),
  public.shop_report(uuid,date,date),public.change_staff(uuid,uuid,text,boolean) from public,anon;
grant execute on function public.record_repair(uuid,uuid,jsonb),public.consume_repair_part(uuid,uuid,uuid,integer),
  public.save_claim(uuid,uuid,uuid,text,text,text),public.open_register(uuid,bigint),public.close_register(uuid,uuid,bigint),
  public.shop_report(uuid,date,date),public.change_staff(uuid,uuid,text,boolean) to authenticated;

