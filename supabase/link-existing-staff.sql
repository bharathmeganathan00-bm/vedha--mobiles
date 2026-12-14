-- Run once in the V2 SQL Editor after filling the three values below.
-- Select the role to give this existing Auth user in Vedha Mobiles.
do $$
declare
  staff_uid_text constant text := 'REPLACE_WITH_AUTH_USER_UID';
  staff_name constant text := 'REPLACE_WITH_STAFF_NAME';
  staff_role constant text := 'REPLACE_WITH_ROLE';
  shop constant uuid := 'b62a4b79-eaaf-4b55-935c-7b6678b431f0';
  staff_uid uuid;
  email_confirmed boolean;
  has_password boolean;
begin
  if staff_uid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Paste the existing User UID from Authentication > Users';
  end if;
  staff_uid := staff_uid_text::uuid;

  if staff_name = 'REPLACE_WITH_STAFF_NAME' or char_length(btrim(staff_name)) not between 1 and 140 then
    raise exception 'Enter the name to show in Staff Management';
  end if;
  if staff_role not in ('admin','manager','staff') then
    raise exception 'Choose admin, manager, or staff';
  end if;
  if not exists (select 1 from public.staff_members where shop_id = shop and role = 'owner' and active) then
    raise exception 'The V2 shop needs an active owner before linking staff';
  end if;

  select email_confirmed_at is not null, nullif(encrypted_password,'') is not null
  into email_confirmed, has_password
  from auth.users where id = staff_uid and nullif(email,'') is not null;
  if not found then
    raise exception 'That email account does not exist in this V2 project';
  end if;

  insert into public.staff_members(shop_id,user_id,name,role,active)
  values (shop,staff_uid,btrim(staff_name),staff_role,true)
  on conflict (shop_id,user_id) do nothing;

  if not exists (
    select 1 from public.staff_members
    where shop_id = shop and user_id = staff_uid and role = staff_role and active
  ) then
    raise exception 'This user already has different access. Use Edit access in Staff Management';
  end if;

  raise notice 'Staff membership is active. Email confirmed: %, password set: %', email_confirmed, has_password;
end;
$$;
