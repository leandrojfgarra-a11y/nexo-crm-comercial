-- Mensalidade comercial definida individualmente em cada vínculo cliente-produto.
-- Não altera preços ou valores padrão do catálogo.
begin;

do $$ begin
  if to_regclass('public.customer_products') is null then
    raise exception 'Aplique primeiro a migration 202611080001_customer_legacy_products.';
  end if;
end $$;

alter table public.customer_products
  add column if not exists monthly_fee numeric(14,2);

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.customer_products'::regclass
      and conname = 'customer_products_monthly_fee_nonnegative_check'
  ) then
    alter table public.customer_products
      add constraint customer_products_monthly_fee_nonnegative_check
      check (monthly_fee is null or monthly_fee >= 0);
  end if;
end $$;

comment on column public.customer_products.monthly_fee is
  'Mensalidade negociada individualmente para este cliente e produto; não altera o catálogo.';

commit;
