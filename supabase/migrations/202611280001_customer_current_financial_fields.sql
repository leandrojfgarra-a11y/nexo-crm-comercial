-- Current customer commercial values, separate from imported historical references
-- and from per-product customer_products.monthly_fee.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';

DO $migration$
DECLARE
  v_has_monthly boolean;
  v_has_day boolean;
  v_added_fields boolean := false;
BEGIN
  IF to_regclass('public.customers') IS NULL THEN
    RAISE EXCEPTION 'Tabela public.customers ausente; migration interrompida.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='customers' AND column_name='monthly_fee'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='customers' AND column_name='billing_day'
  ) THEN
    RAISE EXCEPTION 'Referências históricas customers.monthly_fee e billing_day são pré-requisitos obrigatórios.';
  END IF;

  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_monthly_fee'),
         EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_billing_day')
    INTO v_has_monthly, v_has_day;
  IF v_has_monthly <> v_has_day THEN
    RAISE EXCEPTION 'Schema parcial detectado: current_monthly_fee e current_billing_day devem existir juntos.';
  END IF;
  IF NOT v_has_monthly THEN
    ALTER TABLE public.customers
      ADD COLUMN current_monthly_fee numeric(14,2),
      ADD COLUMN current_billing_day smallint;
    v_added_fields := true;
  ELSE
    IF (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_monthly_fee') <> 'numeric'
       OR (SELECT numeric_precision FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_monthly_fee') <> 14
       OR (SELECT numeric_scale FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_monthly_fee') <> 2
       OR (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='current_billing_day') <> 'smallint' THEN
      RAISE EXCEPTION 'Colunas current_* existentes têm tipos incompatíveis.';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.customers'::regclass AND conname='customers_current_monthly_fee_nonnegative_check') THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_current_monthly_fee_nonnegative_check
      CHECK (current_monthly_fee IS NULL OR current_monthly_fee >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.customers'::regclass AND conname='customers_current_billing_day_check') THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_current_billing_day_check
      CHECK (current_billing_day IS NULL OR current_billing_day BETWEEN 1 AND 31);
  END IF;

  -- Backfill only when this migration created the columns. Re-running it never rewrites
  -- values edited later, including intentionally cleared NULL values.
  IF v_added_fields THEN
    UPDATE public.customers
       SET current_monthly_fee = CASE WHEN monthly_fee >= 0 THEN monthly_fee ELSE NULL END,
           current_billing_day = CASE WHEN billing_day BETWEEN 1 AND 31 THEN billing_day ELSE NULL END;
  END IF;
END
$migration$;

COMMENT ON COLUMN public.customers.current_monthly_fee IS 'Mensalidade comercial atual informada para o cliente; não gera cobrança e não altera mensalidades por produto.';
COMMENT ON COLUMN public.customers.current_billing_day IS 'Dia de vencimento comercial atual informado para o cliente (1 a 31); não cria cobrança.';
NOTIFY pgrst, 'reload schema';

COMMIT;
