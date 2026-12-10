\set ON_ERROR_STOP on
\set VERBOSITY verbose
SET ROLE service_role;
DO $$
DECLARE v_code text;
BEGIN
  BEGIN
    PERFORM id FROM public.google_contacts_accounts LIMIT 0;
    RAISE EXCEPTION 'expected privilege denial before migration, got success';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE;
    IF v_code <> '42501' THEN RAISE EXCEPTION 'unexpected SQLSTATE: %', v_code; END IF;
    RAISE NOTICE 'EXPECTED_PRE_MIGRATION_SQLSTATE=%', v_code;
  END;
END $$;
RESET ROLE;
