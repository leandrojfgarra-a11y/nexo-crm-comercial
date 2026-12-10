\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
DO $$
DECLARE v_rel text; v_oid oid; v_priv text; v_expected text[] := ARRAY[
 'google_contacts_accounts','google_contact_mappings','google_contact_sync_queue','google_contact_sync_states',
 'google_contact_sync_runs','google_contact_conflicts','google_contacts_rate_limits',
 'crm_contact_categories','crm_contacts','crm_contact_methods'];
BEGIN
  IF current_database() <> 'postgres' OR current_setting('server_version_num')::int / 10000 <> 17 THEN
    RAISE EXCEPTION 'unexpected database or PostgreSQL major';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls) THEN
    RAISE EXCEPTION 'service_role missing or BYPASSRLS differs from approved baseline';
  END IF;
  IF NOT has_schema_privilege('service_role','public','USAGE') OR has_schema_privilege('service_role','public','CREATE') THEN
    RAISE EXCEPTION 'service_role public schema privileges differ from approved baseline';
  END IF;
  FOREACH v_rel IN ARRAY v_expected LOOP
    v_oid := to_regclass('public.' || quote_ident(v_rel));
    IF v_oid IS NULL THEN RAISE EXCEPTION 'required relation missing: %', v_rel; END IF;
    IF (SELECT relowner = (SELECT oid FROM pg_roles WHERE rolname='service_role') FROM pg_class WHERE oid=v_oid) THEN
      RAISE EXCEPTION 'service_role unexpectedly owns relation: %', v_rel;
    END IF;
    IF v_rel LIKE 'google_%' AND NOT (SELECT relrowsecurity FROM pg_class WHERE oid=v_oid) THEN
      RAISE EXCEPTION 'Google relation RLS is not enabled: %', v_rel;
    END IF;
  END LOOP;
  -- Reversao exata e segura: nenhum dos grants diretos que esta migration
  -- adicionara pode existir previamente. Heranca de outros papeis e preservada.
  FOR v_rel, v_priv IN SELECT * FROM (VALUES
    ('google_contacts_accounts','SELECT'),('google_contacts_accounts','INSERT'),('google_contacts_accounts','UPDATE'),('google_contacts_accounts','DELETE'),
    ('google_contact_mappings','SELECT'),('google_contact_mappings','INSERT'),('google_contact_mappings','UPDATE'),
    ('google_contact_sync_queue','SELECT'),('google_contact_sync_queue','INSERT'),('google_contact_sync_queue','UPDATE'),
    ('google_contact_sync_states','SELECT'),('google_contact_sync_states','INSERT'),('google_contact_sync_states','UPDATE'),
    ('google_contact_sync_runs','SELECT'),('google_contact_sync_runs','INSERT'),('google_contact_sync_runs','UPDATE'),
    ('google_contact_conflicts','SELECT'),('google_contact_conflicts','INSERT'),('google_contact_conflicts','UPDATE'),
    ('crm_contact_categories','SELECT'),('crm_contacts','SELECT'),('crm_contacts','INSERT'),('crm_contacts','UPDATE'),('crm_contacts','DELETE'),
    ('crm_contact_methods','SELECT'),('crm_contact_methods','INSERT'),('crm_contact_methods','UPDATE'),('crm_contact_methods','DELETE')
  ) AS grants_to_add(table_name, privilege) LOOP
    v_oid := to_regclass('public.' || quote_ident(v_rel));
    IF has_table_privilege('service_role', v_oid, v_priv) THEN
      RAISE EXCEPTION 'pre-existing effective service_role privilege: %.%', v_rel, v_priv;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_class c,
           LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
      WHERE c.oid=v_oid AND acl.grantee=(SELECT oid FROM pg_roles WHERE rolname='service_role')
        AND acl.privilege_type=v_priv
    ) THEN RAISE EXCEPTION 'pre-existing direct service_role grant on %.%', v_rel, v_priv; END IF;
  END LOOP;
  IF has_function_privilege('service_role','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR has_function_privilege('service_role','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role RPC EXECUTE baseline differs; migration must not alter RPC grants';
  END IF;
  IF has_table_privilege('service_role','public.google_contacts_rate_limits','SELECT')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','INSERT')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','UPDATE')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','DELETE') THEN
    RAISE EXCEPTION 'direct service_role rate-limit access exists; migration intentionally does not grant it';
  END IF;
  IF NOT has_function_privilege('authenticated','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'authenticated RPC grants differ from migration baseline';
  END IF;
  IF has_column_privilege('anon','public.google_contacts_accounts','access_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','access_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contacts_accounts','refresh_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','refresh_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contact_sync_states','sync_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contact_sync_states','sync_token_encrypted','SELECT') THEN
    RAISE EXCEPTION 'token column privilege already present for anon/authenticated';
  END IF;
END $$;
SELECT 'PRECHECK PASS' AS result, current_setting('server_version') AS postgres_version,
       has_table_privilege('service_role','public.google_contacts_accounts','SELECT') AS accounts_select_before,
       has_table_privilege('service_role','public.crm_contacts','SELECT') AS contacts_select_before;
ROLLBACK;
