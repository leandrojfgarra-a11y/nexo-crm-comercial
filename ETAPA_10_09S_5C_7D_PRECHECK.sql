-- Google Contacts import migration precheck. Read-only; safe to run before the authorized application.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '20s';

DO $$
DECLARE
  v_name text;
  v_required text[] := ARRAY[
    'crm_companies','crm_company_members','crm_contacts','crm_contact_methods',
    'google_contacts_accounts','google_contact_mappings','google_contact_sync_states'
  ];
  v_indexes text[] := ARRAY[
    'google_contact_import_sessions_owner_idx','google_contact_import_one_active_account_uq',
    'google_contact_import_items_ready_idx'
  ];
  v_new text[] := ARRAY['google_contact_import_sessions','google_contact_import_items'];
  v_functions text[] := ARRAY[
    'claim_google_contacts_import_session','checkpoint_google_contacts_import_page',
    'set_google_contacts_import_selection','confirm_google_contacts_import_session',
    'list_google_contacts_import_preview','process_google_contacts_import_batch',
    'record_google_contacts_import_failure','control_google_contacts_import_session',
    'reset_google_contacts_import_snapshot'
  ];
BEGIN
  IF current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'unexpected database name';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    RAISE EXCEPTION 'required Supabase roles are missing';
  END IF;
  FOREACH v_name IN ARRAY v_required LOOP
    IF to_regclass('public.'||v_name) IS NULL THEN
      RAISE EXCEPTION 'required dependency is missing: %',v_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='google_contacts_accounts' AND column_name='connected_by')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='google_contacts_accounts' AND column_name='company_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='google_contact_sync_states' AND column_name='source')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='crm_contact_methods' AND column_name='normalized_value') THEN
    RAISE EXCEPTION 'required tenant, ownership, sync-source, or phone-index columns are missing';
  END IF;
  FOREACH v_name IN ARRAY v_new LOOP
    IF to_regclass('public.'||v_name) IS NOT NULL THEN
      RAISE EXCEPTION 'target object already exists; migration absence not confirmed: %',v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY v_functions LOOP
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=v_name) THEN
      RAISE EXCEPTION 'target routine already exists; migration absence not confirmed: %',v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY v_indexes LOOP
    IF to_regclass('public.'||v_name) IS NOT NULL THEN
      RAISE EXCEPTION 'target import index already exists; inspect before proceeding: %',v_name;
    END IF;
  END LOOP;
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM supabase_migrations.schema_migrations
      WHERE version='20261211015259'
    ) THEN
      RAISE EXCEPTION 'Migration already registered';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.google_contacts_accounts'::regclass AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.google_contact_sync_states'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'existing Google Contacts RLS baseline is not enabled';
  END IF;
  IF has_column_privilege('authenticated','public.google_contacts_accounts','id','SELECT') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contacts_accounts','SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'existing Google Contacts access baseline differs from the approved setup';
  END IF;
END $$;

-- Sanitized environment identity and dependency status; no row data or personal data.
SELECT current_database() AS database_name,
       current_setting('server_version_num') AS server_version_num,
       current_user AS connected_role,
       inet_server_addr() IS NOT NULL AS remote_server;
SELECT 'PASS: Google Contacts import migration read-only precheck' AS result;
ROLLBACK;
