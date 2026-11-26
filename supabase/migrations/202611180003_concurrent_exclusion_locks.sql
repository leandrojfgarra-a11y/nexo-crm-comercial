-- ETAPA 24M.2 (preparação): proteção transacional coordenada para exclusão de produtos.
-- NÃO executa automaticamente; revisar e aplicar manualmente no Supabase quando autorizado.
-- Objetivo: fechar riscos de concorrência restantes (JSONB sem FK, SET NULL, escritores não coordenados)
-- usando advisory locks transacionais (pg_advisory_xact_lock) como camada de coordenação, além da FK 002
-- e das verificações existentes na RPC. Não altera regras comerciais, fechamento de vendas, RLS ou permissões.
begin;

-- 1. Função auxiliar: adquire advisory lock transacional por produto.
--    Chave de lock: 64 bits derivados do UUID (primeiros 16 hex chars), mais resistente a colisões que hashtext (32 bits).
--    Colisões possíveis (~1/2^64, negligível). Namespace: derivado de UUID do produto, evita colisão com outros
--    usuários de advisory locks que tipicamente usam hashtext ou inteiros sequenciais.
--    SECURITY DEFINER para permitir chamada por triggers/functions em diferentes contextos.
--    Lock é transacional (xact): liberado automaticamente no commit/rollback.
create or replace function public.acquire_product_exclusion_lock(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_product_id is null then
    return;
  end if;
  perform pg_advisory_xact_lock(
    ('x' || substr(replace(p_product_id::text, '-', ''), 1, 8))::bit(32)::int,
    ('x' || substr(replace(p_product_id::text, '-', ''), 9, 8))::bit(32)::int
  );
end;
$$;

revoke all on function public.acquire_product_exclusion_lock(uuid) from public, anon;
grant execute on function public.acquire_product_exclusion_lock(uuid) to authenticated;

-- 2. Trigger BEFORE em opportunities: adquire locks em product_ids (old + new, ordenados) antes de
--    qualquer escrita/trigger AFTER (record_opportunity_event, capture_opportunity_won_sale,
--    sync_won_sale_commission_adjustment). Revalida existência do novo produto após adquirir o lock.
create or replace function public.acquire_product_locks_on_opportunity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_lock_ids uuid[] := ARRAY[]::uuid[];
  v_sorted uuid[];
begin
  if new.product_id is not null then
    v_lock_ids := array_append(v_lock_ids, new.product_id);
  end if;
  if tg_op = 'UPDATE' and old.product_id is not null and old.product_id is distinct from new.product_id then
    v_lock_ids := array_append(v_lock_ids, old.product_id);
  end if;

  -- Ordenação determinística para evitar deadlocks
  select array_agg(x order by x) into v_sorted from unnest(v_lock_ids) as x;

  if v_sorted is not null then
    for i in 1..coalesce(array_length(v_sorted, 1), 0) loop
      perform public.acquire_product_exclusion_lock(v_sorted[i]);
    end loop;
  end if;

  -- Revalidar existência do produto após adquirir o lock (writer que esperava o lock pode ter
  -- visto o produto antes da exclusão; após o lock, o produto pode não existir mais).
  -- C1 (ETAPA 24M.4): validar também company_id para garantir isolamento multiempresa.
  if new.product_id is not null and not exists (
    select 1 from public.products where id = new.product_id and company_id = new.company_id
  ) then
    raise exception 'Produto % não encontrado ou já removido.', new.product_id using errcode = '23503';
  end if;

  return new;
end;
$$;

drop trigger if exists opportunity_product_lock_before on public.opportunities;
create trigger opportunity_product_lock_before
  before insert or update on public.opportunities
  for each row execute function public.acquire_product_locks_on_opportunity();

-- 3. Trigger BEFORE em opportunity_products: adquire locks em product_ids antes da escrita.
--    Revalida existência do novo produto (para INSERT/UPDATE). Para DELETE, apenas lock (remoção de referência).
create or replace function public.acquire_product_locks_on_opportunity_products()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_lock_ids uuid[] := ARRAY[]::uuid[];
  v_sorted uuid[];
begin
  if tg_op in ('INSERT', 'UPDATE') and new.product_id is not null then
    v_lock_ids := array_append(v_lock_ids, new.product_id);
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.product_id is not null
     and (tg_op = 'DELETE' or old.product_id is distinct from new.product_id) then
    v_lock_ids := array_append(v_lock_ids, old.product_id);
  end if;

  select array_agg(x order by x) into v_sorted from unnest(v_lock_ids) as x;

  if v_sorted is not null then
    for i in 1..coalesce(array_length(v_sorted, 1), 0) loop
      perform public.acquire_product_exclusion_lock(v_sorted[i]);
    end loop;
  end if;

  if tg_op in ('INSERT', 'UPDATE') and new.product_id is not null
     and not exists (select 1 from public.products where id = new.product_id and company_id = new.company_id) then
    raise exception 'Produto % não encontrado ou já removido.', new.product_id using errcode = '23503';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists opportunity_products_product_lock_before on public.opportunity_products;
create trigger opportunity_products_product_lock_before
  before insert or update or delete on public.opportunity_products
  for each row execute function public.acquire_product_locks_on_opportunity_products();

-- 4. Funções auxiliares de lock: revoke/grant
revoke all on function public.acquire_product_locks_on_opportunity() from public, anon, authenticated;
revoke all on function public.acquire_product_locks_on_opportunity_products() from public, anon, authenticated;

comment on function public.acquire_product_exclusion_lock(uuid) is
  'Adquire advisory lock transacional por produto para coordenação com delete_product_if_unlinked. '
  'Camada de coordenação apenas (não é garantia única); integridade final depende de FK RESTRICT + EXISTS + revalidação.';

commit;
