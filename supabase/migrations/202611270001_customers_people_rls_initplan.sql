-- Performance-only rewrite of existing Customers/People policies.
-- Conditions, commands, roles, and access decisions remain unchanged.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $preflight$
DECLARE
  policy_count integer;
  row_fn oid := to_regprocedure('public.commercial_customer_row_access(uuid,uuid,uuid,uuid,text)');
BEGIN
  IF row_fn IS NULL
     OR to_regprocedure('public.commercial_is_admin()') IS NULL
     OR to_regprocedure('public.commercial_current_company_id()') IS NULL
     OR to_regprocedure('public.commercial_current_role()') IS NULL
     OR to_regprocedure('public.commercial_current_seller_id()') IS NULL
     OR to_regprocedure('public.commercial_seller_access_enabled()') IS NULL THEN
    RAISE EXCEPTION 'Required commercial authorization functions are missing.';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.customers'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.people'::regclass) THEN
    RAISE EXCEPTION 'RLS must remain enabled on customers and people.';
  END IF;

  SELECT count(*) INTO policy_count
  FROM pg_policies
  WHERE schemaname='public' AND tablename IN ('customers','people');
  IF policy_count <> 4 THEN
    RAISE EXCEPTION 'Expected exactly four known policies on customers/people; found %.', policy_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename IN ('customers','people')
      AND NOT (
        (p.tablename='customers' AND p.policyname='commercial_admin_all' AND p.cmd='ALL') OR
        (p.tablename='customers' AND p.policyname='commercial_seller_read_customers' AND p.cmd='SELECT') OR
        (p.tablename='people' AND p.policyname='commercial_admin_all' AND p.cmd='ALL') OR
        (p.tablename='people' AND p.policyname='commercial_seller_read_people' AND p.cmd='SELECT')
      )
  ) OR EXISTS (
    SELECT 1 FROM (VALUES
      ('customers','commercial_admin_all'),
      ('customers','commercial_seller_read_customers'),
      ('people','commercial_admin_all'),
      ('people','commercial_seller_read_people')
    ) expected(tablename,policyname)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_policies p
      WHERE p.schemaname='public' AND p.tablename=expected.tablename
        AND p.policyname=expected.policyname
    )
  ) THEN
    RAISE EXCEPTION 'Customers/people policies differ from the reviewed baseline; refusing to replace them.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename IN ('customers','people')
      AND (p.permissive <> 'PERMISSIVE'
        OR cardinality(p.roles) <> 1 OR NOT ('authenticated'=ANY(p.roles)))
  ) THEN
    RAISE EXCEPTION 'Unexpected policy mode or role on customers/people.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.policyname='commercial_admin_all'
      AND (p.qual NOT LIKE '%commercial_is_admin%'
        OR p.qual NOT LIKE '%commercial_current_company_id%'
        OR p.with_check IS NULL
        OR p.with_check NOT LIKE '%commercial_is_admin%'
        OR p.with_check NOT LIKE '%commercial_current_company_id%')
  ) THEN
    RAISE EXCEPTION 'Administrative USING/WITH CHECK predicates differ from the approved baseline.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename='customers'
      AND p.policyname='commercial_seller_read_customers'
      AND (p.qual NOT LIKE '%commercial_customer_row_access%')
  ) OR EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename='people'
      AND p.policyname='commercial_seller_read_people'
      AND (p.qual NOT LIKE '%commercial_seller_access_enabled%'
        OR p.qual NOT LIKE '%commercial_current_company_id%'
        OR p.qual NOT LIKE '%commercial_current_role%'
        OR p.qual NOT LIKE '%commercial_current_seller_id%'
        OR p.qual NOT LIKE '%commercial_customer_row_access%')
  ) THEN
    RAISE EXCEPTION 'Seller policy predicates differ from the reviewed baseline.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid=row_fn AND p.provolatile='s' AND NOT p.prosecdef
      AND coalesce(array_to_string(p.proconfig, ','),'') LIKE '%search_path=pg_catalog, public, auth%'
      AND pg_get_functiondef(p.oid) LIKE '%commercial_seller_access_enabled%'
      AND pg_get_functiondef(p.oid) LIKE '%p_status%'
      AND has_function_privilege('authenticated',p.oid,'EXECUTE')
      AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'Row helper properties, search_path, or grants differ from the reviewed baseline.';
  END IF;

  IF lower(btrim((SELECT p.prosrc FROM pg_proc p
      WHERE p.oid=to_regprocedure('public.commercial_seller_access_enabled()'))))
      NOT IN ('select false','select false;') THEN
    RAISE EXCEPTION 'Seller access gate is not the expected disabled constant; refusing to proceed.';
  END IF;
END
$preflight$;

-- Short-circuit only absorbing FALSE cases. NULL and TRUE follow the original
-- conjunction unchanged, retaining SQL three-valued semantics.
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
  SELECT CASE
    WHEN public.commercial_seller_access_enabled() IS FALSE THEN FALSE
    WHEN public.commercial_current_role() IS NOT NULL
      AND public.commercial_current_role() <> 'seller' THEN FALSE
    ELSE public.commercial_seller_access_enabled()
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
  END
$function$;

DROP POLICY commercial_admin_all ON public.customers;
CREATE POLICY commercial_admin_all ON public.customers FOR ALL TO authenticated
  USING ((SELECT public.commercial_is_admin())
    AND company_id=(SELECT public.commercial_current_company_id()))
  WITH CHECK ((SELECT public.commercial_is_admin())
    AND company_id=(SELECT public.commercial_current_company_id()));

DROP POLICY commercial_seller_read_customers ON public.customers;
CREATE POLICY commercial_seller_read_customers ON public.customers FOR SELECT TO authenticated
  USING (CASE
    WHEN (SELECT public.commercial_seller_access_enabled()) IS FALSE THEN FALSE
    WHEN (SELECT public.commercial_current_role()) IS NOT NULL
      AND (SELECT public.commercial_current_role()) <> 'seller' THEN FALSE
    ELSE public.commercial_customer_row_access(company_id,id,person_id,seller_id,status)
  END);

DROP POLICY commercial_admin_all ON public.people;
CREATE POLICY commercial_admin_all ON public.people FOR ALL TO authenticated
  USING ((SELECT public.commercial_is_admin())
    AND company_id=(SELECT public.commercial_current_company_id()))
  WITH CHECK ((SELECT public.commercial_is_admin())
    AND company_id=(SELECT public.commercial_current_company_id()));

DROP POLICY commercial_seller_read_people ON public.people;
CREATE POLICY commercial_seller_read_people ON public.people FOR SELECT TO authenticated
  USING (CASE
    WHEN (SELECT public.commercial_seller_access_enabled()) IS FALSE THEN FALSE
    WHEN (SELECT public.commercial_current_role()) IS NOT NULL
      AND (SELECT public.commercial_current_role()) <> 'seller' THEN FALSE
    ELSE (SELECT public.commercial_seller_access_enabled())
      AND company_id=(SELECT public.commercial_current_company_id())
      AND (SELECT public.commercial_current_role())='seller'
      AND (
        EXISTS (SELECT 1 FROM public.leads l
          WHERE l.company_id=people.company_id AND l.person_id=people.id
            AND l.seller_id=(SELECT public.commercial_current_seller_id()))
        OR EXISTS (SELECT 1 FROM public.opportunities o
          WHERE o.company_id=people.company_id AND o.person_id=people.id
            AND o.seller_id=(SELECT public.commercial_current_seller_id()))
        OR EXISTS (SELECT 1 FROM public.customers c
          WHERE c.company_id=people.company_id AND c.person_id=people.id
            AND public.commercial_customer_row_access(c.company_id,c.id,c.person_id,c.seller_id,c.status))
      )
  END);

COMMIT;
