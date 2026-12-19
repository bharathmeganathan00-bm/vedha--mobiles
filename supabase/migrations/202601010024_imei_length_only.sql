begin;

create or replace function private.valid_imei(p_imei text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_imei ~ '^[0-9]{15}$', false);
$$;

commit;
