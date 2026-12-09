-- Leitura somente: executar antes da migration no projeto-alvo.
select current_setting('server_version') as postgres_version,
       current_setting('server_version_num') as postgres_version_num,
       current_database() as database_name,
       current_user as connected_role,
       p.oid::regprocedure as rpc_signature,
       pg_get_userbyid(p.proowner) as rpc_owner,
       p.prosecdef as rpc_security_definer,
       p.proconfig as rpc_settings,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute,
       (p.proacl is not null and not exists(select 1 from aclexplode(p.proacl) a where a.grantee=0 and a.privilege_type='EXECUTE')) as public_execute_revoked,
       (select r.rolsuper from pg_roles r where r.rolname=current_user) as connected_role_superuser,
       (select r.rolsuper or r.rolbypassrls from pg_roles r where r.oid=p.proowner) as rpc_owner_bypasses_rls,
       has_table_privilege(p.proowner,'public.google_contact_mappings','SELECT') as rpc_owner_mapping_select,
       has_table_privilege(p.proowner,'public.google_contact_sync_queue','SELECT') as rpc_owner_queue_select,
       has_table_privilege(p.proowner,'public.crm_contact_methods','SELECT') as rpc_owner_methods_select,
       has_column_privilege('authenticated','public.crm_contacts','is_favorite','UPDATE') as favorite_update_column_grant,
       (select count(*) from pg_policies where schemaname='public' and tablename='crm_contacts'
         and policyname in ('crm_contacts_private_or_shared','crm_contacts_update_owner_or_shared')) as contact_policy_count,
       (select count(*) from pg_policies where schemaname='public' and tablename='google_contact_mappings'
         and policyname='google_contact_mappings_owner') as mapping_policy_count,
       (select count(*) from pg_policies where schemaname='public' and tablename='google_contact_sync_queue'
         and policyname='google_contact_queue_owner') as queue_policy_count
  from pg_proc p
 where p.oid=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)');

do $precheck$
begin
  if current_setting('server_version_num')::integer < 170000 or current_setting('server_version_num')::integer >= 180000 then
    raise exception 'Esta migration foi validada para PostgreSQL 17; versão incompatível.';
  end if;
  if to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)') is null then
    raise exception 'RPC base ausente; não aplique a migration incremental.';
  end if;
  if not exists(select 1 from pg_proc p where p.oid=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)')
       and p.prosecdef and 'search_path=pg_catalog, public, auth'=any(p.proconfig)
       and has_function_privilege('authenticated',p.oid,'EXECUTE')
       and not has_function_privilege('anon',p.oid,'EXECUTE')
       and not has_function_privilege('service_role',p.oid,'EXECUTE')
       and p.proacl is not null and not exists(select 1 from aclexplode(p.proacl) a where a.grantee=0 and a.privilege_type='EXECUTE')) then
    raise exception 'Assinatura, SECURITY DEFINER, search_path ou grants atuais divergem do contrato publicado.';
  end if;
  if not exists(select 1 from pg_proc p where p.oid=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)')
       and (pg_get_userbyid(p.proowner)=current_user or coalesce((select r.rolsuper from pg_roles r where r.rolname=current_user),false))) then
    raise exception 'O papel de conexão não é proprietário nem superuser; CREATE OR REPLACE não é permitido sem mudar grants/proprietário.';
  end if;
  if to_regprocedure('public.current_crm_company_id()') is null or to_regprocedure('public.is_crm_admin()') is null then
    raise exception 'Funções existentes de contexto/administrador estão ausentes.';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.crm_contacts'::regclass)
     or not has_column_privilege('authenticated','public.crm_contacts','is_favorite','UPDATE') then
    raise exception 'RLS ou grant de favorito diverge do esperado.';
  end if;
  if exists(select 1 from unnest(array['google_contacts_accounts','google_contact_mappings','google_contact_sync_states','google_contact_sync_queue','google_contact_conflicts','google_contact_sync_runs','google_contacts_rate_limits']) t(name)
       where to_regclass('public.'||t.name) is null) then
    raise exception 'Tabelas protegidas de histórico Google estão incompletas.';
  end if;
  if exists(select 1 from unnest(array['google_contacts_accounts','google_contact_mappings','google_contact_sync_states','google_contact_sync_queue','google_contact_conflicts','google_contact_sync_runs','google_contacts_rate_limits']) t(name)
       where not (select c.relrowsecurity from pg_class c where c.oid=to_regclass('public.'||t.name))) then
    raise exception 'RLS não está ativa em todas as tabelas privadas Google.';
  end if;
  if exists(select 1 from unnest(array['google_contacts_accounts','google_contact_mappings','google_contact_sync_states','google_contact_sync_queue','google_contact_conflicts','google_contact_sync_runs','google_contacts_rate_limits']) t(name)
       where has_table_privilege('authenticated','public.'||t.name,'SELECT')
          or has_table_privilege('authenticated','public.'||t.name,'INSERT,UPDATE,DELETE')) then
    raise exception 'Há grants diretos Google mais amplos que o contrato esperado.';
  end if;
  if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner
       where p.oid=to_regprocedure('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)')
         and has_table_privilege(p.proowner,'public.google_contact_mappings','SELECT')
         and has_table_privilege(p.proowner,'public.google_contact_sync_queue','SELECT')
         and has_table_privilege(p.proowner,'public.crm_contact_methods','SELECT')
         and (r.rolsuper or r.rolbypassrls or not exists(
           select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relname=any(array['google_contact_mappings','google_contact_sync_queue','crm_contact_methods'])
              and (c.relowner<>r.oid or c.relforcerowsecurity)
         ))) then
    raise exception 'Proprietário da RPC não consegue verificar o histórico integral sem ocultação por RLS.';
  end if;
  if (select count(*) from pg_policies where schemaname='public' and tablename='crm_contacts'
       and policyname in ('crm_contacts_private_or_shared','crm_contacts_update_owner_or_shared'))<>2
     or not exists(select 1 from pg_policies where schemaname='public' and tablename='google_contact_mappings' and policyname='google_contact_mappings_owner')
     or not exists(select 1 from pg_policies where schemaname='public' and tablename='google_contact_sync_queue' and policyname='google_contact_queue_owner') then
    raise exception 'Policies base de privacidade/Google divergem do esperado.';
  end if;
end
$precheck$;
