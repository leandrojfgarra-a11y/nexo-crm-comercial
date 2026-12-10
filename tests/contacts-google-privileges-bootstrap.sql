\set ON_ERROR_STOP on
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE FUNCTION public.current_crm_company_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.company_id',true),'')::uuid $$;
CREATE FUNCTION public.is_crm_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

CREATE TABLE public.crm_contact_categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, name text NOT NULL,
 normalized_name text NOT NULL, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.crm_contacts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, created_by uuid NOT NULL,
 category_id uuid, display_name text NOT NULL, organization_name text, responsible_name text,
 job_title text, department text, notes text, is_favorite boolean NOT NULL DEFAULT false,
 visibility text NOT NULL DEFAULT 'private', sync_preference text NOT NULL DEFAULT 'local_only',
 sync_status text NOT NULL DEFAULT 'local_only', source text NOT NULL DEFAULT 'crm', version bigint NOT NULL DEFAULT 1,
 deleted_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.crm_contact_methods (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, contact_id uuid NOT NULL,
 kind text NOT NULL, value text NOT NULL, normalized_value text NOT NULL, label text NOT NULL DEFAULT '',
 is_primary boolean NOT NULL DEFAULT false, is_whatsapp boolean NOT NULL DEFAULT false,
 is_google_managed boolean NOT NULL DEFAULT false, position integer NOT NULL DEFAULT 0
);
CREATE TABLE public.google_contacts_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, connected_by uuid NOT NULL,
 google_subject text NOT NULL, google_email text NOT NULL,
 status text NOT NULL DEFAULT 'not_connected', is_active boolean NOT NULL DEFAULT true,
 granted_scopes text[] NOT NULL DEFAULT '{}', access_token_encrypted text,
 refresh_token_encrypted text, access_token_expires_at timestamptz,
 authorized_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(company_id,connected_by,google_subject)
);
CREATE TABLE public.google_contact_mappings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, google_account_id uuid NOT NULL,
 contact_id uuid, source text NOT NULL, resource_name text NOT NULL, remote_etag text,
 remote_update_time timestamptz, base_snapshot jsonb NOT NULL DEFAULT '{}', last_seen_at timestamptz,
 last_synced_local_version bigint, sync_enabled boolean NOT NULL DEFAULT true, suppressed boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(google_account_id,source,resource_name)
);
CREATE TABLE public.google_contact_sync_queue (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, google_account_id uuid NOT NULL,
 contact_id uuid, operation text NOT NULL, local_version bigint, idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
 status text NOT NULL DEFAULT 'pending', attempts smallint NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
 error_code text, processing_lease_id uuid, processing_lease_expires_at timestamptz, created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.google_contact_sync_states (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, google_account_id uuid NOT NULL,
 source text NOT NULL, sync_token_encrypted text, status text NOT NULL DEFAULT 'pending', active_snapshot_id uuid,
 lease_id uuid, lease_expires_at timestamptz, last_full_sync_at timestamptz,
 last_incremental_sync_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(google_account_id,source)
);
CREATE TABLE public.google_contact_sync_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, google_account_id uuid NOT NULL,
 actor_id uuid NOT NULL, source text, operation text NOT NULL, status text NOT NULL,
 created_count integer NOT NULL DEFAULT 0, updated_count integer NOT NULL DEFAULT 0, removed_count integer NOT NULL DEFAULT 0,
 error_code text, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE TABLE public.google_contact_conflicts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, google_account_id uuid NOT NULL,
 contact_id uuid NOT NULL, changed_fields text[] NOT NULL DEFAULT '{}', local_version bigint NOT NULL,
 remote_etag text, status text NOT NULL DEFAULT 'open', resolved_by uuid, resolved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.google_contacts_rate_limits (
 google_account_id uuid NOT NULL, company_id uuid NOT NULL, bucket text NOT NULL,
 next_allowed_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(google_account_id,bucket)
);

DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT * FROM (VALUES
   ('google_contacts_accounts','google_contact_accounts_owner'),('google_contact_mappings','google_contact_mappings_owner'),
   ('google_contact_sync_queue','google_contact_queue_owner'),('google_contact_sync_states','google_contact_sync_states_owner'),
   ('google_contact_sync_runs','google_contact_sync_runs_owner'),('google_contact_conflicts','google_contact_conflicts_owner'),
   ('google_contacts_rate_limits','google_contacts_rate_owner')
 ) AS v(table_name,policy_name) LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.table_name);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (company_id = public.current_crm_company_id())',t.policy_name,t.table_name);
 END LOOP;
END $$;
ALTER TABLE public.crm_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_contact_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_contact_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY crm_contact_categories_company_admin ON public.crm_contact_categories FOR ALL TO authenticated USING (company_id=public.current_crm_company_id()) WITH CHECK (company_id=public.current_crm_company_id());
CREATE POLICY crm_contacts_private_or_shared ON public.crm_contacts FOR SELECT TO authenticated USING (company_id=public.current_crm_company_id());
CREATE POLICY crm_contacts_insert_owner ON public.crm_contacts FOR INSERT TO authenticated WITH CHECK (company_id=public.current_crm_company_id());
CREATE POLICY crm_contacts_update_owner_or_shared ON public.crm_contacts FOR UPDATE TO authenticated USING (company_id=public.current_crm_company_id()) WITH CHECK (company_id=public.current_crm_company_id());
CREATE POLICY crm_contact_methods_visible ON public.crm_contact_methods FOR ALL TO authenticated USING (company_id=public.current_crm_company_id()) WITH CHECK (company_id=public.current_crm_company_id());

GRANT USAGE ON SCHEMA public TO service_role,authenticated,anon;
GRANT SELECT(id,company_id,connected_by,google_subject,google_email,status,is_active,granted_scopes,authorized_at,created_at,updated_at) ON public.google_contacts_accounts TO authenticated;
GRANT SELECT(id,company_id,google_account_id,contact_id,source,resource_name,remote_etag,remote_update_time,base_snapshot,last_seen_at,last_synced_local_version,sync_enabled,suppressed,created_at,updated_at) ON public.google_contact_mappings TO authenticated;
GRANT SELECT(id,company_id,google_account_id,source,status,active_snapshot_id,lease_id,lease_expires_at,last_full_sync_at,last_incremental_sync_at,updated_at) ON public.google_contact_sync_states TO authenticated;
GRANT SELECT(id,company_id,google_account_id,contact_id,operation,local_version,idempotency_key,status,attempts,next_attempt_at,error_code,created_by,created_at,updated_at) ON public.google_contact_sync_queue TO authenticated;
GRANT SELECT(id,company_id,google_account_id,contact_id,changed_fields,local_version,remote_etag,status,resolved_by,resolved_at,created_at) ON public.google_contact_conflicts TO authenticated;
GRANT SELECT(id,company_id,google_account_id,actor_id,source,operation,status,created_count,updated_count,removed_count,error_code,started_at,finished_at) ON public.google_contact_sync_runs TO authenticated;

CREATE FUNCTION public.reserve_google_contacts_request(p_google_account_id uuid,p_bucket text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE v_company uuid:=public.current_crm_company_id(); v_user uuid:=auth.uid(); v_now timestamptz:=clock_timestamp(); v_next timestamptz; v_wait integer;
BEGIN
 IF v_user IS NULL OR v_company IS NULL OR NOT public.is_crm_admin() OR p_bucket NOT IN ('read','write') THEN RAISE EXCEPTION 'not authorized'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.google_contacts_accounts a WHERE a.id=p_google_account_id AND a.company_id=v_company AND a.connected_by=v_user AND a.is_active AND a.status IN ('connected','partial')) THEN RAISE EXCEPTION 'contacts account not available'; END IF;
 INSERT INTO public.google_contacts_rate_limits(google_account_id,company_id,bucket,next_allowed_at) VALUES(p_google_account_id,v_company,p_bucket,v_now) ON CONFLICT(google_account_id,bucket) DO NOTHING;
 SELECT next_allowed_at INTO v_next FROM public.google_contacts_rate_limits WHERE google_account_id=p_google_account_id AND company_id=v_company AND bucket=p_bucket FOR UPDATE;
 v_wait:=greatest(0,ceil(extract(epoch FROM (v_next-v_now))*1000)::integer);
 UPDATE public.google_contacts_rate_limits SET next_allowed_at=greatest(v_next,v_now)+interval '800 milliseconds',updated_at=v_now WHERE google_account_id=p_google_account_id AND company_id=v_company AND bucket=p_bucket;
 RETURN v_wait;
END $$;
REVOKE ALL ON FUNCTION public.reserve_google_contacts_request(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reserve_google_contacts_request(uuid,text) TO authenticated;

CREATE FUNCTION public.claim_google_contacts_sync_queue(p_google_account_id uuid,p_lease_id uuid,p_limit integer DEFAULT 20)
RETURNS SETOF public.google_contact_sync_queue LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE v_company uuid:=public.current_crm_company_id(); v_user uuid:=auth.uid();
BEGIN
 IF v_user IS NULL OR v_company IS NULL OR NOT public.is_crm_admin() THEN RAISE EXCEPTION 'not authorized'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.google_contacts_accounts a WHERE a.id=p_google_account_id AND a.company_id=v_company AND a.connected_by=v_user AND a.is_active AND a.status IN ('connected','partial')) THEN RAISE EXCEPTION 'contacts account not available'; END IF;
 UPDATE public.google_contact_sync_queue q SET status='failed',error_code='attempt_limit',processing_lease_id=NULL,processing_lease_expires_at=NULL,updated_at=now()
 WHERE q.company_id=v_company AND q.google_account_id=p_google_account_id AND q.status='processing' AND q.processing_lease_expires_at<now() AND q.attempts>=8;
 RETURN QUERY WITH candidates AS (
   SELECT q.id FROM public.google_contact_sync_queue q WHERE q.company_id=v_company AND q.google_account_id=p_google_account_id AND q.attempts<8
   AND ((q.status IN ('pending','reconcile','failed') AND q.next_attempt_at<=now()) OR (q.status='processing' AND q.processing_lease_expires_at<now()))
   ORDER BY q.created_at,q.id FOR UPDATE SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,20),50))
 ) UPDATE public.google_contact_sync_queue q SET status='processing',processing_lease_id=p_lease_id,processing_lease_expires_at=now()+interval '5 minutes',attempts=q.attempts+1,updated_at=now()
 FROM candidates c WHERE q.id=c.id RETURNING q.*;
END $$;
REVOKE ALL ON FUNCTION public.claim_google_contacts_sync_queue(uuid,uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.claim_google_contacts_sync_queue(uuid,uuid,integer) TO authenticated;

DO $$ BEGIN
 IF has_table_privilege('service_role','public.google_contacts_accounts','SELECT') THEN RAISE EXCEPTION 'fixture must reproduce 42501 before migration'; END IF;
END $$;
\echo 'BOOTSTRAP PASS: fixture roles, RLS, ACL baseline and authenticated RPCs ready'
