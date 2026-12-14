begin;

create or replace function private.can(p_shop uuid, p_action text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(case private.role_at(p_shop)
    when 'owner' then true
    when 'admin' then p_action <> 'owner'
    when 'manager' then p_action=any(array['member','bill','sales','revise','discount','inventory','purchase','repair','expenses','cash','reports','cost','customers','suppliers','settings'])
    when 'staff' then p_action=any(array['member','bill'])
    else false end,false);
$$;

-- Checkout can look up and create customers. Updating customer records is a management action.
alter policy shop_read on public.customers using (private.can(shop_id,'customers') or private.can(shop_id,'bill'));
alter policy shop_insert on public.customers with check (private.can(shop_id,'customers') or private.can(shop_id,'bill'));

-- Billing staff need their own receipts after checkout. Managers can view the whole shop's sales.
alter policy shop_read on public.sales_invoices using (
  private.can(shop_id,'sales') or (created_by=(select auth.uid()) and private.can(shop_id,'bill'))
);

alter policy shop_read on public.sales_invoice_items using (
  exists (select 1 from public.sales_invoices invoice where invoice.shop_id=sales_invoice_items.shop_id and invoice.id=sales_invoice_items.invoice_id)
);
alter policy shop_read on public.payments using (
  exists (select 1 from public.sales_invoices invoice where invoice.shop_id=payments.shop_id and invoice.id=payments.invoice_id)
);
alter policy shop_read on public.sales_returns using (
  exists (select 1 from public.sales_invoices invoice where invoice.shop_id=sales_returns.shop_id and invoice.id=sales_returns.invoice_id)
);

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
  -- paid holds gross collections. Net collections subtract amounts separately recorded as refunds.
  update public.sales_invoices set paid=paid+p_amount where id=p_invoice;
end;
$$;

commit;
