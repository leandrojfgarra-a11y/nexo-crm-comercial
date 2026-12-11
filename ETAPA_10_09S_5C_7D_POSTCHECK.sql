-- Google Contacts import migration postcheck. Read-only; no contact/account rows are returned.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '20s';

DO $$
DECLARE
  v_name text;
  v_tables text[] := ARRAY['google_contact_import_sessions','google_contact_import_items'];
  v_indexes text[] := ARRAY[
    'google_contact_import_sessions_owner_idx','google_contact_import_one_active_account_uq',
    'google_contact_import_items_ready_idx'
  ];
  v_functions text[] := ARRAY[
    'claim_google_contacts_import_session','checkpoint_google_contacts_import_page',
    'set_google_contacts_import_selection','confirm_google_contacts_import_session',
    'list_google_contacts_import_preview','process_google_contacts_import_batch',
    'record_google_contacts_import_failure','control_google_contacts_import_session',
    'reset_google_contacts_import_snapshot'
  ];
  v_oids oid[] := ARRAY[
    to_regprocedure('public.claim_google_contacts_import_session(uuid,uuid,uuid,uuid,integer)'),
    to_regprocedure('public.checkpoint_google_contacts_import_page(uuid,uuid,uuid,uuid,jsonb,text,text,boolean,integer,integer,integer,integer)'),
    to_regprocedure('public.set_google_contacts_import_selection(uuid,uuid,uuid,text,text[],jsonb)'),
    to_regprocedure('public.confirm_google_contacts_import_session(uuid,uuid,uuid)'),
    to_regprocedure('public.list_google_contacts_import_preview(uuid,uuid,uuid,jsonb,integer,integer)'),
    to_regprocedure('public.process_google_contacts_import_batch(uuid,uuid,uuid,uuid,uuid,integer)'),
    to_regprocedure('public.record_google_contacts_import_failure(uuid,uuid,uuid,uuid,text,integer,boolean)'),
    to_regprocedure('public.control_google_contacts_import_session(uuid,uuid,uuid,text)'),
    to_regprocedure('public.reset_google_contacts_import_snapshot(uuid,uuid,uuid,uuid)')
  ];
  v_oid oid;
BEGIN
  FOREACH v_name IN ARRAY v_tables LOOP
    IF to_regclass('public.'||v_name) IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('public.'||v_name) AND c.relrowsecurity) THEN
      RAISE EXCEPTION 'import table missing or RLS disabled: %',v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY v_indexes LOOP
    IF to_regclass('public.'||v_name) IS NULL THEN RAISE EXCEPTION 'import index missing: %',v_name; END IF;
  END LOOP;
  IF has_table_privilege('anon','public.google_contact_import_sessions','SELECT')
     OR has_table_privilege('authenticated','public.google_contact_import_sessions','SELECT')
     OR has_table_privilege('anon','public.google_contact_import_items','SELECT')
     OR has_table_privilege('authenticated','public.google_contact_import_items','SELECT')
     OR has_table_privilege('service_role','public.google_contact_import_sessions','SELECT') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contact_import_items','SELECT') IS DISTINCT FROM true
     OR has_table_privilege('anon','public.google_contact_import_sessions','INSERT') OR has_table_privilege('anon','public.google_contact_import_sessions','UPDATE') OR has_table_privilege('anon','public.google_contact_import_sessions','DELETE')
     OR has_table_privilege('authenticated','public.google_contact_import_sessions','INSERT') OR has_table_privilege('authenticated','public.google_contact_import_sessions','UPDATE') OR has_table_privilege('authenticated','public.google_contact_import_sessions','DELETE')
     OR has_table_privilege('anon','public.google_contact_import_items','INSERT') OR has_table_privilege('anon','public.google_contact_import_items','UPDATE') OR has_table_privilege('anon','public.google_contact_import_items','DELETE')
     OR has_table_privilege('authenticated','public.google_contact_import_items','INSERT') OR has_table_privilege('authenticated','public.google_contact_import_items','UPDATE') OR has_table_privilege('authenticated','public.google_contact_import_items','DELETE')
     OR has_table_privilege('service_role','public.google_contact_import_sessions','INSERT') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contact_import_sessions','UPDATE') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contact_import_sessions','DELETE') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contact_import_items','INSERT') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contact_import_items','UPDATE') IS DISTINCT FROM true
     OR has_table_privilege('service_role','public.google_contact_import_items','DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'import table privileges differ from service-only contract';
  END IF;
  FOREACH v_oid IN ARRAY v_oids LOOP
    IF v_oid IS NULL THEN RAISE EXCEPTION 'required import RPC is missing'; END IF;
    IF has_function_privilege('anon',v_oid,'EXECUTE')
       OR has_function_privilege('authenticated',v_oid,'EXECUTE')
       OR has_function_privilege('service_role',v_oid,'EXECUTE') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'import RPC privileges differ from service-only contract';
    END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_oid) THEN
      RAISE EXCEPTION 'import RPC is not SECURITY DEFINER';
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.google_contact_import_sessions'::regclass AND conname='google_contact_import_session_account_fk')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.google_contact_import_items'::regclass AND conname='google_contact_import_item_session_fk')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.google_contact_import_items'::regclass AND conname='google_contact_import_item_resource_uq') THEN
    RAISE EXCEPTION 'tenant/account/session or idempotency constraints are missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.google_contact_import_sessions'::regclass AND conname='google_contact_import_sessions_source_check')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.google_contact_import_items'::regclass AND conname='google_contact_import_items_source_check') THEN
    RAISE EXCEPTION 'main-agenda-only source constraints are missing';
  END IF;
  IF to_regclass('public.google_contacts_accounts') IS NULL
     OR to_regclass('public.google_contact_mappings') IS NULL
     OR to_regclass('public.google_contact_sync_states') IS NULL
     OR to_regclass('public.gmail_connections') IS NULL THEN
    RAISE EXCEPTION 'preexisting Google Contacts or Gmail relation is missing';
  END IF;
END $$;

SELECT 'google_contact_import_sessions' AS object_name,
       (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_import_sessions'::regclass) AS rls_enabled,
       has_table_privilege('service_role','public.google_contact_import_sessions','SELECT') AS service_role_select,
       has_table_privilege('authenticated','public.google_contact_import_sessions','SELECT') AS authenticated_select,
       has_table_privilege('authenticated','public.google_contact_import_sessions','INSERT') OR has_table_privilege('authenticated','public.google_contact_import_sessions','UPDATE') OR has_table_privilege('authenticated','public.google_contact_import_sessions','DELETE') AS authenticated_write
UNION ALL
SELECT 'google_contact_import_items',
       (SELECT relrowsecurity FROM pg_class WHERE oid='public.google_contact_import_items'::regclass),
       has_table_privilege('service_role','public.google_contact_import_items','SELECT'),
       has_table_privilege('authenticated','public.google_contact_import_items','SELECT'),
       has_table_privilege('authenticated','public.google_contact_import_items','INSERT') OR has_table_privilege('authenticated','public.google_contact_import_items','UPDATE') OR has_table_privilege('authenticated','public.google_contact_import_items','DELETE');
SELECT 'PASS: Google Contacts import migration read-only postcheck' AS result;
ROLLBACK;
