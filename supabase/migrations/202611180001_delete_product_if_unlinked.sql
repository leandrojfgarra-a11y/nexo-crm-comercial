-- ETAPA 24F/24H (preparação): exclusão segura e definitiva de produto/serviço sem vínculos.
-- NÃO executa automaticamente; revisar e aplicar manualmente no Supabase quando autorizado.
-- Regra: excluir somente quando não houver NENHUM vínculo comercial/histórico conhecido
-- (FKs, inclusive SET NULL, snapshots relacionais e referências históricas JSONB válidas).
-- Verificação e exclusão na mesma transação/função. Não apaga relacionados, sem CASCADE.
begin;

-- Contexto/segurança: exige isolamento multiempresa já aplicado (company_id, RLS/tenant helpers).
do $$
begin
  if to_regclass('public.products') is null then
    raise exception 'Tabela public.products ausente.';
  end if;
  if to_regclass('public.crm_company_members') is null or to_regclass('public.crm_companies') is null then
    raise exception 'Estrutura de empresas/isolamento ausente; aplique as migrations de tenant antes desta.';
  end if;
  if to_regprocedure('public.is_crm_admin()') is null then
    raise exception 'Função public.is_crm_admin() ausente.';
  end if;
  if to_regprocedure('public.current_crm_company_id()') is null then
    raise exception 'Função public.current_crm_company_id() ausente.';
  end if;
  -- Tabelas nucleares consultadas sem guard: exigidas para evitar bloqueio/execução inconsistente.
  if to_regclass('public.proposal_items') is null then
    raise exception 'Tabela public.proposal_items ausente.';
  end if;
  if to_regclass('public.leads') is null then
    raise exception 'Tabela public.leads ausente.';
  end if;
  if to_regclass('public.opportunities') is null then
    raise exception 'Tabela public.opportunities ausente.';
  end if;
end $$;

create or replace function public.delete_product_if_unlinked(p_product_id uuid)
returns table (
  ok boolean,
  code text,
  message text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_company_id uuid;
  v_deleted_id uuid;
  v_link_kind text;
begin
  -- Permissão administrativa obrigatória (além da RLS das tabelas envolvidas).
  if not public.is_crm_admin() then
    return query select false, 'forbidden'::text, 'Acesso administrativo obrigatório.'::text;
    return;
  end if;

  if p_product_id is null then
    return query select false, 'invalid'::text, 'Identificador do produto inválido.'::text;
    return;
  end if;

  -- Empresa do usuário autenticado (nunca confiar em valor vindo do cliente).
  v_company_id := public.current_crm_company_id();
  if v_company_id is null then
    return query select false, 'tenant_missing'::text, 'Empresa ativa não identificada para o usuário atual.'::text;
    return;
  end if;

  -- Adquirir advisory lock transacional por produto para coordenação com writers
  -- (ETAPA 24M.2). Lock liberado automaticamente no commit/rollback.
  perform public.acquire_product_exclusion_lock(p_product_id);

  -- Revalidar existência do produto após adquirir o lock: um writer que aguardava o lock
  -- pode ter sido bloqueado enquanto a exclusão (ou outro caminho) processava o produto.
  if not exists (select 1 from public.products where id = p_product_id and company_id = v_company_id) then
    return query select false, 'not_found'::text, 'Produto ou serviço não encontrado nesta empresa.'::text;
    return;
  end if;

  /*
    Estratégia de concorrência/atomicidade (ETAPA 24H/24L/24M.2):
    - A função roda em uma única transação. SECURITY INVOKER + RLS/tenant preservados.
    - Advisory lock (pg_advisory_xact_lock) coordena RPC com writers que gravam referências de produto
      (oportunidades, opportunity_products, fechamento de vendas, ajuste de comissão) via triggers BEFORE.
      Lock é transacional (liberado no commit/rollback) e adquirido antes de FOR UPDATE.
    - FOR UPDATE na linha do produto (escopo company_id) serializa operações concorrentes sobre o mesmo
      produto e conflita com verificações de FK de inserts/updates que referenciam essa linha.
    - NOT EXISTS e a revalidação no DELETE NÃO são garantia completa de serialização contra inserções
      concorrentes em todos os cenários (janelas TOCTOU possíveis conforme isolamento/snapshot/ordem de commits),
      especialmente para referências sem coordenação por FK/lock.
    - R1 (closed_sale_items.product_id_snapshot): FOR UPDATE isolado NÃO é garantia. A proteção efetiva depende
      da migration 202611180002 (FK product_id_snapshot -> products(id) ON DELETE RESTRICT, após precheck de
      órfãos/compatibilidade), fazendo escritores de itens fechados participarem do protocolo de lock/validação
      de FK. Sem a FK aplicada, permanece janela de concorrência para esse snapshot relacional.
    - R2 (histórico JSONB): referências válidas conhecidas (primary_product_id/product_id em campos específicos)
      são bloqueadas por EXISTS direcionados; criação concorrente de snapshots JSONB sem FK/lock coordenado não é
      plenamente serializada por esta RPC. Com advisory locks (003), writers que participam dos triggers BEFORE
      são coordenados com a RPC. Escritores externos desconhecidos que gravem referência sem adquirir o lock
      não são protegidos (risco residual de cobertura).
    - FKs RESTRICT permanecem como salvaguarda final: foreign_key_violation é tratada como bloqueio.
    - FKs SET NULL (proposal_items, leads.interest_product_id, opportunities.product_id): bloqueio explícito por
      EXISTS preserva referências históricas; a prevenção de criação concorrente depende do comportamento de
      lock/validação de FK do banco contra a linha FOR UPDATE do produto (não assumida como absoluta sem evidência).
      Com advisory locks (003), writers que participam dos triggers BEFORE são coordenados.
    - Coerência de tenant: produto localizado/travado por (id, company_id) e verificações filtradas por company_id
      (histórico por empresa da venda). O DELETE reavalia todos os vínculos conhecidos no próprio comando. Não há
      CASCADE e nenhum registro relacionado é apagado/alterado. Sem DELETE direto alternativo.
    - Colisões de advisory lock: chave de 64 bits (derivada do UUID), probabilidade ~1/2^64 (negligível).
      Namespace derivado do UUID do produto evita colisão com outros usuários de advisory locks.
  */

  perform 1
    from public.products p
   where p.id = p_product_id
     and p.company_id = v_company_id
   for update;

  if not found then
    return query select false, 'not_found'::text, 'Produto ou serviço não encontrado nesta empresa.'::text;
    return;
  end if;

  -- Identifica motivo de bloqueio (mensagem clara, sem detalhe interno sensível).
  -- Checagens direcionadas a chaves conhecidas para evitar falsos positivos em JSONB.
  v_link_kind := null;
  if exists (select 1 from public.proposal_items pi where pi.product_id = p_product_id and pi.company_id = v_company_id) then
    v_link_kind := 'propostas';
  elsif exists (select 1 from public.leads l where l.interest_product_id = p_product_id and l.company_id = v_company_id) then
    v_link_kind := 'leads/interesses';
  elsif exists (select 1 from public.opportunities o where o.product_id = p_product_id and o.company_id = v_company_id) then
    v_link_kind := 'oportunidades';
  elsif to_regclass('public.opportunity_products') is not null and exists (
    select 1 from public.opportunity_products op where op.product_id = p_product_id and op.company_id = v_company_id
  ) then
    v_link_kind := 'produtos adicionais de oportunidades';
  elsif to_regclass('public.commercial_goals') is not null and exists (
    select 1 from public.commercial_goals cg where cg.product_id = p_product_id and cg.company_id = v_company_id
  ) then
    v_link_kind := 'metas comerciais';
  elsif to_regclass('public.customer_products') is not null and exists (
    select 1 from public.customer_products cp where cp.product_id = p_product_id and cp.company_id = v_company_id
  ) then
    v_link_kind := 'produtos contratados por clientes';
  elsif to_regclass('public.closed_sale_items') is not null and to_regclass('public.closed_sales') is not null and exists (
    select 1
      from public.closed_sale_items csi
      join public.closed_sales cs on cs.id = csi.closed_sale_id
     where csi.product_id_snapshot = p_product_id
       and cs.company_id = v_company_id
  ) then
    v_link_kind := 'vendas fechadas (histórico)';
  elsif to_regclass('public.closed_sales') is not null and exists (
    select 1
      from public.closed_sales cs
     where cs.company_id = v_company_id
       and cs.commercial_snapshot->>'primary_product_id' = p_product_id::text
  ) then
    v_link_kind := 'vendas fechadas (snapshot comercial)';
  elsif to_regclass('public.closed_sale_events') is not null and exists (
    select 1
      from public.closed_sale_events cse
     where cse.company_id = v_company_id
       and cse.commercial_snapshot->>'primary_product_id' = p_product_id::text
  ) then
    v_link_kind := 'eventos de vendas fechadas (snapshot)';
  elsif to_regclass('public.opportunity_events') is not null and exists (
    select 1
      from public.opportunity_events oe
     where oe.company_id = v_company_id
       and (
         oe.old_value->>'product_id' = p_product_id::text
         or oe.new_value->>'product_id' = p_product_id::text
       )
  ) then
    v_link_kind := 'histórico de oportunidades';
  end if;

  if v_link_kind is not null then
    return query select false, 'linked'::text, ('Não é possível excluir: o item possui vínculo(s) em ' || v_link_kind || '. Utilize Inativar.')::text;
    return;
  end if;

  -- Exclusão definitiva com revalidação atômica de todos os vínculos conhecidos no próprio DELETE.
  delete from public.products p
   where p.id = p_product_id
     and p.company_id = v_company_id
     and not exists (select 1 from public.proposal_items pi where pi.product_id = p_product_id and pi.company_id = v_company_id)
     and not exists (select 1 from public.leads l where l.interest_product_id = p_product_id and l.company_id = v_company_id)
     and not exists (select 1 from public.opportunities o where o.product_id = p_product_id and o.company_id = v_company_id)
     and (to_regclass('public.opportunity_products') is null or not exists (
           select 1 from public.opportunity_products op where op.product_id = p_product_id and op.company_id = v_company_id))
     and (to_regclass('public.commercial_goals') is null or not exists (
           select 1 from public.commercial_goals cg where cg.product_id = p_product_id and cg.company_id = v_company_id))
     and (to_regclass('public.customer_products') is null or not exists (
           select 1 from public.customer_products cp where cp.product_id = p_product_id and cp.company_id = v_company_id))
     and (to_regclass('public.closed_sale_items') is null or to_regclass('public.closed_sales') is null or not exists (
           select 1 from public.closed_sale_items csi
           join public.closed_sales cs on cs.id = csi.closed_sale_id
           where csi.product_id_snapshot = p_product_id and cs.company_id = v_company_id))
     and (to_regclass('public.closed_sales') is null or not exists (
           select 1 from public.closed_sales cs
            where cs.company_id = v_company_id
              and cs.commercial_snapshot->>'primary_product_id' = p_product_id::text))
     and (to_regclass('public.closed_sale_events') is null or not exists (
           select 1 from public.closed_sale_events cse
            where cse.company_id = v_company_id
              and cse.commercial_snapshot->>'primary_product_id' = p_product_id::text))
     and (to_regclass('public.opportunity_events') is null or not exists (
           select 1 from public.opportunity_events oe
            where oe.company_id = v_company_id
              and (oe.old_value->>'product_id' = p_product_id::text
                   or oe.new_value->>'product_id' = p_product_id::text)))
  returning p.id into v_deleted_id;

  if v_deleted_id is null then
    -- Produto existe/estava travado, mas condição falhou (vínculo concorrente detectado na revalidação) ou estado mudou.
    if exists (select 1 from public.products p where p.id = p_product_id and p.company_id = v_company_id) then
      return query select false, 'linked'::text, 'Não é possível excluir: o item possui vínculos e não pode ser removido. Utilize Inativar.'::text;
    end if;
    return query select false, 'not_found'::text, 'Produto ou serviço não encontrado ou já removido.'::text;
    return;
  end if;

  return query select true, 'deleted'::text, 'Produto/serviço excluído definitivamente.'::text;

exception
  when foreign_key_violation then
    -- Salvaguarda: vínculo concorrente em FK RESTRICT (ou estado não previsto), bloqueia sem expor detalhe interno.
    return query select false, 'linked'::text, 'Não é possível excluir: o item possui vínculos e não pode ser removido. Utilize Inativar.'::text;
  when insufficient_privilege then
    return query select false, 'forbidden'::text, 'Permissão insuficiente para concluir a operação.'::text;
  when others then
    -- Não expor detalhes internos/SQLSTATE ao cliente.
    return query select false, 'error'::text, 'Não foi possível concluir a exclusão no momento.'::text;
end;
$$;

comment on function public.delete_product_if_unlinked(uuid) is
  'Exclui produto/serviço apenas se não houver vínculos comerciais/históricos conhecidos na empresa atual (RPC transacional; requer tenant/RLS; depende de 202611180002 para R1 e 202611180003 para coordenação de advisory locks).';

revoke all on function public.delete_product_if_unlinked(uuid) from public, anon;
grant execute on function public.delete_product_if_unlinked(uuid) to authenticated;

commit;
