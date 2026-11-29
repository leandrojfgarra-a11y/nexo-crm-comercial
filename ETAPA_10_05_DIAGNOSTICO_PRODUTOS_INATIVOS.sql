\pset pager off
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SELECT set_config('nexo.diagnostic_company_id', :'target_company_id', true) \gset

-- The runner supplies a UUID copied from the active CRM admin context.
-- The connection is the privileged PostgreSQL diagnostic account: the UUID is a scope
-- selector, not proof of RLS/authentication. No identities or row contents are exported.
DO $preflight$
BEGIN
  IF current_setting('nexo.diagnostic_company_id', true) IS NULL
     OR current_setting('nexo.diagnostic_company_id', true) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Informe um UUID válido para a empresa autorizada.';
  END IF;
END
$preflight$;
DO $company_scope$
BEGIN
  IF to_regclass('public.crm_companies') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.crm_companies c
       WHERE c.id=current_setting('nexo.diagnostic_company_id')::uuid AND c.active
     ) THEN
    RAISE EXCEPTION 'Empresa ativa não encontrada; diagnóstico interrompido.';
  END IF;
END
$company_scope$;

-- Estrutura financeira de clientes: conferir nomes existentes antes da migration 10.05.
-- A lista não inclui valores de clientes e ajuda a identificar campos equivalentes preexistentes.
SELECT column_name, data_type, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_schema='public' AND table_name='customers'
  AND (column_name ILIKE '%monthly%' OR column_name ILIKE '%fee%'
       OR column_name ILIKE '%billing%' OR column_name ILIKE '%due%')
ORDER BY ordinal_position;

SELECT
  to_regprocedure('public.delete_product_if_unlinked(uuid)') IS NOT NULL AS safe_delete_rpc_present,
  CASE WHEN to_regprocedure('public.delete_product_if_unlinked(uuid)') IS NULL THEN NULL
       ELSE has_function_privilege('authenticated', 'public.delete_product_if_unlinked(uuid)', 'EXECUTE') END AS authenticated_can_execute_rpc,
  CASE WHEN to_regprocedure('public.delete_product_if_unlinked(uuid)') IS NULL THEN NULL
       ELSE has_function_privilege('anon', 'public.delete_product_if_unlinked(uuid)', 'EXECUTE') END AS anon_can_execute_rpc,
  to_regprocedure('public.acquire_product_exclusion_lock(uuid)') IS NOT NULL AS exclusion_lock_function_present,
  to_regprocedure('public.acquire_product_locks_on_opportunity()') IS NOT NULL AS opportunity_lock_trigger_function_present,
  to_regprocedure('public.acquire_product_locks_on_opportunity_products()') IS NOT NULL AS opportunity_products_lock_function_present,
  to_regprocedure('public.acquire_product_lock_if_referenced()') IS NOT NULL AS extended_lock_function_present,
  to_regprocedure('public.require_inactive_product_for_delete()') IS NOT NULL AS active_delete_guard_function_present,
  to_regclass('public.products') IS NOT NULL AS products_present,
  to_regclass('public.closed_sale_items') IS NOT NULL AS closed_sale_items_present,
  to_regclass('public.customer_products') IS NOT NULL AS customer_products_present,
  to_regclass('public.customer_contracts') IS NOT NULL AS customer_contracts_present;

SELECT to_regprocedure('public.commercial_seller_access_enabled()') IS NOT NULL AS seller_gate_function_present \gset
\if :seller_gate_function_present
SELECT public.commercial_seller_access_enabled() AS seller_gate_enabled;
\else
SELECT NULL::boolean AS seller_gate_enabled;
\endif

SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS signature,
       p.prosecdef AS security_definer, p.proconfig AS function_settings,
       obj_description(p.oid, 'pg_proc') AS safety_comment,
       pg_get_functiondef(p.oid) AS function_definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('delete_product_if_unlinked','acquire_product_exclusion_lock','acquire_product_locks_on_opportunity','acquire_product_locks_on_opportunity_products','acquire_product_lock_if_referenced','require_inactive_product_for_delete')
ORDER BY p.proname;

SELECT c.conname, c.contype, c.confdeltype, c.convalidated,
       t.relname AS referencing_table
FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
WHERE c.connamespace='public'::regnamespace
  AND (t.relname='closed_sale_items' OR c.confrelid=to_regclass('public.products'))
  AND (c.conrelid=to_regclass('public.closed_sale_items') OR c.confrelid=to_regclass('public.products'))
ORDER BY t.relname, c.conname;

SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname AS trigger_name,
       pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname='public'
  AND (t.tgname ILIKE '%product%lock%' OR t.tgname='products_delete_inactive_only')
ORDER BY c.relname, t.tgname;

SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('customer_contracts','proposal_items')
  AND (column_name ILIKE '%product%' OR column_name IN ('proposal_id','customer_id'))
ORDER BY table_name, ordinal_position;

SELECT (
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='company_id')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='monthly_fee')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='billing_day')
) AS historical_columns_ready \gset
\if :historical_columns_ready
SELECT count(*) FILTER (WHERE monthly_fee IS NOT NULL AND monthly_fee >= 0) AS valid_historical_monthly_fee_count,
       count(*) FILTER (WHERE billing_day BETWEEN 1 AND 31) AS valid_historical_billing_day_count
FROM public.customers
WHERE company_id=current_setting('nexo.diagnostic_company_id')::uuid;
\else
SELECT 'company_id/monthly_fee/billing_day missing' AS historical_reference_count_status;
\endif

SELECT id, name, active
FROM public.products
WHERE company_id=current_setting('nexo.diagnostic_company_id')::uuid
  AND (name ILIKE '%ordem de serviço%' OR name ILIKE '%ordem de servico%')
ORDER BY name, id;

DO $dependencies$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(required_name, ', ' ORDER BY required_name) INTO v_missing
  FROM unnest(ARRAY[
    'public.products','public.proposal_items','public.leads','public.opportunities',
    'public.closed_sales','public.closed_sale_items','public.opportunity_products',
    'public.commercial_goals','public.customer_products','public.closed_sale_events','public.opportunity_events'
  ]) required(required_name)
  WHERE to_regclass(required_name) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Classificação interrompida; dependências locais/esperadas ausentes: %', v_missing;
  END IF;
END
$dependencies$;

WITH scoped_products AS (
  SELECT p.id, p.name, p.active
  FROM public.products p
  WHERE p.company_id=current_setting('nexo.diagnostic_company_id')::uuid
), classified AS (
 SELECT p.id, p.name, p.active,
   array_remove(ARRAY[
     CASE WHEN EXISTS (SELECT 1 FROM public.proposal_items r WHERE r.product_id=p.id AND r.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'propostas' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.leads r WHERE r.interest_product_id=p.id AND r.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'leads' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.opportunities r WHERE r.product_id=p.id AND r.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'oportunidades' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.opportunity_products r WHERE r.product_id=p.id AND r.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'produtos adicionais de oportunidades' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.commercial_goals r WHERE r.product_id=p.id AND r.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'metas comerciais' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.customer_products r WHERE r.product_id=p.id AND r.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'produtos contratados' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.closed_sale_items r JOIN public.closed_sales s ON s.id=r.closed_sale_id WHERE r.product_id_snapshot=p.id AND s.company_id=current_setting('nexo.diagnostic_company_id')::uuid) THEN 'itens de vendas concluídas' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.closed_sales r WHERE r.company_id=current_setting('nexo.diagnostic_company_id')::uuid AND r.commercial_snapshot->>'primary_product_id'=p.id::text) THEN 'snapshot de venda' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.closed_sale_events r WHERE r.company_id=current_setting('nexo.diagnostic_company_id')::uuid AND r.commercial_snapshot->>'primary_product_id'=p.id::text) THEN 'eventos de venda' END,
     CASE WHEN EXISTS (SELECT 1 FROM public.opportunity_events r WHERE r.company_id=current_setting('nexo.diagnostic_company_id')::uuid AND (r.old_value->>'product_id'=p.id::text OR r.new_value->>'product_id'=p.id::text)) THEN 'histórico de oportunidades' END
   ], NULL) AS blockers
 FROM scoped_products p
)
SELECT id, name, active, blockers,
       CASE WHEN active THEN 'ativo; bloqueado para esta ação'
            WHEN cardinality(blockers)>0 THEN 'inativo; preservar devido a vínculo'
            ELSE 'inativo; sem vínculo listado, ainda sujeito à decisão da RPC segura' END AS classification
FROM classified
ORDER BY active DESC, name, id;

ROLLBACK;
