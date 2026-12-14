begin;

create or replace function private.warranty_item_details(p_snapshot jsonb,p_data jsonb,p_registered boolean,p_quantity integer) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  model text := nullif(trim(p_data->>'model'),'');
  variant text := nullif(trim(p_data->>'variant'),'');
  imei_one text := nullif(trim(p_data->>'imei1'),'');
  imei_two text := nullif(trim(p_data->>'imei2'),'');
  serial text := upper(nullif(trim(p_data->>'serial'),''));
begin
  p_snapshot := p_snapshot || jsonb_strip_nulls(jsonb_build_object('model',left(model,140),'variant',left(variant,140)));
  if p_registered then return p_snapshot; end if;

  -- Keep one copy of each value entered for this item, preferring the IMEI fields.
  imei_two := nullif(imei_two,imei_one);
  serial := nullif(nullif(serial,imei_one),imei_two);

  if (imei_one is not null and private.valid_imei(imei_one) is not true)
    or (imei_two is not null and private.valid_imei(imei_two) is not true) then
    raise exception 'Enter valid 15-digit IMEIs';
  end if;
  if (imei_one is not null or imei_two is not null or serial is not null) and p_quantity<>1 then
    raise exception 'A warranty with a device identifier must cover one unit';
  end if;
  if length(serial)>120 then raise exception 'Serial numbers can contain up to 120 characters'; end if;
  return p_snapshot || jsonb_strip_nulls(jsonb_build_object('imei1',imei_one,'imei2',imei_two,'serial',serial));
end;
$$;

revoke all on function private.warranty_item_details(jsonb,jsonb,boolean,integer) from public, anon, authenticated;

commit;
