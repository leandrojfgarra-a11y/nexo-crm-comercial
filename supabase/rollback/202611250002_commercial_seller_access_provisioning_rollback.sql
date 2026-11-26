begin;

do $preflight$
begin
  if to_regprocedure('public.commercial_admin_provision_seller_access(uuid,uuid)') is null
     or to_regprocedure('public.commercial_admin_revoke_seller_access(uuid)') is null then
    raise exception 'Commercial seller access provisioning functions are not installed.';
  end if;
end
$preflight$;

revoke all on function public.commercial_admin_provision_seller_access(uuid,uuid) from public,anon,authenticated;
revoke all on function public.commercial_admin_revoke_seller_access(uuid) from public,anon,authenticated;
drop function public.commercial_admin_provision_seller_access(uuid,uuid);
drop function public.commercial_admin_revoke_seller_access(uuid);

commit;
