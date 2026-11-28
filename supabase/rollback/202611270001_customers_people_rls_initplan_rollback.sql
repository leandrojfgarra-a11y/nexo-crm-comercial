-- Restores the function body and four policy expressions present immediately
-- before migration 202611270001. This only reverts performance rewrites.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='customers'
      AND policyname='commercial_admin_all'
      AND qual LIKE '%SELECT%commercial_is_admin%'
      AND qual LIKE '%SELECT%commercial_current_company_id%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='customers'
      AND policyname='commercial_seller_read_customers'
      AND qual LIKE '%CASE%commercial_seller_access_enabled%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='people'
      AND policyname='commercial_admin_all'
      AND qual LIKE '%SELECT%commercial_is_admin%'
      AND qual LIKE '%SELECT%commercial_current_company_id%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='people'
      AND policyname='commercial_seller_read_people'
      AND qual LIKE '%CASE%commercial_seller_access_enabled%'
  ) THEN
    RAISE EXCEPTION 'Optimized policies do not match the expected migration state; rollback stopped.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.commercial_customer_row_access(uuid,uuid,uuid,uuid,text)')
      AND p.provolatile='s' AND NOT p.prosecdef
      AND coalesce(array_to_string(p.proconfig,','),'') LIKE '%search_path=pg_catalog, public, auth%'
      AND p.prosrc LIKE '%CASE%commercial_seller_access_enabled%'
  ) THEN
    RAISE EXCEPTION 'Optimized row helper does not match the expected migration state; rollback stopped.';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.commercial_customer_row_access(
  p_company_id uuid,
  p_customer_id uuid,
  p_person_id uuid,
  p_seller_id uuid,
  p_status text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT public.commercial_seller_access_enabled()
     AND public.commercial_current_role()='seller'
     AND public.commercial_current_company_id()=p_company_id
     AND public.commercial_current_seller_id() IS NOT NULL
     AND p_status='active'
     AND (
       p_seller_id=public.commercial_current_seller_id()
       OR EXISTS (
         SELECT 1 FROM public.opportunities o
          WHERE o.company_id=p_company_id
            AND o.customer_id=p_customer_id
            AND o.person_id=p_person_id
            AND o.seller_id=public.commercial_current_seller_id()
            AND o.status='open'
       )
     )
$function$;

DROP POLICY commercial_seller_read_customers ON public.customers;
CREATE POLICY commercial_seller_read_customers ON public.customers FOR SELECT TO authenticated
  USING (public.commercial_customer_row_access(company_id,id,person_id,seller_id,status));

DROP POLICY commercial_admin_all ON public.customers;
CREATE POLICY commercial_admin_all ON public.customers FOR ALL TO authenticated
  USING (public.commercial_is_admin() AND company_id=public.commercial_current_company_id())
  WITH CHECK (public.commercial_is_admin() AND company_id=public.commercial_current_company_id());

DROP POLICY commercial_seller_read_people ON public.people;
CREATE POLICY commercial_seller_read_people ON public.people FOR SELECT TO authenticated
  USING (public.commercial_seller_access_enabled()
    AND company_id=public.commercial_current_company_id()
    AND public.commercial_current_role()='seller' AND (
      EXISTS (SELECT 1 FROM public.leads l WHERE l.company_id=people.company_id
        AND l.person_id=people.id AND l.seller_id=public.commercial_current_seller_id())
      OR EXISTS (SELECT 1 FROM public.opportunities o WHERE o.company_id=people.company_id
        AND o.person_id=people.id AND o.seller_id=public.commercial_current_seller_id())
      OR EXISTS (SELECT 1 FROM public.customers c WHERE c.company_id=people.company_id
        AND c.person_id=people.id
        AND public.commercial_customer_row_access(c.company_id,c.id,c.person_id,c.seller_id,c.status))
    ));

DROP POLICY commercial_admin_all ON public.people;
CREATE POLICY commercial_admin_all ON public.people FOR ALL TO authenticated
  USING (public.commercial_is_admin() AND company_id=public.commercial_current_company_id())
  WITH CHECK (public.commercial_is_admin() AND company_id=public.commercial_current_company_id());

COMMIT;
