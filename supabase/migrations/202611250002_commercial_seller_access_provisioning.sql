begin;

do $preflight$
begin
  if to_regclass('public.crm_company_members') is null
     or to_regclass('public.sellers') is null
     or to_regclass('public.crm_companies') is null
     or to_regprocedure('public.commercial_current_company_id()') is null
     or to_regprocedure('public.commercial_is_admin()') is null
     or to_regprocedure('public.commercial_seller_access_enabled()') is null then
    raise exception 'Commercial identity migrations 001/002 and required tables must be installed first.';
  end if;
  if public.commercial_seller_access_enabled() is distinct from false then
    raise exception 'Seller application gate must remain false while provisioning is prepared.';
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.crm_company_members'::regclass
    and conname='crm_company_members_role_check' and contype='c' and convalidated
    and pg_get_constraintdef(oid) ilike '%seller%') then
    raise exception 'crm_company_members role constraint must allow seller.';
  end if;
  if not exists (select 1 from pg_index where indexrelid='public.sellers_user_id_unique_idx'::regclass
    and indisunique and indisvalid and indisready) then
    raise exception 'The validated unique sellers.user_id index is required.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public'
    and table_name='sellers' and column_name in ('company_id','user_id','active','seller_type'))
    or (select count(*) from information_schema.columns where table_schema='public'
      and table_name='sellers' and column_name in ('company_id','user_id','active','seller_type'))<>4 then
    raise exception 'Seller identity columns do not match the expected schema.';
  end if;
end
$preflight$;

-- Atomically links one active internal seller and its one-company membership.
-- The authenticated caller must already be an owner/admin; no browser company ID is accepted.
create or replace function public.commercial_admin_provision_seller_access(
  p_seller_id uuid,
  p_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path=pg_catalog,public,auth
as $$
declare
  v_company_id uuid;
  v_seller_company_id uuid;
  v_seller_user_id uuid;
  v_seller_active boolean;
  v_seller_type text;
  v_member_company_id uuid;
  v_member_role text;
  v_member_active boolean;
  v_auth_admin boolean;
  v_other_seller_id uuid;
begin
  if auth.uid() is null or p_seller_id is null or p_user_id is null then
    raise exception 'Authenticated administrator, seller ID and user ID are required.' using errcode='42501';
  end if;
  if not coalesce(public.commercial_is_admin(),false) then
    raise exception 'Administrative access required.' using errcode='42501';
  end if;
  v_company_id := public.commercial_current_company_id();
  if v_company_id is null or not exists (select 1 from public.crm_companies c
    where c.id=v_company_id and c.active) then
    raise exception 'Active company context unavailable.' using errcode='42501';
  end if;

  select s.company_id,s.user_id,s.active,s.seller_type
    into v_seller_company_id,v_seller_user_id,v_seller_active,v_seller_type
    from public.sellers s where s.id=p_seller_id for update;
  if not found or v_seller_company_id is distinct from v_company_id
     or v_seller_active is distinct from true or v_seller_type is distinct from 'internal' then
    raise exception 'Seller must be active, internal and in the current company.' using errcode='42501';
  end if;
  if v_seller_user_id is not null and v_seller_user_id is distinct from p_user_id then
    raise exception 'Seller is already linked to another Auth user.' using errcode='23505';
  end if;

  select coalesce(u.raw_app_meta_data->>'crm_admin'='true',false)
    into v_auth_admin from auth.users u where u.id=p_user_id;
  if not found then raise exception 'Auth user was not found.' using errcode='22023'; end if;
  if v_auth_admin then raise exception 'An administrative Auth identity cannot be provisioned as a seller.' using errcode='42501'; end if;

  select s.id into v_other_seller_id from public.sellers s
   where s.user_id=p_user_id and s.id<>p_seller_id limit 1;
  if found then raise exception 'Auth user is already linked to another seller.' using errcode='23505'; end if;

  select m.company_id,m.role,m.active into v_member_company_id,v_member_role,v_member_active
    from public.crm_company_members m where m.user_id=p_user_id for update;
  if found then
    if v_member_company_id is distinct from v_company_id or v_member_role is distinct from 'seller' then
      raise exception 'Auth user already has an incompatible company membership or role.' using errcode='42501';
    end if;
  else
    insert into public.crm_company_members(user_id,company_id,role,active)
      values(p_user_id,v_company_id,'seller',true);
  end if;

  if v_seller_user_id is null then
    update public.sellers set user_id=p_user_id
     where id=p_seller_id and company_id=v_company_id and active and seller_type='internal'
       and user_id is null;
    if not found then raise exception 'Seller link changed during provisioning; retry after review.' using errcode='40001'; end if;
  end if;
  if v_member_role='seller' and v_member_active is distinct from true then
    update public.crm_company_members set active=true
     where user_id=p_user_id and company_id=v_company_id and role='seller' and active=false;
    if not found then raise exception 'Seller membership changed during provisioning; retry after review.' using errcode='40001'; end if;
  end if;
  return true;
end
$$;

-- Revocation disables the membership only; it preserves Auth identity, seller link and history.
create or replace function public.commercial_admin_revoke_seller_access(p_seller_id uuid)
returns boolean
language plpgsql
security definer
set search_path=pg_catalog,public,auth
as $$
declare
  v_company_id uuid;
  v_seller_company_id uuid;
  v_user_id uuid;
  v_member_company_id uuid;
  v_member_role text;
begin
  if auth.uid() is null or p_seller_id is null then
    raise exception 'Authenticated administrator and seller ID are required.' using errcode='42501';
  end if;
  if not coalesce(public.commercial_is_admin(),false) then
    raise exception 'Administrative access required.' using errcode='42501';
  end if;
  v_company_id := public.commercial_current_company_id();
  if v_company_id is null then raise exception 'Active company context unavailable.' using errcode='42501'; end if;
  select s.company_id,s.user_id into v_seller_company_id,v_user_id
    from public.sellers s where s.id=p_seller_id for update;
  if not found or v_seller_company_id is distinct from v_company_id then
    raise exception 'Seller does not belong to the current company.' using errcode='42501';
  end if;
  if v_user_id is null then return true; end if;
  select m.company_id,m.role into v_member_company_id,v_member_role
    from public.crm_company_members m where m.user_id=v_user_id for update;
  if not found then return true; end if;
  if v_member_company_id is distinct from v_company_id or v_member_role is distinct from 'seller' then
    raise exception 'Refusing to revoke an incompatible membership.' using errcode='42501';
  end if;
  update public.crm_company_members set active=false
   where user_id=v_user_id and company_id=v_company_id and role='seller' and active=true;
  return true;
end
$$;

revoke all on function public.commercial_admin_provision_seller_access(uuid,uuid) from public,anon;
revoke all on function public.commercial_admin_revoke_seller_access(uuid) from public,anon;
grant execute on function public.commercial_admin_provision_seller_access(uuid,uuid) to authenticated;
grant execute on function public.commercial_admin_revoke_seller_access(uuid) to authenticated;

commit;
