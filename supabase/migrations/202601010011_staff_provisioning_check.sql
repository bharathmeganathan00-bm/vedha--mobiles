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
  );
end;
$$;

revoke all on function public.check_staff_provisioning(uuid,text) from public, anon, authenticated;
grant execute on function public.check_staff_provisioning(uuid,text) to authenticated;

notify pgrst, 'reload schema';
