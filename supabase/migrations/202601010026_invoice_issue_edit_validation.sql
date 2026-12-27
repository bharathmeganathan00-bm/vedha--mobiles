begin;

create or replace function public.revise_invoice_details(
  p_shop uuid, p_invoice uuid, p_issued timestamptz, p_customer jsonb, p_reason text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  prior public.sales_invoices;
  revised public.sales_invoices;
  issued_changed boolean;
  customer_changed boolean;
  summary text;
begin
  perform private.require(p_shop,'revise');
  perform private.lock_shop(p_shop);
  if p_issued is null or not isfinite(p_issued) then
    raise exception 'Enter a valid invoice date and time';
  end if;
  if p_issued > clock_timestamp() then
    raise exception 'Invoice date and time cannot be in the future';
  end if;
  if jsonb_typeof(p_customer) is distinct from 'object' then
    raise exception 'Enter valid invoice customer details';
  end if;

  select * into strict prior
  from public.sales_invoices
  where shop_id=p_shop and id=p_invoice and status='confirmed'
  for update;
  if prior.mode<>'none' then
    raise exception 'Use a credit or debit correction for a posted GST invoice';
  end if;
  issued_changed := p_issued is distinct from prior.issued_at;
  customer_changed := p_customer is distinct from prior.customer;
  if issued_changed then
    perform private.require(p_shop,'settings');
    if coalesce(length(trim(p_reason)),0)=0 then
      raise exception 'A reason is required when changing the invoice date or time';
    end if;
  end if;
  if prior.customer_id is not null and (p_customer->>'id') is distinct from prior.customer_id::text then
    raise exception 'Keep the original customer linked to this invoice';
  end if;
  if not issued_changed and not customer_changed then return; end if;

  summary := coalesce(nullif(trim(p_reason),''), case
    when issued_changed and customer_changed then 'Invoice date, time and customer details updated'
    when issued_changed then 'Invoice date and time updated'
    else 'Customer details updated'
  end);

  update public.sales_invoices set issued_at=p_issued,customer=p_customer
  where id=p_invoice returning * into revised;
  insert into public.invoice_revisions(shop_id,invoice_id,changed_by,reason,previous,current)
  values(p_shop,p_invoice,auth.uid(),summary,to_jsonb(prior),to_jsonb(revised));
end;
$$;

commit;
