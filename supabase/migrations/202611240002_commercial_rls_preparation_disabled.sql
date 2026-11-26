-- ETAPA 08.7A: prepara policies comerciais sem ativar acesso seller.
-- PREPARAÇÃO LOCAL SOMENTE: não execute sem autorização de homologação.
-- Cada policy seller depende de commercial_seller_access_enabled()=false.
-- A ativação deve ocorrer em migration posterior, após integração e testes RLS.
begin;

do $$
declare
  item record;
  found_count integer;
  expected_count integer;
begin
  if to_regprocedure('public.commercial_current_company_id()') is null
     or to_regprocedure('public.commercial_current_role()') is null
     or to_regprocedure('public.commercial_current_seller_id()') is null
     or to_regprocedure('public.commercial_is_admin()') is null
     or to_regprocedure('public.commercial_seller_access_enabled()') is null
     or to_regprocedure('public.commercial_customer_row_access(uuid,uuid,uuid,uuid,text)') is null
     or to_regprocedure('public.commercial_proposal_row_access(uuid,uuid,uuid)') is null then
    raise exception 'A migration de identidade comercial 202611240001 é pré-requisito.';
  end if;
  if to_regprocedure('public.search_crm_auth_users(text,uuid,uuid)') is null then
    raise exception 'RPC administrativa search_crm_auth_users ausente; revise a migration local de vendedores.';
  end if;
  if to_regclass('public.seller_active_products') is not null then
    raise exception 'A view public.seller_active_products já existe; revise-a manualmente em vez de substituí-la.';
  end if;

  -- Exige exatamente as policies conhecidas do modelo local. Policies extras
  -- permissivas combinam por OR e não podem ser deixadas sem revisão.
  for item in select * from (values
    ('people','crm_company_isolation'),('leads','crm_company_isolation'),
    ('customers','crm_company_isolation'),('sellers','crm_company_isolation'),
    ('products','crm_company_isolation'),('accountants','crm_company_isolation'),
    ('opportunities','crm_company_isolation'),('activities','crm_company_isolation'),
    ('opportunity_events','crm_company_isolation'),('proposals','crm_company_isolation'),
    ('proposal_versions','crm_company_isolation'),('proposal_items','crm_company_isolation'),
    ('proposal_links','crm_company_isolation'),('proposal_acceptances','crm_company_isolation'),
    ('customer_documents','crm_company_isolation'),('customer_contracts','crm_company_isolation'),
    ('customer_contract_status_history','crm_company_isolation'),('opportunity_products','crm_company_isolation'),
    ('closed_sales','crm_company_isolation'),('closed_sale_items','crm_company_isolation'),
    ('closed_sale_events','crm_company_isolation'),('commercial_goals','crm_company_isolation'),
    ('lead_prospecting_filters','crm_company_isolation'),
    ('customer_products','crm_admin_customer_products'),
    ('pipelines','crm_admin_only'),('pipeline_stages','crm_admin_only')
  ) as expected(tablename,policyname)
  loop
    if to_regclass(format('public.%I',item.tablename)) is null then
      raise exception 'Tabela public.% ausente; nenhuma policy foi alterada.', item.tablename;
    end if;
    select count(*) into found_count from pg_policies
     where schemaname='public' and tablename=item.tablename;
    if found_count <> 1 or not exists (
      select 1 from pg_policies where schemaname='public'
       and tablename=item.tablename and policyname=item.policyname
    ) then
      raise exception 'Policies de public.% diferem do conjunto local esperado; revise antes de substituir.', item.tablename;
    end if;
    if not exists (
      select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public' and c.relname=item.tablename and c.relrowsecurity
    ) then
      raise exception 'RLS não está habilitado em public.%; nenhuma policy foi alterada.', item.tablename;
    end if;
  end loop;

  for item in select * from (values
    ('people','company_id'),('leads','company_id'),('customers','company_id'),('sellers','company_id'),
    ('products','company_id'),('accountants','company_id'),('opportunities','company_id'),
    ('activities','company_id'),('opportunity_events','company_id'),('proposals','company_id'),
    ('proposal_versions','company_id'),('proposal_items','company_id'),('proposal_links','company_id'),
    ('proposal_acceptances','company_id'),('customer_documents','company_id'),
    ('customer_contracts','company_id'),('customer_contract_status_history','company_id'),
    ('opportunity_products','company_id'),('closed_sales','company_id'),('closed_sale_items','company_id'),
    ('closed_sale_events','company_id'),('commercial_goals','company_id'),
    ('lead_prospecting_filters','company_id'),('customer_products','company_id'),
    ('opportunities','seller_id'),('leads','seller_id'),('customers','seller_id'),
    ('customers','person_id'),('customers','status'),('opportunities','customer_id'),
    ('opportunities','lead_id'),('opportunities','person_id'),('opportunities','product_id'),
    ('opportunities','pipeline_id'),('opportunities','stage_id'),('leads','person_id'),
    ('activities','opportunity_id'),('activities','person_id'),
    ('opportunity_events','opportunity_id'),('proposal_versions','proposal_id'),
    ('proposal_items','version_id'),('proposal_items','product_id'),
    ('proposals','customer_id'),('proposals','opportunity_id'),
    ('closed_sales','opportunity_id'),('closed_sales','seller_id'),
    ('closed_sale_items','closed_sale_id'),('closed_sale_events','closed_sale_id'),
    ('closed_sale_events','seller_id'),('commercial_goals','goal_type'),
    ('commercial_goals','seller_id'),('pipelines','active'),('pipeline_stages','active'),
    ('pipeline_stages','pipeline_id'),('products','active'),('products','kind'),('products','name'),
    ('products','internal_code'),('products','commercial_category'),('products','description'),
    ('products','reference_price'),('products','default_installation_value'),
    ('products','default_monthly_value'),('products','billing_mode'),('products','standard_cost')
  ) as required(tablename,columnname)
  loop
    if not exists (select 1 from information_schema.columns where table_schema='public'
      and table_name=item.tablename and column_name=item.columnname) then
      raise exception 'Coluna public.%.% ausente; nenhuma policy foi alterada.', item.tablename,item.columnname;
    end if;
  end loop;

  if to_regclass('public.agenda_events') is null
     or to_regprocedure('public.has_agenda_permission(uuid,text)') is null then
    raise exception 'Agenda schema ou has_agenda_permission(uuid,text) ausente; revise antes de substituir policies.';
  end if;
  select count(*) into found_count from pg_policies
   where schemaname='public' and tablename='agenda_events';
  if found_count <> 4 or exists (
    select 1 from (values
      ('agenda_events_select','SELECT'),('agenda_events_insert','INSERT'),
      ('agenda_events_update','UPDATE'),('agenda_events_delete','DELETE')
    ) expected(policyname,cmd)
    where not exists (select 1 from pg_policies p where p.schemaname='public'
      and p.tablename='agenda_events' and p.policyname=expected.policyname and p.cmd=expected.cmd)
  ) then
    raise exception 'Policies da Agenda diferem das quatro policies conhecidas; revise manualmente antes de substituir.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='agenda_events' and column_name in ('company_id','assigned_user_id')
      group by table_name having count(*)=2) then
    raise exception 'Colunas de escopo da Agenda ausentes; nenhuma policy foi alterada.';
  end if;
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname='agenda_events' and c.relrowsecurity) then
    raise exception 'RLS da Agenda está desabilitado; nenhuma policy pode garantir o gate seller.';
  end if;
  if lower(pg_get_functiondef('public.has_agenda_permission(uuid,text)'::regprocedure))
       not like '%commercial_seller_access_enabled%'
     or lower(pg_get_functiondef('public.has_agenda_permission(uuid,text)'::regprocedure))
       not like '%commercial_current_seller_id%' then
    raise exception 'Agenda não está protegida pelo gate criado na migration 001; não substituir suas policies.';
  end if;
  if exists (select 1 from pg_policies p where p.schemaname='public'
      and p.tablename='agenda_events'
      and coalesce(p.qual,'')||' '||coalesce(p.with_check,'') not ilike '%has_agenda_permission%') then
    raise exception 'Uma policy da Agenda não delega à função protegida pela migration 001; revisão manual necessária.';
  end if;

  if to_regclass('storage.objects') is null then
    raise exception 'storage.objects ausente; a policy de arquivos privados não pode ser protegida.';
  end if;
  for item in select * from (values
    ('nexo_crm_private_files_company_read'),('nexo_crm_private_files_company_insert'),
    ('nexo_crm_private_files_company_update'),('nexo_crm_private_files_company_delete'),
    ('nexo_proposal_logo_public_read'),('nexo_proposal_logo_admin_insert'),
    ('nexo_proposal_logo_admin_update'),('nexo_proposal_logo_admin_delete')
  ) as expected(policyname)
  loop
    if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects'
      and policyname=item.policyname) then
      raise exception 'Policy storage.objects.% ausente; revise o estado do Storage antes de prosseguir.',item.policyname;
    end if;
  end loop;
  select count(*) into found_count from pg_policies
   where schemaname='storage' and tablename='objects';
  if found_count <> 8 then
    raise exception 'O conjunto de policies em storage.objects difere das 8 policies locais conhecidas; revise todas antes de continuar.';
  end if;
  if exists (
    select 1 from pg_policies p
     where p.schemaname='storage' and p.tablename='objects'
       and p.policyname like 'nexo_crm_private_files_%'
       and p.policyname not in ('nexo_crm_private_files_company_read','nexo_crm_private_files_company_insert',
         'nexo_crm_private_files_company_update','nexo_crm_private_files_company_delete')
  ) then
    raise exception 'Há policies adicionais de Storage para arquivos CRM; revise antes de substituí-las.';
  end if;

  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='active_closed_sales' and column_name='seller_id')
     or not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public' and c.relname='active_closed_sales'
         and coalesce(c.reloptions,'{}') @> array['security_invoker=true']) then
    raise exception 'active_closed_sales precisa expor seller_id e security_invoker=true; nenhuma policy foi alterada.';
  end if;
  if to_regprocedure('public.get_public_proposal(text)') is null
     or to_regprocedure('public.submit_public_proposal_acceptance(text,text,text)') is null then
    raise exception 'RPCs de proposta pública ausentes; revise a migration de tokens antes de continuar.';
  end if;
  select count(*) into expected_count from pg_proc p
    where p.oid in (to_regprocedure('public.get_public_proposal(text)'),
                    to_regprocedure('public.submit_public_proposal_acceptance(text,text,text)'))
      and p.prosecdef and p.proconfig @> array['search_path=pg_catalog'];
  if expected_count <> 2 then
    raise exception 'RPCs públicas não têm SECURITY DEFINER/search_path esperado; preserve o mecanismo e revise manualmente.';
  end if;
end $$;

-- Agenda: o papel seller só recebe leitura própria se o gate for habilitado
-- em migração futura; escrita continua exclusivamente administrativa.
create or replace function public.has_agenda_permission(
  p_company_id uuid,
  p_permission text
)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select case
    when auth.uid() is null or p_company_id is null
      or p_company_id <> public.commercial_current_company_id() then false
    when public.commercial_is_admin() then true
    when p_permission='agenda.view'
      and public.commercial_seller_access_enabled()
      and public.commercial_current_role()='seller'
      and public.commercial_current_seller_id() is not null then true
    else false
  end
$$;
revoke all on function public.has_agenda_permission(uuid,text) from public, anon;
grant execute on function public.has_agenda_permission(uuid,text) to authenticated;

drop policy agenda_events_select on public.agenda_events;
drop policy agenda_events_insert on public.agenda_events;
drop policy agenda_events_update on public.agenda_events;
drop policy agenda_events_delete on public.agenda_events;
create policy agenda_events_select on public.agenda_events for select to authenticated
  using (company_id=public.commercial_current_company_id() and (
    public.commercial_is_admin()
    or (public.commercial_seller_access_enabled()
      and public.commercial_current_role()='seller'
      and public.commercial_current_seller_id() is not null
      and assigned_user_id=auth.uid()
      and public.has_agenda_permission(company_id,'agenda.view'))
  ));
create policy agenda_events_insert on public.agenda_events for insert to authenticated
  with check (company_id=public.commercial_current_company_id() and public.commercial_is_admin());
create policy agenda_events_update on public.agenda_events for update to authenticated
  using (company_id=public.commercial_current_company_id() and public.commercial_is_admin())
  with check (company_id=public.commercial_current_company_id() and public.commercial_is_admin());
create policy agenda_events_delete on public.agenda_events for delete to authenticated
  using (company_id=public.commercial_current_company_id() and public.commercial_is_admin());

-- Substitui somente o conjunto exato validado acima. A policy admin continua
-- com a mesma empresa e o claim existente, acrescida da role empresarial.
do $$
declare item record;
begin
  for item in select * from (values
    ('people','crm_company_isolation'),('leads','crm_company_isolation'),
    ('customers','crm_company_isolation'),('sellers','crm_company_isolation'),
    ('products','crm_company_isolation'),('accountants','crm_company_isolation'),
    ('opportunities','crm_company_isolation'),('activities','crm_company_isolation'),
    ('opportunity_events','crm_company_isolation'),('proposals','crm_company_isolation'),
    ('proposal_versions','crm_company_isolation'),('proposal_items','crm_company_isolation'),
    ('proposal_links','crm_company_isolation'),('proposal_acceptances','crm_company_isolation'),
    ('customer_documents','crm_company_isolation'),('customer_contracts','crm_company_isolation'),
    ('customer_contract_status_history','crm_company_isolation'),('opportunity_products','crm_company_isolation'),
    ('closed_sales','crm_company_isolation'),('closed_sale_items','crm_company_isolation'),
    ('closed_sale_events','crm_company_isolation'),('commercial_goals','crm_company_isolation'),
    ('lead_prospecting_filters','crm_company_isolation'),('customer_products','crm_admin_customer_products')
  ) as expected(tablename,policyname)
  loop
    execute format('drop policy %I on public.%I',item.policyname,item.tablename);
    execute format(
      'create policy commercial_admin_all on public.%I for all to authenticated using (public.commercial_is_admin() and company_id=public.commercial_current_company_id()) with check (public.commercial_is_admin() and company_id=public.commercial_current_company_id())',
      item.tablename
    );
  end loop;
end $$;

-- Stages e pipelines são metadados globais do funil (sem company_id no schema).
drop policy crm_admin_only on public.pipelines;
drop policy crm_admin_only on public.pipeline_stages;
create policy commercial_admin_pipelines on public.pipelines for all to authenticated
  using (public.commercial_is_admin()) with check (public.commercial_is_admin());
create policy commercial_seller_read_active_pipelines on public.pipelines for select to authenticated
  using (public.commercial_seller_access_enabled() and public.commercial_current_role()='seller' and active);
create policy commercial_admin_pipeline_stages on public.pipeline_stages for all to authenticated
  using (public.commercial_is_admin()) with check (public.commercial_is_admin());
create policy commercial_seller_read_active_pipeline_stages on public.pipeline_stages for select to authenticated
  using (public.commercial_seller_access_enabled() and public.commercial_current_role()='seller' and active
    and pipeline_id='00000000-0000-0000-0000-000000000001'::uuid);

-- Seller consulta apenas campos comerciais ativos por esta projeção segura.
-- A view usa o owner para ler a tabela base, mas projeta allowlist explícita,
-- filtra empresa+seller resolvidos no banco e permanece vazia enquanto o gate=false.
create or replace view public.seller_active_products with (security_barrier=true) as
select p.id,p.company_id,p.kind,p.name,p.internal_code,p.commercial_category,p.description,
       p.reference_price,p.default_installation_value,p.default_monthly_value,p.billing_mode,p.active
  from public.products p
 where public.commercial_seller_access_enabled()
   and public.commercial_current_role()='seller'
   and public.commercial_current_seller_id() is not null
   and p.company_id=public.commercial_current_company_id()
   and p.active;
revoke all on public.seller_active_products from public,anon;
grant select on public.seller_active_products to authenticated;

-- SELECT por carteira; lead creation/edit permanece bloqueado até um fluxo
-- transacional seguro de pessoa+lead ser integrado no servidor.
create policy commercial_seller_read_leads on public.leads for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and seller_id=public.commercial_current_seller_id());

create policy commercial_seller_read_people on public.people for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and public.commercial_current_role()='seller' and (
      exists (select 1 from public.leads l where l.company_id=people.company_id
        and l.person_id=people.id and l.seller_id=public.commercial_current_seller_id())
      or exists (select 1 from public.opportunities o where o.company_id=people.company_id
        and o.person_id=people.id and o.seller_id=public.commercial_current_seller_id())
      or exists (select 1 from public.customers c where c.company_id=people.company_id
        and c.person_id=people.id and public.commercial_customer_row_access(c.company_id,c.id,c.person_id,c.seller_id,c.status))
    ));

create policy commercial_seller_read_customers on public.customers for select to authenticated
  using (public.commercial_customer_row_access(company_id,id,person_id,seller_id,status));

create policy commercial_seller_read_opportunities on public.opportunities for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and seller_id=public.commercial_current_seller_id());
create policy commercial_seller_insert_opportunities on public.opportunities for insert to authenticated
  with check (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and seller_id=public.commercial_current_seller_id()
    and pipeline_id='00000000-0000-0000-0000-000000000001'::uuid
    and status='open'
    and exists (select 1 from public.pipeline_stages st where st.id=stage_id and st.pipeline_id=pipeline_id and st.active)
    and (
      (lead_id is not null and customer_id is null and exists (select 1 from public.leads l
        where l.id=lead_id and l.company_id=opportunities.company_id and l.person_id=opportunities.person_id
          and l.seller_id=public.commercial_current_seller_id()))
      or (customer_id is not null and lead_id is null and exists (select 1 from public.customers c
        where c.id=customer_id and c.company_id=opportunities.company_id and c.person_id=opportunities.person_id
          and public.commercial_customer_row_access(c.company_id,c.id,c.person_id,c.seller_id,c.status)))
    )
    and (product_id is null or exists (select 1 from public.seller_active_products p where p.id=product_id and p.company_id=opportunities.company_id)));
create policy commercial_seller_update_opportunities on public.opportunities for update to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and seller_id=public.commercial_current_seller_id())
  with check (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and seller_id=public.commercial_current_seller_id()
    and pipeline_id='00000000-0000-0000-0000-000000000001'::uuid
    and exists (select 1 from public.pipeline_stages st where st.id=stage_id and st.pipeline_id=pipeline_id and st.active)
    and ((lead_id is not null and customer_id is null and exists (select 1 from public.leads l where l.id=lead_id and l.company_id=opportunities.company_id and l.person_id=opportunities.person_id and l.seller_id=public.commercial_current_seller_id()))
      or (customer_id is not null and lead_id is null and exists (select 1 from public.customers c where c.id=customer_id and c.company_id=opportunities.company_id and c.person_id=opportunities.person_id and public.commercial_customer_row_access(c.company_id,c.id,c.person_id,c.seller_id,c.status))))
    and (product_id is null or exists (select 1 from public.seller_active_products p where p.id=product_id and p.company_id=opportunities.company_id)));

create policy commercial_seller_read_activities on public.activities for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and opportunity_id is not null and exists (select 1 from public.opportunities o
      where o.id=activities.opportunity_id and o.company_id=activities.company_id
        and o.person_id is not distinct from activities.person_id
        and o.seller_id=public.commercial_current_seller_id()));
create policy commercial_seller_insert_activities on public.activities for insert to authenticated
  with check (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and opportunity_id is not null and exists (select 1 from public.opportunities o
      where o.id=activities.opportunity_id and o.company_id=activities.company_id
        and o.person_id is not distinct from activities.person_id
        and o.seller_id=public.commercial_current_seller_id()));

create policy commercial_seller_read_opportunity_events on public.opportunity_events for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and exists (select 1 from public.opportunities o where o.id=opportunity_events.opportunity_id
      and o.company_id=opportunity_events.company_id and o.seller_id=public.commercial_current_seller_id()));
-- Trigger-produced audit rows only; pg_trigger_depth blocks forged direct inserts.
create policy commercial_seller_trigger_insert_opportunity_events on public.opportunity_events for insert to authenticated
  with check (public.commercial_seller_access_enabled() and pg_catalog.pg_trigger_depth()>0
    and company_id=public.commercial_current_company_id()
    and exists (select 1 from public.opportunities o where o.id=opportunity_events.opportunity_id
      and o.company_id=opportunity_events.company_id and o.seller_id=public.commercial_current_seller_id()));

create policy commercial_seller_read_opportunity_products on public.opportunity_products for select to authenticated
  using (public.commercial_seller_access_enabled() and exists (select 1 from public.opportunities o
    where o.id=opportunity_products.opportunity_id and o.company_id=public.commercial_current_company_id()
      and o.seller_id=public.commercial_current_seller_id()));

-- Propostas sem oportunidade continuam administrativas. Seller recebe apenas
-- leitura e criação vinculadas a cliente autorizado + oportunidade própria.
create policy commercial_seller_read_proposals on public.proposals for select to authenticated
  using (public.commercial_proposal_row_access(company_id,customer_id,opportunity_id));
create policy commercial_seller_insert_proposals on public.proposals for insert to authenticated
  with check (public.commercial_proposal_row_access(company_id,customer_id,opportunity_id)
    and status='draft' and current_version is null);
create policy commercial_seller_read_proposal_versions on public.proposal_versions for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and exists (select 1 from public.proposals p where p.id=proposal_versions.proposal_id
      and p.company_id=proposal_versions.company_id
      and public.commercial_proposal_row_access(p.company_id,p.customer_id,p.opportunity_id)));
create policy commercial_seller_insert_proposal_versions on public.proposal_versions for insert to authenticated
  with check (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and exists (select 1 from public.proposals p where p.id=proposal_versions.proposal_id
      and p.company_id=proposal_versions.company_id
      and public.commercial_proposal_row_access(p.company_id,p.customer_id,p.opportunity_id)));
create policy commercial_seller_read_proposal_items on public.proposal_items for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and exists (select 1 from public.proposal_versions v join public.proposals p
      on p.id=v.proposal_id and p.company_id=v.company_id
      where v.id=proposal_items.version_id and v.company_id=proposal_items.company_id
        and public.commercial_proposal_row_access(p.company_id,p.customer_id,p.opportunity_id)));
create policy commercial_seller_insert_proposal_items on public.proposal_items for insert to authenticated
  with check (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and (product_id is null or exists (select 1 from public.seller_active_products sp
      where sp.id=proposal_items.product_id and sp.company_id=proposal_items.company_id))
    and exists (select 1 from public.proposal_versions v join public.proposals p
      on p.id=v.proposal_id and p.company_id=v.company_id
      where v.id=proposal_items.version_id and v.company_id=proposal_items.company_id
        and public.commercial_proposal_row_access(p.company_id,p.customer_id,p.opportunity_id)));

create policy commercial_seller_read_sales on public.closed_sales for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and exists (select 1 from public.opportunities o where o.id=closed_sales.opportunity_id
      and o.company_id=closed_sales.company_id and o.seller_id=public.commercial_current_seller_id()));
create policy commercial_seller_read_sale_items on public.closed_sale_items for select to authenticated
  using (public.commercial_seller_access_enabled() and exists (select 1 from public.closed_sales cs
    join public.opportunities o on o.id=cs.opportunity_id and o.company_id=cs.company_id
    where cs.id=closed_sale_items.closed_sale_id and cs.company_id=public.commercial_current_company_id()
      and o.seller_id=public.commercial_current_seller_id()));
create policy commercial_seller_read_sale_events on public.closed_sale_events for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and seller_id=public.commercial_current_seller_id()
    and exists (select 1 from public.closed_sales cs join public.opportunities o
      on o.id=cs.opportunity_id and o.company_id=cs.company_id
      where cs.id=closed_sale_events.closed_sale_id and cs.company_id=closed_sale_events.company_id
        and o.seller_id=public.commercial_current_seller_id()));
create policy commercial_seller_read_own_goals on public.commercial_goals for select to authenticated
  using (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and goal_type='seller' and seller_id=public.commercial_current_seller_id());

-- Storage da Agenda e ficheiros contratuais mantém bloqueio administrativo.
drop policy nexo_crm_private_files_company_read on storage.objects;
drop policy nexo_crm_private_files_company_insert on storage.objects;
drop policy nexo_crm_private_files_company_update on storage.objects;
drop policy nexo_crm_private_files_company_delete on storage.objects;
create policy nexo_crm_private_files_admin_read on storage.objects for select to authenticated
  using (bucket_id='nexo-crm-private' and public.commercial_is_admin()
    and exists (select 1 from public.customers c where c.id::text=split_part(name,'/',1)
      and c.company_id=public.commercial_current_company_id()));
create policy nexo_crm_private_files_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id='nexo-crm-private' and public.commercial_is_admin()
    and exists (select 1 from public.customers c where c.id::text=split_part(name,'/',1)
      and c.company_id=public.commercial_current_company_id()));
create policy nexo_crm_private_files_admin_update on storage.objects for update to authenticated
  using (bucket_id='nexo-crm-private' and public.commercial_is_admin()
    and exists (select 1 from public.customers c where c.id::text=split_part(name,'/',1)
      and c.company_id=public.commercial_current_company_id()))
  with check (bucket_id='nexo-crm-private' and public.commercial_is_admin()
    and exists (select 1 from public.customers c where c.id::text=split_part(name,'/',1)
      and c.company_id=public.commercial_current_company_id()));
create policy nexo_crm_private_files_admin_delete on storage.objects for delete to authenticated
  using (bucket_id='nexo-crm-private' and public.commercial_is_admin()
    and exists (select 1 from public.customers c where c.id::text=split_part(name,'/',1)
      and c.company_id=public.commercial_current_company_id()));

-- Logo público continua legível pelo mecanismo público atual; gravação continua admin.
drop policy nexo_proposal_logo_admin_insert on storage.objects;
drop policy nexo_proposal_logo_admin_update on storage.objects;
drop policy nexo_proposal_logo_admin_delete on storage.objects;
create policy nexo_proposal_logo_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id='nexo-proposal-assets' and (storage.foldername(name))[1]='logos'
    and (storage.foldername(name))[2]=public.commercial_current_company_id()::text and public.commercial_is_admin());
create policy nexo_proposal_logo_admin_update on storage.objects for update to authenticated
  using (bucket_id='nexo-proposal-assets' and (storage.foldername(name))[1]='logos'
    and (storage.foldername(name))[2]=public.commercial_current_company_id()::text and public.commercial_is_admin())
  with check (bucket_id='nexo-proposal-assets' and (storage.foldername(name))[1]='logos'
    and (storage.foldername(name))[2]=public.commercial_current_company_id()::text and public.commercial_is_admin());
create policy nexo_proposal_logo_admin_delete on storage.objects for delete to authenticated
  using (bucket_id='nexo-proposal-assets' and (storage.foldername(name))[1]='logos'
    and (storage.foldername(name))[2]=public.commercial_current_company_id()::text and public.commercial_is_admin());

-- RPC que pesquisa usuários é SECURITY DEFINER; atualiza a validação de claim
-- isolada para exigir também papel empresarial owner/admin.
create or replace function public.search_crm_auth_users(
  p_search text,
  p_current_seller_id uuid default null,
  p_include_user_id uuid default null
)
returns table(user_id uuid, display_name text, email text)
language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare
  query_text text := btrim(coalesce(p_search,''));
  v_company_id uuid := public.commercial_current_company_id();
begin
  if not coalesce(public.commercial_is_admin(),false) or v_company_id is null then
    raise exception 'Acesso negado.' using errcode='42501';
  end if;
  if p_current_seller_id is not null and not exists (
    select 1 from public.sellers s where s.id=p_current_seller_id
      and s.company_id=v_company_id and s.active
  ) then raise exception 'Vendedor não encontrado.' using errcode='22023'; end if;
  if p_include_user_id is not null and (p_current_seller_id is null or not exists (
    select 1 from public.sellers s where s.id=p_current_seller_id and s.user_id=p_include_user_id
      and s.company_id=v_company_id and s.active
  )) then raise exception 'Usuário não pertence ao vendedor selecionado.' using errcode='42501'; end if;
  return query
    select u.id,
      coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),nullif(btrim(u.raw_user_meta_data->>'name'),''),
        nullif(btrim(u.raw_user_meta_data->>'display_name'),''),nullif(split_part(coalesce(u.email,''),'@',1),''),'Usuário sem nome'),
      u.email::text
    from auth.users u
   where ((p_include_user_id is not null and u.id=p_include_user_id)
       or (length(query_text)>=2 and (coalesce(u.email,'') ilike '%'||query_text||'%'
         or coalesce(u.raw_user_meta_data->>'full_name','') ilike '%'||query_text||'%'
         or coalesce(u.raw_user_meta_data->>'name','') ilike '%'||query_text||'%'
         or coalesce(u.raw_user_meta_data->>'display_name','') ilike '%'||query_text||'%')))
     and not exists (select 1 from public.crm_company_members m
       where m.user_id=u.id and m.company_id<>v_company_id)
     and not exists (select 1 from public.crm_company_members m
       where m.user_id=u.id and not m.active)
     and not exists (select 1 from public.sellers s where s.user_id=u.id
       and s.company_id<>v_company_id)
     and not exists (select 1 from public.sellers s where s.user_id=u.id
       and s.company_id=v_company_id
       and (p_current_seller_id is null or s.id<>p_current_seller_id))
   order by 2,3 limit 30;
end
$$;
revoke all on function public.search_crm_auth_users(text,uuid,uuid) from public,anon;
grant execute on function public.search_crm_auth_users(text,uuid,uuid) to authenticated;

commit;
