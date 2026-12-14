-- Supabase Auth creates the user and then writes app_metadata in the same transaction.
-- This migration can also be applied directly to an existing V2 shop in SQL Editor.
begin;

create or replace function private.attach_provisioned_staff(p_user uuid, p_details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  target_shop uuid := (p_details->>'shop_id')::uuid;
  creator uuid := (p_details->>'created_by')::uuid;
  staff_name text := btrim(p_details->>'name');
  staff_role text := p_details->>'role';
  creator_role text;
  prior_actor text;
begin
  if staff_role is null or staff_role not in ('admin','manager','cashier','technician','inventory','accountant')
    or staff_name is null or char_length(staff_name) not between 1 and 140 then
    raise exception 'Invalid staff account details' using errcode = '22023';
  end if;

  select role into creator_role from public.staff_members
  where shop_id = target_shop and user_id = creator and active
  for share;

  if creator_role is null or creator_role not in ('owner','admin') or (staff_role = 'admin' and creator_role <> 'owner') then
    raise exception 'Your role cannot create this staff account' using errcode = '42501';
  end if;

  prior_actor := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', creator::text, true);
  insert into public.staff_members(shop_id,user_id,name,role)
  values (target_shop,p_user,staff_name,staff_role)
  on conflict (shop_id,user_id) do nothing;
  perform set_config('request.jwt.claim.sub', coalesce(prior_actor, ''), true);
end;
$$;

create or replace function private.provision_staff_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  provision jsonb := new.raw_app_meta_data->'vedha_staff_provisioning';
begin
  if tg_op = 'UPDATE' then
    if provision is not distinct from old.raw_app_meta_data->'vedha_staff_provisioning' then return new; end if;
  end if;
  perform private.attach_provisioned_staff(new.id,provision);
  return new;
end;
$$;

revoke all on function private.attach_provisioned_staff(uuid,jsonb) from public, anon, authenticated;
revoke all on function private.provision_staff_account() from public, anon, authenticated;

create or replace trigger vedha_provision_staff_account
after insert or update of raw_app_meta_data on auth.users for each row
when (new.raw_app_meta_data ? 'vedha_staff_provisioning')
execute function private.provision_staff_account();

create or replace function public.check_staff_provisioning(p_shop uuid, p_role text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require(p_shop,'staff');
  if p_role = 'admin' and private.role_at(p_shop) <> 'owner' then
    raise exception 'Only the shop owner can create an administrator' using errcode = '42501';
  end if;

  return exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'vedha_provision_staff_account'
      and tgfoid = pg_catalog.to_regprocedure('private.provision_staff_account()')
      and tgenabled in ('O','A')
      and (tgtype & 20) = 20 -- Both INSERT and UPDATE events.
  );
end;
$$;

create or replace function public.restore_my_staff_membership() returns void
language plpgsql security definer set search_path = '' as $$
declare
  signed_in_user uuid := auth.uid();
  provision jsonb;
  target_shop uuid;
begin
  -- Use only server-managed metadata on the signed-in Auth user.
  select raw_app_meta_data->'vedha_staff_provisioning' into provision
  from auth.users where id = signed_in_user and email_confirmed_at is not null;

  if provision is null then return; end if;
  target_shop := (provision->>'shop_id')::uuid;

  if exists (select 1 from public.staff_members where user_id = signed_in_user and shop_id = target_shop)
    or exists (
      select 1 from public.audit_logs
      where shop_id = target_shop and entity = 'staff_members' and record_id = signed_in_user and action = 'delete'
    ) then return; end if;

  perform private.attach_provisioned_staff(signed_in_user,provision);
end;
$$;

revoke all on function public.check_staff_provisioning(uuid,text) from public, anon, authenticated;
revoke all on function public.restore_my_staff_membership() from public, anon, authenticated;
grant execute on function public.check_staff_provisioning(uuid,text), public.restore_my_staff_membership() to authenticated;

notify pgrst, 'reload schema';
commit;
