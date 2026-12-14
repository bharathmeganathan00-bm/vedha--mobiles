-- Run in SQL Editor for the separate V2 project after applying its migrations.
-- Create the user in Authentication > Users, then paste its User UID below.
do $$
declare
  owner_uid_text constant text := 'REPLACE_WITH_V2_AUTH_USER_UUID';
  shop constant uuid := 'b62a4b79-eaaf-4b55-935c-7b6678b431f0';
  owner_uid uuid;
begin
  if owner_uid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Replace the owner_uid_text value with the User UID from Authentication > Users';
  end if;
  owner_uid := owner_uid_text::uuid;

  if to_regclass('public.staff_members') is null or to_regclass('public.shops') is null then
    raise exception 'Apply the Vedha Mobiles V2 migrations before setting up the owner';
  end if;
  if not exists (select 1 from public.shops where id = shop) then
    raise exception 'The V2 shop is missing. Apply the default branding migration before setting up the owner';
  end if;
  if not exists (select 1 from auth.users where id = owner_uid) then
    raise exception 'That User UID does not exist in this Supabase project';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(shop::text, 4923));
  if exists (
    select 1 from public.staff_members where shop_id = shop and user_id = owner_uid and role = 'owner' and active
  ) then
    raise notice 'The selected user is already the active V2 owner';
    return;
  end if;
  if exists (select 1 from public.staff_members where shop_id = shop and role = 'owner') then
    raise exception 'This shop already has an owner. Use the existing owner account';
  end if;
  if exists (select 1 from public.staff_members where shop_id = shop and user_id = owner_uid) then
    raise exception 'This user already has a staff role. Select a new Auth user for first-owner setup';
  end if;

  insert into public.staff_members(shop_id, user_id, name, role)
  values (shop, owner_uid, 'Shop owner', 'owner');
  raise notice 'V2 shop owner created';
end;
$$;
