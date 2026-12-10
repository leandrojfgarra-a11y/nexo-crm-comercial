\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('google_contacts_accounts','SELECT'),('google_contacts_accounts','INSERT'),('google_contacts_accounts','UPDATE'),('google_contacts_accounts','DELETE'),
    ('google_contact_mappings','SELECT'),('google_contact_mappings','INSERT'),('google_contact_mappings','UPDATE'),
    ('google_contact_sync_queue','SELECT'),('google_contact_sync_queue','INSERT'),('google_contact_sync_queue','UPDATE'),
    ('google_contact_sync_states','SELECT'),('google_contact_sync_states','INSERT'),('google_contact_sync_states','UPDATE'),
    ('google_contact_sync_runs','SELECT'),('google_contact_sync_runs','INSERT'),('google_contact_sync_runs','UPDATE'),
    ('google_contact_conflicts','SELECT'),('google_contact_conflicts','INSERT'),('google_contact_conflicts','UPDATE'),
    ('crm_contact_categories','SELECT'),('crm_contacts','SELECT'),('crm_contacts','INSERT'),('crm_contacts','UPDATE'),('crm_contacts','DELETE'),
    ('crm_contact_methods','SELECT'),('crm_contact_methods','INSERT'),('crm_contact_methods','UPDATE'),('crm_contact_methods','DELETE')
  ) AS required(table_name, privilege)
  LOOP
    IF NOT has_table_privilege('service_role','public.'||t.table_name,t.privilege) THEN
      RAISE EXCEPTION 'required service_role privilege missing: %.%', t.table_name,t.privilege;
    END IF;
  END LOOP;
  IF has_table_privilege('service_role','public.google_contacts_rate_limits','SELECT')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','INSERT')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','UPDATE')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','DELETE') THEN
    RAISE EXCEPTION 'unexpected direct rate-limit access';
  END IF;
  IF has_function_privilege('service_role','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR has_function_privilege('service_role','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'unexpected service_role RPC EXECUTE';
  END IF;
  IF NOT has_function_privilege('authenticated','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'authenticated RPC EXECUTE changed';
  END IF;
  IF has_column_privilege('anon','public.google_contacts_accounts','access_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','access_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contacts_accounts','refresh_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','refresh_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contact_sync_states','sync_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contact_sync_states','sync_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contacts_accounts','access_token_encrypted','INSERT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','access_token_encrypted','INSERT')
     OR has_column_privilege('anon','public.google_contacts_accounts','refresh_token_encrypted','UPDATE')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','refresh_token_encrypted','UPDATE')
     OR has_column_privilege('anon','public.google_contact_sync_states','sync_token_encrypted','UPDATE')
     OR has_column_privilege('authenticated','public.google_contact_sync_states','sync_token_encrypted','UPDATE') THEN
    RAISE EXCEPTION 'token column exposed to anon/authenticated';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contacts_accounts'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_mappings'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_sync_queue'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_sync_states'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_sync_runs'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_conflicts'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contacts_rate_limits'::regclass) THEN
    RAISE EXCEPTION 'Google RLS state changed';
  END IF;
  IF (SELECT array_agg(policyname::text ORDER BY policyname) FROM pg_policies WHERE schemaname='public' AND tablename IN
      ('google_contacts_accounts','google_contact_mappings','google_contact_sync_queue','google_contact_sync_states','google_contact_sync_runs','google_contact_conflicts','google_contacts_rate_limits','crm_contact_categories','crm_contacts','crm_contact_methods'))
     IS DISTINCT FROM ARRAY['crm_contact_categories_company_admin','crm_contact_methods_visible','crm_contacts_insert_owner','crm_contacts_private_or_shared','crm_contacts_update_owner_or_shared','google_contact_accounts_owner','google_contact_conflicts_owner','google_contact_mappings_owner','google_contact_queue_owner','google_contact_sync_runs_owner','google_contact_sync_states_owner','google_contacts_rate_owner']::text[] THEN
    RAISE EXCEPTION 'policy inventory changed';
  END IF;
END $$;
SELECT 'POSTCHECK PASS' AS result;
SELECT c.relname AS table_name, pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       has_table_privilege('service_role',c.oid,'SELECT') AS service_select,
       has_table_privilege('service_role',c.oid,'INSERT') AS service_insert,
       has_table_privilege('service_role',c.oid,'UPDATE') AS service_update,
       has_table_privilege('service_role',c.oid,'DELETE') AS service_delete
FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
 ('google_contacts_accounts','google_contact_mappings','google_contact_sync_queue','google_contact_sync_states','google_contact_sync_runs','google_contact_conflicts','google_contacts_rate_limits','crm_contact_categories','crm_contacts','crm_contact_methods')
ORDER BY c.relname;
ROLLBACK;
