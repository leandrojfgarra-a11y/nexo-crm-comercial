\set ON_ERROR_STOP on
\i tests/contacts-google-privileges-bootstrap.sql
CREATE INDEX crm_contact_methods_company_kind_normalized_contact_idx
  ON public.crm_contact_methods(company_id,kind,normalized_value,contact_id);
CREATE INDEX google_contact_mappings_account_source_resource_idx
  ON public.google_contact_mappings(google_account_id,source,resource_name);
CREATE TABLE auth.users (id uuid PRIMARY KEY);
ALTER TABLE public.google_contacts_accounts ADD CONSTRAINT google_contacts_accounts_id_company_import_uq UNIQUE(id,company_id);
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE ON SCHEMA auth TO service_role;
GRANT SELECT ON auth.users TO service_role;
INSERT INTO auth.users(id) VALUES
 ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO public.crm_contact_categories(id,company_id,name,normalized_name,is_active) VALUES
 ('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Outros','outros',true),
 ('20000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','Outros','outros',true);
INSERT INTO public.google_contacts_accounts(id,company_id,connected_by,google_subject,google_email,status,is_active,granted_scopes) VALUES
 ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','synthetic-sub-a','test-a@example.invalid','connected',true,ARRAY['https://www.googleapis.com/auth/contacts','https://www.googleapis.com/auth/contacts.other.readonly']),
 ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','synthetic-sub-b','test-b@example.invalid','connected',true,ARRAY['https://www.googleapis.com/auth/contacts']);
INSERT INTO public.google_contact_sync_states(id,company_id,google_account_id,source,status) VALUES
 ('50000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','contacts','pending'),
 ('50000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','contacts','pending'),
 ('50000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','other_contacts','pending');
\echo 'IMPORT TEST FIXTURE READY'
