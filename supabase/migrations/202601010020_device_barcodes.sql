begin;

create function private.generate_mobile_barcode() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.item_codes(shop_id,code,mobile_id,kind)
  values(new.shop_id,'VM'||upper(replace(new.id::text,'-','')),new.id,'barcode');
  return new;
end;
$$;

revoke all on function private.generate_mobile_barcode() from public,anon,authenticated;

insert into public.item_codes(shop_id,code,mobile_id,kind)
select mobile.shop_id,'VM'||upper(replace(mobile.id::text,'-','')),mobile.id,'barcode'
from public.mobile_units mobile
where not exists (
  select 1 from public.item_codes existing
  where existing.shop_id=mobile.shop_id and existing.mobile_id=mobile.id and existing.kind='barcode'
);

create trigger mobile_unit_barcode
after insert on public.mobile_units
for each row execute function private.generate_mobile_barcode();

commit;
