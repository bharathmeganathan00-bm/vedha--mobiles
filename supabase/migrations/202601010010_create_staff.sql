-- Provision the shop membership in the same transaction as the Auth user.
create or replace function private.provision_staff_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  provision jsonb := new.raw_app_meta_data->'vedha_staff_provisioning';
  target_shop uuid := (provision->>'shop_id')::uuid;
  creator uuid := (provision->>'created_by')::uuid;
  staff_name text := btrim(provision->>'name');
  staff_role text := provision->>'role';
  creator_role text;
  prior_actor text;
begin
  if provision is null then return new; end if;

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

  -- Reuse the membership audit trigger with the verified creator as the actor.
  prior_actor := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', creator::text, true);
  insert into public.staff_members(shop_id,user_id,name,role)
  values (target_shop,new.id,staff_name,staff_role);
  perform set_config('request.jwt.claim.sub', coalesce(prior_actor, ''), true);
  return new;
end;
$$;

revoke all on function private.provision_staff_account() from public, anon, authenticated;

create or replace trigger vedha_provision_staff_account
after insert on auth.users for each row
when (new.raw_app_meta_data ? 'vedha_staff_provisioning')
execute function private.provision_staff_account();
