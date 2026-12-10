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
  ) AS grants_to_check(table_name, privilege)
  LOOP
    IF has_table_privilege('service_role','public.'||t.table_name,t.privilege) THEN
      RAISE EXCEPTION 'grant remains (or inherited grant exists): %.%', t.table_name,t.privilege;
    END IF;
  END LOOP;
  IF has_function_privilege('service_role','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR has_function_privilege('service_role','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'RPC grant state changed';
  END IF;
END $$;
SELECT 'ROLLBACK POSTCHECK PASS' AS result;
ROLLBACK;
