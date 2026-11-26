-- ETAPA 28.6 (preparação): triggers de advisory lock para 5 tabelas com lacunas críticas de concorrência.
-- NÃO executa automaticamente; revisar e aplicar manualmente no Supabase local quando autorizado.
-- Objetivo: fechar janelas TOCTOU em tabelas sem FK RESTRICT e sem lock de escrita.
-- Reutiliza acquire_product_exclusion_lock(uuid) da migration 202611180003.
begin;

-- 1. Função auxiliar: extrai product_id de NEW e adquire lock se presente.
--    Usada pelos triggers das 5 tabelas com lacunas críticas.
create or replace function public.acquire_product_lock_if_referenced()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_product_id uuid;
begin
  -- proposal_items: NEW.product_id
  if tg_table_name = 'proposal_items' then
    v_product_id := new.product_id;
  -- leads: NEW.interest_product_id
  elsif tg_table_name = 'leads' then
    v_product_id := new.interest_product_id;
  -- closed_sales: NEW.commercial_snapshot->>'primary_product_id'
  elsif tg_table_name = 'closed_sales' then
    if new.commercial_snapshot ? 'primary_product_id' then
      v_product_id := (new.commercial_snapshot->>'primary_product_id')::uuid;
    end if;
  -- closed_sale_events: NEW.commercial_snapshot->>'primary_product_id'
  elsif tg_table_name = 'closed_sale_events' then
    if new.commercial_snapshot ? 'primary_product_id' then
      v_product_id := (new.commercial_snapshot->>'primary_product_id')::uuid;
    end if;
  -- opportunity_events: NEW.old_value->>'product_id' ou NEW.new_value->>'product_id'
  elsif tg_table_name = 'opportunity_events' then
    if new.old_value ? 'product_id' then
      v_product_id := (new.old_value->>'product_id')::uuid;
    end if;
    if v_product_id is null and new.new_value ? 'product_id' then
      v_product_id := (new.new_value->>'product_id')::uuid;
    end if;
  end if;

  if v_product_id is not null then
    perform public.acquire_product_exclusion_lock(v_product_id);
  end if;

  return new;
end;
$$;

revoke all on function public.acquire_product_lock_if_referenced() from public, anon, authenticated;

-- 2. Triggers BEFORE nas 5 tabelas com lacunas críticas

-- proposal_items: INSERT/UPDATE de product_id (FK SET NULL - não bloqueia)
drop trigger if exists proposal_items_product_lock_before on public.proposal_items;
create trigger proposal_items_product_lock_before
  before insert or update of product_id on public.proposal_items
  for each row execute function public.acquire_product_lock_if_referenced();

-- leads: UPDATE de interest_product_id (FK SET NULL - não bloqueia)
drop trigger if exists leads_product_lock_before on public.leads;
create trigger leads_product_lock_before
  before update of interest_product_id on public.leads
  for each row execute function public.acquire_product_lock_if_referenced();

-- closed_sales: UPDATE de commercial_snapshot (JSONB - sem FK)
drop trigger if exists closed_sales_product_lock_before on public.closed_sales;
create trigger closed_sales_product_lock_before
  before update of commercial_snapshot on public.closed_sales
  for each row execute function public.acquire_product_lock_if_referenced();

-- closed_sale_events: INSERT/UPDATE de commercial_snapshot (JSONB - sem FK)
drop trigger if exists closed_sale_events_product_lock_before on public.closed_sale_events;
create trigger closed_sale_events_product_lock_before
  before insert or update of commercial_snapshot on public.closed_sale_events
  for each row execute function public.acquire_product_lock_if_referenced();

-- opportunity_events: INSERT com product_id em old_value/new_value (JSONB - sem FK)
drop trigger if exists opportunity_events_product_lock_before on public.opportunity_events;
create trigger opportunity_events_product_lock_before
  before insert on public.opportunity_events
  for each row execute function public.acquire_product_lock_if_referenced();

comment on trigger proposal_items_product_lock_before on public.proposal_items is
  'Adquire advisory lock em product_id para prevenir TOCTOU com delete_product_if_unlinked (RPC).';
comment on trigger leads_product_lock_before on public.leads is
  'Adquire advisory lock em interest_product_id para prevenir TOCTOU com delete_product_if_unlinked (RPC).';
comment on trigger closed_sales_product_lock_before on public.closed_sales is
  'Adquire advisory lock em primary_product_id do snapshot para prevenir TOCTOU com delete_product_if_unlinked (RPC).';
comment on trigger closed_sale_events_product_lock_before on public.closed_sale_events is
  'Adquire advisory lock em primary_product_id do snapshot para prevenir TOCTOU com delete_product_if_unlinked (RPC).';
comment on trigger opportunity_events_product_lock_before on public.opportunity_events is
  'Adquire advisory lock em product_id dos old_value/new_value para prevenir TOCTOU com delete_product_if_unlinked (RPC).';

commit;
