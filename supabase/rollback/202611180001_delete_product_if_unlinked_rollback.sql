-- Rollback exclusivo da RPC introduzida por 202611180001_delete_product_if_unlinked.sql.
-- Não restaura produtos já excluídos. Não usar CASCADE.
BEGIN;

DO $$
DECLARE
  v_function regprocedure := to_regprocedure('public.delete_product_if_unlinked(uuid)');
  v_comment text;
BEGIN
  IF v_function IS NULL THEN
    RAISE NOTICE 'RPC de exclusão segura já ausente; nenhuma alteração necessária.';
    RETURN;
  END IF;
  SELECT pg_catalog.obj_description(v_function::oid, 'pg_proc') INTO v_comment;
  IF v_comment IS NULL OR v_comment NOT LIKE '%Exclui produto/serviço apenas se não houver vínculos%' THEN
    RAISE EXCEPTION 'Comentário/identidade da função não corresponde à migration esperada; rollback cancelado.';
  END IF;
  EXECUTE 'DROP FUNCTION public.delete_product_if_unlinked(uuid)';
END $$;

COMMIT;
