\set ON_ERROR_STOP on
BEGIN;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SET LOCAL test.auth_uid = '10000000-0000-0000-0000-000000000001';
SET LOCAL test.company_id = '20000000-0000-0000-0000-000000000001';
INSERT INTO public.crm_contact_categories(company_id,name,normalized_name) VALUES
 ('20000000-0000-0000-0000-000000000001','Fixture','fixture');
SET LOCAL ROLE service_role;

DO $$
DECLARE v_id uuid; v_wait integer; v_count integer;
BEGIN
  IF NOT has_table_privilege('service_role','public.google_contacts_accounts','SELECT')
     OR NOT has_table_privilege('service_role','public.google_contacts_accounts','INSERT')
     OR NOT has_table_privilege('service_role','public.google_contacts_accounts','UPDATE')
     OR NOT has_table_privilege('service_role','public.google_contacts_accounts','DELETE') THEN
    RAISE EXCEPTION 'account CRUD grant incomplete';
  END IF;
  IF has_table_privilege('service_role','public.google_contacts_rate_limits','SELECT')
     OR has_table_privilege('service_role','public.google_contacts_rate_limits','INSERT') THEN
    RAISE EXCEPTION 'rate limit direct grant is excessive';
  END IF;
  IF has_function_privilege('service_role','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR has_function_privilege('service_role','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.reserve_google_contacts_request(uuid,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.claim_google_contacts_sync_queue(uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'RPC role grants changed';
  END IF;
  IF has_column_privilege('anon','public.google_contacts_accounts','access_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','access_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contacts_accounts','refresh_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contacts_accounts','refresh_token_encrypted','SELECT')
     OR has_column_privilege('anon','public.google_contact_sync_states','sync_token_encrypted','SELECT')
     OR has_column_privilege('authenticated','public.google_contact_sync_states','sync_token_encrypted','SELECT') THEN
    RAISE EXCEPTION 'token column visible to anon/authenticated';
  END IF;
  INSERT INTO public.google_contacts_accounts(company_id,connected_by,google_subject,google_email,status,granted_scopes,access_token_encrypted,refresh_token_encrypted)
  VALUES ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','fake-subject','fixture@example.invalid','connected',ARRAY['contacts'],'fake-access-encrypted','fake-refresh-encrypted') RETURNING id INTO v_id;
  UPDATE public.google_contacts_accounts SET access_token_encrypted='fake-access-renewed',access_token_expires_at=now()+interval '1 hour' WHERE id=v_id;
  IF NOT EXISTS(SELECT 1 FROM public.google_contacts_accounts WHERE id=v_id AND access_token_encrypted='fake-access-renewed') THEN RAISE EXCEPTION 'token update failed'; END IF;
  INSERT INTO public.crm_contacts(company_id,created_by,display_name) VALUES ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Fixture Person') RETURNING id INTO v_id;
  INSERT INTO public.crm_contact_methods(company_id,contact_id,kind,value,normalized_value) VALUES ('20000000-0000-0000-0000-000000000001',v_id,'email','fixture@example.invalid','fixture@example.invalid');
  IF NOT EXISTS(SELECT 1 FROM public.crm_contact_methods WHERE contact_id=v_id) THEN RAISE EXCEPTION 'contact methods read failed'; END IF;
  INSERT INTO public.google_contact_mappings(company_id,google_account_id,contact_id,source,resource_name,base_snapshot)
  SELECT '20000000-0000-0000-0000-000000000001',id,v_id,'contacts','people/fake1','{"display_name":"Fixture Person"}' FROM public.google_contacts_accounts WHERE google_subject='fake-subject'
  ON CONFLICT(google_account_id,source,resource_name) DO UPDATE SET base_snapshot=excluded.base_snapshot;
  INSERT INTO public.google_contact_sync_queue(company_id,google_account_id,contact_id,operation,created_by)
  SELECT '20000000-0000-0000-0000-000000000001',id,v_id,'update','10000000-0000-0000-0000-000000000001' FROM public.google_contacts_accounts WHERE google_subject='fake-subject';
  UPDATE public.google_contact_sync_queue SET status='processing' WHERE contact_id=v_id;
  INSERT INTO public.google_contact_sync_states(company_id,google_account_id,source,sync_token_encrypted)
  SELECT '20000000-0000-0000-0000-000000000001',id,'contacts','fake-sync-token-encrypted' FROM public.google_contacts_accounts WHERE google_subject='fake-subject';
  UPDATE public.google_contact_sync_states SET sync_token_encrypted='fake-sync-token-renewed' WHERE source='contacts';
  INSERT INTO public.google_contact_sync_runs(company_id,google_account_id,actor_id,operation,status)
  SELECT '20000000-0000-0000-0000-000000000001',id,'10000000-0000-0000-0000-000000000001','full','running' FROM public.google_contacts_accounts WHERE google_subject='fake-subject' RETURNING id INTO v_id;
  UPDATE public.google_contact_sync_runs SET status='ready',finished_at=now() WHERE id=v_id;
  INSERT INTO public.google_contact_conflicts(company_id,google_account_id,contact_id,changed_fields,local_version)
  SELECT '20000000-0000-0000-0000-000000000001',a.id,c.id,ARRAY['display_name'],1 FROM public.google_contacts_accounts a CROSS JOIN public.crm_contacts c WHERE a.google_subject='fake-subject' AND c.display_name='Fixture Person';
  UPDATE public.google_contact_conflicts SET status='resolved_local' WHERE changed_fields=ARRAY['display_name'];
  IF (SELECT count(*) FROM public.google_contact_mappings)<>1 OR (SELECT count(*) FROM public.google_contact_sync_queue)<>1 OR (SELECT count(*) FROM public.google_contact_sync_states)<>1 OR (SELECT count(*) FROM public.google_contact_sync_runs)<>1 OR (SELECT count(*) FROM public.google_contact_conflicts)<>1 THEN RAISE EXCEPTION 'Google storage CRUD incomplete'; END IF;
  INSERT INTO public.google_contact_sync_queue(company_id,google_account_id,operation,created_by)
  SELECT '20000000-0000-0000-0000-000000000001',id,'create','10000000-0000-0000-0000-000000000001' FROM public.google_contacts_accounts WHERE google_subject='fake-subject';
  DELETE FROM public.crm_contact_methods WHERE contact_id=(SELECT id FROM public.crm_contacts WHERE display_name='Fixture Person');
  DELETE FROM public.crm_contacts WHERE display_name='Fixture Person';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$ DECLARE v_wait integer; v_count integer; BEGIN
 SELECT public.reserve_google_contacts_request((SELECT id FROM public.google_contacts_accounts WHERE google_subject='fake-subject'),'read') INTO v_wait;
 IF v_wait<0 THEN RAISE EXCEPTION 'authenticated rate-limit RPC returned invalid result'; END IF;
 SELECT count(*) INTO v_count FROM public.claim_google_contacts_sync_queue((SELECT id FROM public.google_contacts_accounts WHERE google_subject='fake-subject'),'30000000-0000-0000-0000-000000000001',20);
 IF v_count<1 THEN RAISE EXCEPTION 'authenticated queue-claim RPC did not claim work'; END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE service_role;
DELETE FROM public.google_contacts_accounts WHERE google_subject='fake-subject';
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$ DECLARE v_code text; BEGIN
 BEGIN PERFORM access_token_encrypted FROM public.google_contacts_accounts LIMIT 1; RAISE EXCEPTION 'authenticated read token succeeded';
 EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_code=RETURNED_SQLSTATE; IF v_code<>'42501' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ DECLARE v_code text; BEGIN
 BEGIN PERFORM refresh_token_encrypted FROM public.google_contacts_accounts LIMIT 1; RAISE EXCEPTION 'anon read token succeeded';
 EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_code=RETURNED_SQLSTATE; IF v_code<>'42501' THEN RAISE; END IF; END;
END $$;
RESET ROLE;

SELECT 'PRIVILEGE TEST PASS: service_role CRUD, authenticated RPC, fake tokens, anon/authenticated denied, all rows rolled back' AS result;
ROLLBACK;
