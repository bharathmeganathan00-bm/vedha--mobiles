begin;

-- Keep the membership row for repair assignments and the audit history.
alter table public.staff_members add column if not exists deleted_at timestamptz;
alter table public.staff_members drop constraint if exists staff_members_deleted_inactive;
alter table public.staff_members add constraint staff_members_deleted_inactive check (deleted_at is null or not active);

create or replace function public.delete_staff(p_shop uuid, p_user uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  target public.staff_members;
begin
  perform private.require(p_shop,'staff');
  perform private.lock_shop(p_shop);
  perform private.require(p_shop,'staff');

  select * into target from public.staff_members where shop_id=p_shop and user_id=p_user for update;
  if not found then raise exception 'This user does not belong to this shop'; end if;
  if target.role='owner' or p_user=auth.uid() then
    raise exception 'You cannot delete the shop owner or your own account' using errcode='42501';
  end if;
  if target.role='admin' and private.role_at(p_shop)<>'owner' then
    raise exception 'Only the shop owner can delete an administrator' using errcode='42501';
  end if;

  if target.deleted_at is not null then return target.deleted_at; end if;
  update public.staff_members set active=false, deleted_at=now()
  where shop_id=p_shop and user_id=p_user returning deleted_at into target.deleted_at;
  return target.deleted_at;
end;
$$;

create or replace function public.change_staff(p_shop uuid,p_user uuid,p_role text,p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare target public.staff_members;
begin
  perform private.require(p_shop,'staff');
  perform private.lock_shop(p_shop);
  perform private.require(p_shop,'staff');
  select * into target from public.staff_members where shop_id=p_shop and user_id=p_user for update;
  if not found or target.deleted_at is not null then raise exception 'This staff account is unavailable'; end if;
  if target.role='owner' or p_role='owner' or p_user=auth.uid() then raise exception 'Owner and personal permissions are managed separately'; end if;
  if (target.role='admin' or p_role='admin') and private.role_at(p_shop)<>'owner' then
    raise exception 'Only the owner can manage administrators';
  end if;
  update public.staff_members set role=p_role,active=p_active where shop_id=p_shop and user_id=p_user;
end;
$$;

revoke all on function public.delete_staff(uuid,uuid) from public, anon, authenticated;
grant execute on function public.delete_staff(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
