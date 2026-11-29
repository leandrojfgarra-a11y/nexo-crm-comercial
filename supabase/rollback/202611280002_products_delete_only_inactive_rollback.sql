-- Remove apenas a proteção introduzida pela migration 202611280002.
-- Isso reabre a possibilidade de exclusão de produto ativo; requer autorização e revisão.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $rollback$
DECLARE
  v_guard oid := to_regprocedure('public.require_inactive_product_for_delete()');
  v_trigger oid;
  v_trigger_function oid;
BEGIN
  SELECT t.oid, t.tgfoid INTO v_trigger, v_trigger_function
  FROM pg_trigger t
  WHERE t.tgrelid='public.products'::regclass
    AND t.tgname='products_delete_inactive_only'
    AND NOT t.tgisinternal;
  IF v_trigger IS NULL AND v_guard IS NULL THEN
    RAISE NOTICE 'Proteção já ausente; nenhuma alteração necessária.';
    RETURN;
  END IF;
  IF v_guard IS NULL OR v_trigger IS NULL OR v_trigger_function <> v_guard
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p WHERE p.oid=v_guard
         AND p.prosrc LIKE '%OLD.active IS DISTINCT FROM false%'
         AND p.proconfig @> ARRAY['search_path=pg_catalog, public']::text[]
     ) THEN
    RAISE EXCEPTION 'Objetos existentes divergem da proteção esperada; rollback cancelado.';
  END IF;
  DROP TRIGGER products_delete_inactive_only ON public.products;
  DROP FUNCTION public.require_inactive_product_for_delete();
END
$rollback$;

COMMIT;
