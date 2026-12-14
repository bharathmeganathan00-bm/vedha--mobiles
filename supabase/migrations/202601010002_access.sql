revoke all on schema private from public;
grant usage on schema private to authenticated;

create function private.role_at(p_shop uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role from public.staff_members where shop_id=p_shop and user_id=auth.uid() and active;
$$;

create function private.can(p_shop uuid, p_action text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(case private.role_at(p_shop)
    when 'owner' then true
    when 'admin' then p_action <> 'owner'
    when 'manager' then p_action=any(array['member','bill','sales','revise','discount','inventory','purchase','repair','expenses','cash','reports','cost','customers','suppliers'])
    when 'cashier' then p_action=any(array['member','bill','sales','cash','customers'])
    when 'technician' then p_action=any(array['member','repair','customers'])
    when 'inventory' then p_action=any(array['member','inventory','purchase','cost','suppliers'])
    when 'accountant' then p_action=any(array['member','sales','expenses','reports','cost','suppliers','customers'])
    else false end,false);
$$;

create function private.require(p_shop uuid, p_action text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can(p_shop,p_action) then
    raise exception 'Your role cannot perform this action' using errcode='42501';
  end if;
end;
$$;

create function private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  old_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  new_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_data jsonb := coalesce(new_row,old_row);
begin
  insert into public.audit_logs(shop_id,actor_id,action,entity,record_id,old_data,new_data)
  values(coalesce((row_data->>'shop_id')::uuid,(row_data->>'id')::uuid), auth.uid(),lower(tg_op),tg_table_name,
         coalesce((row_data->>'id')::uuid,(row_data->>'user_id')::uuid),old_row,new_row);
  return coalesce(new,old);
end;
$$;

alter table public.shops enable row level security;
alter table public.staff_members enable row level security;
revoke all on public.shops,public.staff_members from anon,authenticated;
grant select on public.shops,public.staff_members to authenticated;
grant update(name,address,phone,gstin,email,state,paper,print_artwork,use_paper_artwork,logo_path,invoice_prefix,footer,allow_no_tax)
  on public.shops to authenticated;
create policy shops_read on public.shops for select to authenticated using (private.can(id,'member'));
create policy shops_edit on public.shops for update to authenticated using (private.can(id,'settings')) with check (private.can(id,'settings'));
create policy staff_read on public.staff_members for select to authenticated
  using (user_id=(select auth.uid()) or private.can(shop_id,'staff') or private.can(shop_id,'repair'));

do $$
declare rule record;
begin
  for rule in select * from (values
    ('categories','member','inventory'),
    ('customers','customers','customers'),
    ('suppliers','suppliers','suppliers'),
    ('products','member',null),
    ('mobile_units','member',null),
    ('item_codes','member',null),
    ('stock_movements','inventory',null),
    ('sales_invoices','sales',null),
    ('sales_invoice_items','sales',null),
    ('payments','sales',null),
    ('sales_returns','sales',null),
    ('purchases','purchase',null),
    ('expenses','expenses','expenses'),
    ('repair_jobs','repair',null),
    ('repair_parts','repair',null),
    ('warranties','sales',null),
    ('warranty_claims','repair',null),
    ('cash_registers','cash',null),
    ('audit_logs','staff',null),
    ('invoice_revisions','sales',null)
  ) as rules(table_name,read_action,write_action)
  loop
    execute format('alter table public.%I enable row level security',rule.table_name);
    execute format('revoke all on public.%I from anon,authenticated',rule.table_name);
    execute format('grant select on public.%I to authenticated',rule.table_name);
    execute format('create policy shop_read on public.%I for select to authenticated using (private.can(shop_id,%L))',rule.table_name,rule.read_action);
    if rule.write_action is not null then
      execute format('grant insert,update on public.%I to authenticated',rule.table_name);
      execute format('create policy shop_insert on public.%I for insert to authenticated with check (private.can(shop_id,%L))',rule.table_name,rule.write_action);
      execute format('create policy shop_update on public.%I for update to authenticated using (private.can(shop_id,%L)) with check (private.can(shop_id,%L))',
        rule.table_name,rule.write_action,rule.write_action);
    end if;
  end loop;
end;
$$;

-- Prevent moving records across shops or rewriting creation metadata through the API.
revoke update on public.categories,public.customers,public.suppliers,public.expenses from authenticated;
grant update(name) on public.categories to authenticated;
grant update(name,phone,email,address,gstin,notes) on public.customers,public.suppliers to authenticated;
grant update(category,amount,method,description,incurred_on,cancelled) on public.expenses to authenticated;

drop policy shop_read on public.cash_registers;
create policy register_read on public.cash_registers for select to authenticated
  using (private.can(shop_id,'reports') or (private.can(shop_id,'cash') and user_id=(select auth.uid())));

do $$
declare t text;
begin
  foreach t in array array['shops','staff_members','products','stock_movements','sales_invoices','sales_returns','purchases','expenses','repair_jobs','warranty_claims']
  loop
    execute format('create trigger audit_change after insert or update or delete on public.%I for each row execute function private.audit_change()', t);
  end loop;
end;
$$;

revoke all on all functions in schema private from public,anon,authenticated;
grant execute on function private.can(uuid,text) to authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('shop-branding','shop-branding',false,2097152,array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy read_branding on storage.objects for select to authenticated using (
  bucket_id='shop-branding' and exists (
    select 1 from public.shops where shops.id::text=(storage.foldername(name))[1]
  )
);
create policy upload_branding on storage.objects for insert to authenticated with check (
  bucket_id='shop-branding' and exists (
    select 1 from public.shops where shops.id::text=(storage.foldername(name))[1] and private.can(shops.id,'settings')
  )
);

