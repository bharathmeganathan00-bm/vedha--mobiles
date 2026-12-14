-- Optional sample catalog for the V2 development database.
-- Create the Auth user and run bootstrap-owner.sql before running this file.
do $$
declare
  shop uuid := 'b62a4b79-eaaf-4b55-935c-7b6678b431f0';
  owner uuid;
begin
  select user_id into owner
  from public.staff_members
  where shop_id=shop and role='owner' and active
  order by created_at,user_id
  limit 1;
  if owner is null then
    raise exception using
      message = 'No active owner is linked to the Vedha Mobiles V2 development shop',
      hint = 'Create or locate the user in Authentication > Users, then run supabase/bootstrap-owner.sql with that User UID before retrying this optional seed.';
  end if;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner)::text,true);
  perform pg_advisory_xact_lock(hashtextextended(shop::text,4923));
  if not exists (select 1 from public.products where shop_id=shop and sku='DEV-A55-COVER') then
    perform public.save_product(shop,null,jsonb_build_object(
      'name','Samsung A55 Back Cover','sku','DEV-A55-COVER','kind','quantity','brand','Samsung','model','A55',
      'rate',20000,'unit_cost',8000,'opening',10,'gst_bps',1800,'minimum_stock',2,'warranty_days',0,
      'category_id',(select id from public.categories where shop_id=shop and name='Back Covers')));
  end if;
  if not exists (select 1 from public.products where shop_id=shop and sku='DEV-ADAPTER20') then
    perform public.save_product(shop,null,jsonb_build_object(
      'name','USB-C 20W Adapter','sku','DEV-ADAPTER20','kind','quantity','rate',65000,'unit_cost',35000,
      'opening',6,'gst_bps',1800,'minimum_stock',2,'warranty_days',180,
      'category_id',(select id from public.categories where shop_id=shop and name='Chargers')));
  end if;
end;
$$;

