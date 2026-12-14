begin;

alter table public.staff_members drop constraint if exists staff_members_role_check;

update public.staff_members
set role = 'staff'
where role in ('cashier','technician','inventory','accountant');

alter table public.staff_members add constraint staff_members_role_check
check (role in ('owner','admin','manager','staff'));

create or replace function private.can(p_shop uuid, p_action text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(case private.role_at(p_shop)
    when 'owner' then true
    when 'admin' then p_action <> 'owner'
    when 'manager' then p_action=any(array['member','bill','sales','revise','discount','inventory','purchase','repair','expenses','cash','reports','cost','customers','suppliers'])
    when 'staff' then p_action=any(array['member','bill','sales','cash','customers'])
    else false end,false);
$$;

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
  -- Accounts awaiting their first membership can still carry an older role in Auth.
  if staff_role in ('cashier','technician','inventory','accountant') then staff_role := 'staff'; end if;
  if staff_role is null or staff_role not in ('admin','manager','staff')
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

revoke all on function private.attach_provisioned_staff(uuid,jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
