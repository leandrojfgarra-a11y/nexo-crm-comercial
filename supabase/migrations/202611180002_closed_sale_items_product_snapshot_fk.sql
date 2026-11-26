-- ETAPA 24H/24L (preparação): endurece integridade de referência histórica para exclusão segura de produtos.
-- NÃO executa automaticamente; revisar e aplicar manualmente no Supabase quando autorizado.
-- Objetivo (R1): fechar janela de concorrência de closed_sale_items.product_id_snapshot (sem FK) adicionando
-- FK ON DELETE RESTRICT, após pré-validação de órfãos e verificações de compatibilidade. Não altera fluxo de fechamento de vendas.
begin;

do $$
declare
  v_orphans bigint := 0;
  v_equivalent_name text := null;
  v_has_conflicting_equivalent boolean := false;
  v_products_id_type text;
  v_products_id_nullable text;
  v_snapshot_type text;
  v_snapshot_nullable text;
begin
  if to_regclass('public.products') is null then
    raise exception 'Tabela public.products ausente.';
  end if;
  if to_regclass('public.closed_sale_items') is null then
    raise exception 'Tabela public.closed_sale_items ausente; esta migration exige histórico de vendas fechado (migration 202610310009/isolamento).';
  end if;

  -- Compatibilidade de colunas: tipos e nulabilidade devem suportar FK para products(id).
  select c.data_type, c.is_nullable
    into v_products_id_type, v_products_id_nullable
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'products' and c.column_name = 'id';

  select c.data_type, c.is_nullable
    into v_snapshot_type, v_snapshot_nullable
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'closed_sale_items' and c.column_name = 'product_id_snapshot';

  if v_products_id_type is null or v_snapshot_type is null then
    raise exception 'Colunas exigidas ausentes: products.id e/ou closed_sale_items.product_id_snapshot.';
  end if;
  if v_products_id_type <> 'uuid' or v_snapshot_type <> 'uuid' then
    raise exception 'Tipos incompatíveis para FK: products.id=% , closed_sale_items.product_id_snapshot=% (esperado uuid).', v_products_id_type, v_snapshot_type;
  end if;
  if v_products_id_nullable = 'YES' then
    raise exception 'Coluna products.id permite NULL; incompatível com referência de integridade esperada.';
  end if;
  -- Política para product_id_snapshot nulo: schema esperado NOT NULL. Se houver NULLs, tratar como inconsistência
  -- bloqueante (órfão de referência) antes de criar FK; não criar constraint sobre estado inválido.
  if v_snapshot_nullable = 'YES' then
    raise exception 'Coluna closed_sale_items.product_id_snapshot permite NULL; política de integridade exige NOT NULL e ausência de referências nulas/órfãs antes da FK.';
  end if;

  -- Pré-validação obrigatória: não criar FK se houver snapshots nulos (defensivo) ou órfãos.
  select count(*) into v_orphans
    from public.closed_sale_items csi
   where csi.product_id_snapshot is null
      or not exists (select 1 from public.products p where p.id = csi.product_id_snapshot);

  if v_orphans > 0 then
    raise exception 'Existem % registro(s) em closed_sale_items com product_id_snapshot nulo ou sem produto correspondente. Reconcile os órfãos antes de aplicar a FK de integridade.', v_orphans;
  end if;

  -- Detecta FK equivalente (mesma coluna -> products.id), mesmo com nome diferente.
  select con.conname into v_equivalent_name
    from pg_constraint con
   where con.conrelid = 'public.closed_sale_items'::regclass
     and con.confrelid = 'public.products'::regclass
     and con.contype = 'f'
     and con.confdeltype = 'r'
     and array_length(con.conkey, 1) = 1
     and array_length(con.confkey, 1) = 1
     and (select a.attname from pg_attribute a where a.attrelid = con.conrelid and a.attnum = con.conkey[1]) = 'product_id_snapshot'
     and (select a.attname from pg_attribute a where a.attrelid = con.confrelid and a.attnum = con.confkey[1]) = 'id'
   limit 1;

  select exists (
    select 1
      from pg_constraint con
     where con.conrelid = 'public.closed_sale_items'::regclass
       and con.confrelid = 'public.products'::regclass
       and con.contype = 'f'
       and array_length(con.conkey, 1) = 1
       and array_length(con.confkey, 1) = 1
       and (select a.attname from pg_attribute a where a.attrelid = con.conrelid and a.attnum = con.conkey[1]) = 'product_id_snapshot'
       and (select a.attname from pg_attribute a where a.attrelid = con.confrelid and a.attnum = con.confkey[1]) = 'id'
       and con.confdeltype <> 'r'
  ) into v_has_conflicting_equivalent;

  if v_has_conflicting_equivalent then
    raise exception 'Já existe FK de closed_sale_items.product_id_snapshot para products(id) com regra ON DELETE diferente de RESTRICT. Revisão manual necessária antes de prosseguir.';
  end if;

  -- Não considerar válida apenas pelo nome: só cria se não houver FK equivalente RESTRICT (qualquer nome).
  if v_equivalent_name is null then
    alter table public.closed_sale_items
      add constraint closed_sale_items_product_snapshot_fkey
      foreign key (product_id_snapshot)
      references public.products(id)
      on delete restrict;
    v_equivalent_name := 'closed_sale_items_product_snapshot_fkey';
  end if;

  execute format(
    'comment on constraint %I on public.closed_sale_items is %L',
    v_equivalent_name,
    'Impede exclusão de produto referenciado por snapshot histórico e fecha TOCTOU de concorrência (R1) em coordenação com a RPC delete_product_if_unlinked/FOR UPDATE.'
  );
end $$;

commit;
