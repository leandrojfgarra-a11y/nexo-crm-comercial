-- Structural rollback. Refuses to drop values that diverged from the historical source.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $rollback$
BEGIN
  IF to_regclass('public.customers') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_monthly_fee')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_billing_day') THEN
    RAISE EXCEPTION 'Rollback interrompido: colunas current_* ausentes ou schema incompatível.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.customers
    WHERE current_monthly_fee IS DISTINCT FROM CASE WHEN monthly_fee >= 0 THEN monthly_fee ELSE NULL END
       OR current_billing_day IS DISTINCT FROM CASE WHEN billing_day BETWEEN 1 AND 31 THEN billing_day ELSE NULL END
  ) THEN
    RAISE EXCEPTION 'Rollback bloqueado: há valores atuais diferentes das referências históricas. Exporte e decida a preservação antes de remover as colunas.';
  END IF;
  ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_current_monthly_fee_nonnegative_check;
  ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_current_billing_day_check;
  ALTER TABLE public.customers DROP COLUMN current_monthly_fee, DROP COLUMN current_billing_day;
END
$rollback$;

NOTIFY pgrst, 'reload schema';
COMMIT;
