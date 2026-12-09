-- Leitura e assertions somente; não altera dados.
select p.oid::regprocedure as rpc,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       pg_get_userbyid(p.proowner) as function_owner,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute,
       has_column_privilege('authenticated','public.crm_contacts','is_favorite','UPDATE') as favorite_update_column_grant,
       has_table_privilege('authenticated','public.google_contact_mappings','UPDATE') as mappings_table_update_grant,
       has_table_privilege('authenticated','public.google_contact_mappings','SELECT') as mappings_table_select_grant,
       has_table_privilege('authenticated','public.google_contact_sync_queue','UPDATE') as queue_table_update_grant,
       has_table_privilege('authenticated','public.google_contact_sync_queue','SELECT') as queue_table_select_grant
  from pg_proc p
 where p.oid=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)');

do $postcheck$
declare v_proc oid:=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)'); v_source text;
begin
  if v_proc is null then raise exception 'Transactional contacts RPC missing.'; end if;
  select p.prosrc into v_source from pg_proc p where p.oid=v_proc;
  if not (select prosecdef from pg_proc where oid=v_proc) then raise exception 'RPC must remain SECURITY DEFINER.'; end if;
  if not exists(select 1 from pg_proc p where p.oid=v_proc and 'search_path=pg_catalog, public, auth'=any(p.proconfig)) then
    raise exception 'RPC search_path is not pinned to pg_catalog,public,auth.';
  end if;
  if not exists (
    select 1 from pg_roles r where r.oid=(select proowner from pg_proc where oid=v_proc)
      and (r.rolsuper or r.rolbypassrls or not exists(
        select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relname=any(array['google_contact_mappings','google_contact_sync_queue','crm_contact_methods'])
           and (c.relowner<>r.oid or c.relforcerowsecurity or not has_table_privilege(r.oid,c.oid,'SELECT'))
      ))
  ) then raise exception 'SECURITY DEFINER owner cannot confirm company-wide Google history.'; end if;
  if not has_function_privilege('authenticated',v_proc,'EXECUTE')
     or has_function_privilege('anon',v_proc,'EXECUTE')
     or has_function_privilege('service_role',v_proc,'EXECUTE') then
    raise exception 'RPC execute grants diverge from authenticated-only.';
  end if;
  if has_column_privilege('authenticated','public.crm_contacts','is_favorite','UPDATE') is not true
     or has_table_privilege('authenticated','public.google_contact_mappings','UPDATE')
     or has_table_privilege('authenticated','public.google_contact_mappings','SELECT')
     or has_table_privilege('authenticated','public.google_contact_sync_queue','UPDATE')
     or has_table_privilege('authenticated','public.google_contact_sync_queue','SELECT')
     or has_table_privilege('authenticated','public.google_contacts_accounts','SELECT') then
    raise exception 'A direct table grant changed unexpectedly.';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.crm_contacts'::regclass)
     or not exists(select 1 from pg_policies where schemaname='public' and tablename='crm_contacts' and policyname='crm_contacts_private_or_shared')
     or not exists(select 1 from pg_policies where schemaname='public' and tablename='crm_contacts' and policyname='crm_contacts_update_owner_or_shared') then
    raise exception 'Contact RLS/policies missing.';
  end if;
  if position('for update' in lower(v_source))=0
     or position('google_contact_mappings' in lower(v_source))=0
     or position('google_contact_sync_queue' in lower(v_source))=0
     or position('contact_google_history_conflict' in lower(v_source))=0
     or position('set status=''cancelled''' in lower(v_source))>0
     or position('set contact_id=null' in lower(v_source))>0 then
    raise exception 'RPC transactional history guard is absent or retains implicit unlink behavior.';
  end if;
end
$postcheck$;
