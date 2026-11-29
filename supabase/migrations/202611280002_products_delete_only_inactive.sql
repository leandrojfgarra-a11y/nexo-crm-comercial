-- Defesa estrutural: nenhuma exclusão pode remover produto ativo, inclusive fora da Server Action.
-- Requer a RPC segura existente; não altera sua autorização nem a lógica de vínculos.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $precheck$
DECLARE
  v_rpc oid := to_regprocedure('public.delete_product_if_unlinked(uuid)');
  v_active_type text;
  v_existing_trigger oid;
  v_trigger_function oid;
  v_guard oid := to_regprocedure('public.require_inactive_product_for_delete()');
BEGIN
  IF to_regclass('public.products') IS NULL THEN
    RAISE EXCEPTION 'Tabela public.products ausente.';
  END IF;
  SELECT data_type INTO v_active_type FROM information_schema.columns
   WHERE table_schema='public' AND table_name='products' AND column_name='active';
  IF v_active_type <> 'boolean' THEN
    RAISE EXCEPTION 'products.active ausente ou incompatível; migration interrompida.';
  END IF;
  IF v_rpc IS NULL THEN
    RAISE EXCEPTION 'RPC delete_product_if_unlinked(uuid) ausente; aplique e valide as dependências antes desta proteção.';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid=v_rpc) THEN
    RAISE EXCEPTION 'RPC existente usa SECURITY DEFINER inesperado; revisão manual necessária.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_rpc
      AND p.proconfig @> ARRAY['search_path=pg_catalog, public']::text[]
  ) THEN
    RAISE EXCEPTION 'RPC não possui search_path esperado; migration interrompida.';
  END IF;

  SELECT t.oid, t.tgfoid INTO v_existing_trigger, v_trigger_function
  FROM pg_trigger t
  WHERE t.tgrelid='public.products'::regclass
    AND t.tgname='products_delete_inactive_only'
    AND NOT t.tgisinternal;
  IF v_existing_trigger IS NOT NULL AND v_guard IS NOT NULL AND v_trigger_function <> v_guard THEN
    RAISE EXCEPTION 'Trigger products_delete_inactive_only já aponta para função diferente.';
  ELSIF v_existing_trigger IS NOT NULL AND v_guard IS NULL THEN
    RAISE EXCEPTION 'Trigger de proteção já existe sem sua função esperada.';
  END IF;
  IF v_guard IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_guard
      AND p.prosrc LIKE '%OLD.active IS DISTINCT FROM false%'
      AND p.proconfig @> ARRAY['search_path=pg_catalog, public']::text[]
  ) THEN
    RAISE EXCEPTION 'Função de proteção existente não corresponde à definição esperada.';
  END IF;
END
$precheck$;

CREATE OR REPLACE FUNCTION public.require_inactive_product_for_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.active IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Produtos ativos não podem ser excluídos; inative o produto e tente novamente.'
      USING ERRCODE='55000';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.require_inactive_product_for_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS products_delete_inactive_only ON public.products;
CREATE TRIGGER products_delete_inactive_only
  BEFORE DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.require_inactive_product_for_delete();
COMMENT ON FUNCTION public.require_inactive_product_for_delete() IS
  'Impede exclusão de produto ativo no banco, inclusive em chamadas fora da interface comercial.';

COMMIT;
