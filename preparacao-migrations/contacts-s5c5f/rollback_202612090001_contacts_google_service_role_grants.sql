-- Reverte somente os grants desta migration; nao altera ACLs de outros papeis.
-- Executar somente apos conferir o precheck selado deste pacote.
BEGIN;
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.google_contacts_accounts FROM service_role;
REVOKE SELECT, INSERT, UPDATE ON TABLE public.google_contact_mappings FROM service_role;
REVOKE SELECT, INSERT, UPDATE ON TABLE public.google_contact_sync_queue FROM service_role;
REVOKE SELECT, INSERT, UPDATE ON TABLE public.google_contact_sync_states FROM service_role;
REVOKE SELECT, INSERT, UPDATE ON TABLE public.google_contact_sync_runs FROM service_role;
REVOKE SELECT, INSERT, UPDATE ON TABLE public.google_contact_conflicts FROM service_role;
REVOKE SELECT ON TABLE public.crm_contact_categories FROM service_role;
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_contacts FROM service_role;
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_contact_methods FROM service_role;
COMMIT;
