-- Seller operations are enabled only by the existing, separately controlled
-- commercial_seller_access_enabled() gate. This migration never changes it.
begin;

do $$
declare item record; v_object text;
begin
  if to_regprocedure('public.commercial_current_company_id()') is null
     or to_regprocedure('public.commercial_current_role()') is null
     or to_regprocedure('public.commercial_current_seller_id()') is null
     or to_regprocedure('public.commercial_seller_access_enabled()') is null
     or to_regprocedure('public.commercial_customer_row_access(uuid,uuid,uuid,uuid,text)') is null
     or to_regprocedure('public.commercial_proposal_row_access(uuid,uuid,uuid)') is null then
    raise exception 'Migrations comerciais 001 e 002 são pré-requisitos.';
  end if;
  if public.commercial_seller_access_enabled() then
    raise exception 'A migration 003 deve ser preparada com o gate comercial fechado.';
  end if;
  foreach v_object in array array[
    'public.crm_company_members','public.crm_companies','public.sellers','public.people','public.leads',
    'public.customers','public.activities','public.products','public.seller_active_products',
    'public.pipelines','public.pipeline_stages','public.opportunities','public.proposals',
    'public.proposal_versions','public.proposal_items','public.proposal_acceptances',
    'public.active_closed_sales','public.closed_sales','storage.objects'
  ] loop
    if to_regclass(v_object) is null then raise exception 'Dependência ausente: %.', v_object; end if;
  end loop;
  for item in select * from (values
    ('people','company_id'),('people','opened_at'),('people','business_activity'),('people','primary_cnae'),
    ('leads','company_id'),('leads','seller_id'),('leads','converted_at'),('leads','interest_product_id'),('leads','notes'),
    ('customers','company_id'),('customers','seller_id'),('customers','status'),
    ('sellers','user_id'),('sellers','installation_commission_percent'),('sellers','monthly_commission_percent'),
    ('sellers','monthly_commission_mode'),('sellers','monthly_commission_competencies'),
    ('activities','company_id'),('activities','person_id'),('activities','opportunity_id'),('activities','created_by'),
    ('opportunities','company_id'),('opportunities','person_id'),('opportunities','lead_id'),('opportunities','customer_id'),
    ('opportunities','seller_id'),('opportunities','pipeline_id'),('opportunities','stage_id'),('opportunities','status'),
    ('proposals','company_id'),('proposals','customer_id'),('proposals','opportunity_id'),('proposals','proposal_number'),
    ('proposals','current_version'),('proposal_versions','company_id'),('proposal_versions','monthly_total'),
    ('proposal_versions','brand_name'),('proposal_versions','first_billing_date'),
    ('proposal_items','company_id'),('proposal_items','installation_unit_price'),('proposal_items','monthly_line_total'),
    ('proposal_items','optional'),('proposal_acceptances','company_id'),
    ('commercial_goals','company_id'),('closed_sales','company_id'),('sellers','monthly_installation_goal_count')
  ) as required(table_name,column_name) loop
    if not exists(select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=item.table_name and c.column_name=item.column_name) then
      raise exception 'Dependência ausente: public.%.%.', item.table_name, item.column_name;
    end if;
  end loop;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='activities' and policyname='commercial_seller_insert_activities') then
    raise exception 'Policy de atividades seller da migration 002 ausente.';
  end if;
  if to_regprocedure('public.commercial_assert_seller_context()') is not null
     or to_regprocedure('public.commercial_seller_save_lead(uuid,jsonb,date,text,text,uuid,text)') is not null
     or to_regprocedure('public.commercial_seller_convert_lead(uuid)') is not null
     or to_regprocedure('public.commercial_seller_start_negotiation(uuid)') is not null
     or to_regprocedure('public.commercial_seller_save_proposal(uuid,uuid,uuid,jsonb)') is not null then
    raise exception 'Uma RPC da migration 003 já existe; revise-a manualmente.';
  end if;
  if exists(select 1 from pg_policies where schemaname='public' and tablename='activities'
    and policyname in ('commercial_seller_read_related_activities','commercial_seller_insert_related_activities')) then
    raise exception 'Uma policy de atividades da migration 003 já existe; revise-a manualmente.';
  end if;
  if to_regclass('public.seller_commercial_commission_rules') is not null then
    raise exception 'A projeção de comissão já existe; revise-a manualmente.';
  end if;
end $$;

-- Permite histórico pessoal de lead/cliente e mantém atividades de oportunidade
-- estritamente vinculadas ao vendedor responsável. Cliente compartilhado por
-- oportunidade não concede leitura do histórico genérico da outra carteira.
create policy commercial_seller_read_related_activities on public.activities for select to authenticated
  using (public.commercial_seller_access_enabled()
    and company_id=public.commercial_current_company_id()
    and ((opportunity_id is not null and exists (
      select 1 from public.opportunities o where o.id=activities.opportunity_id
        and o.company_id=activities.company_id and o.person_id is not distinct from activities.person_id
        and o.seller_id=public.commercial_current_seller_id()))
      or (opportunity_id is null and person_id is not null and (
        exists (select 1 from public.leads l where l.company_id=activities.company_id
          and l.person_id=activities.person_id and l.seller_id=public.commercial_current_seller_id())
        or exists (select 1 from public.customers c where c.company_id=activities.company_id
          and c.person_id=activities.person_id and c.seller_id=public.commercial_current_seller_id() and c.status='active')
      ))));

drop policy commercial_seller_insert_activities on public.activities;
create policy commercial_seller_insert_related_activities on public.activities for insert to authenticated
  with check (public.commercial_seller_access_enabled()
    and company_id=public.commercial_current_company_id()
    and created_by=auth.uid()
    and ((opportunity_id is not null and exists (
      select 1 from public.opportunities o where o.id=activities.opportunity_id
        and o.company_id=activities.company_id and o.person_id is not distinct from activities.person_id
        and o.seller_id=public.commercial_current_seller_id() and o.status='open'))
      or (opportunity_id is null and person_id is not null and (
        exists (select 1 from public.leads l where l.company_id=activities.company_id
          and l.person_id=activities.person_id and l.seller_id=public.commercial_current_seller_id()
          and l.status<>'converted')
        or exists (select 1 from public.customers c where c.company_id=activities.company_id
          and c.person_id=activities.person_id and c.seller_id=public.commercial_current_seller_id() and c.status='active')
      ))));

create or replace function public.commercial_assert_seller_context()
returns table(company_id uuid,seller_id uuid)
language plpgsql stable security definer
set search_path=pg_catalog
as $$
begin
  if auth.uid() is null
     or public.commercial_current_role() is distinct from 'seller'
     or not public.commercial_seller_access_enabled() then
    raise exception 'Acesso comercial de vendedor indisponível.' using errcode='42501';
  end if;
  company_id := public.commercial_current_company_id();
  seller_id := public.commercial_current_seller_id();
  if company_id is null or seller_id is null or not exists (
    select 1 from public.sellers s where s.id=public.commercial_current_seller_id() and s.company_id=public.commercial_current_company_id()
      and s.user_id=auth.uid() and s.active
  ) then
    raise exception 'Identidade comercial do vendedor inválida.' using errcode='42501';
  end if;
  return next;
end;
$$;

create or replace function public.commercial_seller_save_lead(
  p_lead_id uuid,p_person jsonb,p_opened_at date,p_source text,p_status text,
  p_interest_product_id uuid,p_notes text
)
returns uuid
language plpgsql security definer
set search_path=pg_catalog
as $$
declare v_company uuid; v_seller uuid; v_person_id uuid; v_old_status text;
  v_kind text; v_name text; v_tax_id text;
begin
  select c.company_id,c.seller_id into v_company,v_seller from public.commercial_assert_seller_context() c;
  if p_person is null or jsonb_typeof(p_person)<>'object' then raise exception 'Dados do contato inválidos.' using errcode='22023'; end if;
  v_kind := p_person->>'kind'; v_name := nullif(btrim(p_person->>'name'),'');
  v_tax_id := nullif(btrim(p_person->>'tax_id'),'');
  if v_kind is null or v_kind not in ('individual','company') or v_name is null or length(v_name)>240 then
    raise exception 'Nome ou tipo de contato inválido.' using errcode='22023';
  end if;
  if p_status is null or p_status not in ('new','contacted','qualified','lost') then raise exception 'Situação de lead inválida.' using errcode='22023'; end if;
  if p_source is not null and length(p_source)>180 then raise exception 'Origem muito longa.' using errcode='22023'; end if;
  if p_notes is not null and length(p_notes)>10000 then raise exception 'Observações muito longas.' using errcode='22023'; end if;
  if p_interest_product_id is not null and not exists(
    select 1 from public.seller_active_products p where p.id=p_interest_product_id and p.company_id=v_company and p.active
  ) then raise exception 'Produto de interesse indisponível.' using errcode='23503'; end if;

  if v_tax_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_company::text||':'||v_tax_id,0));
    if exists(select 1 from public.people p where p.company_id=v_company and p.tax_id=v_tax_id
      and (p_lead_id is null or p.id is distinct from (select l.person_id from public.leads l where l.id=p_lead_id and l.company_id=v_company and l.seller_id=v_seller))) then
      raise exception 'Já existe um contato com este CPF/CNPJ.' using errcode='23505';
    end if;
  end if;

  if p_lead_id is not null then
    select l.person_id,l.status into v_person_id,v_old_status from public.leads l
      where l.id=p_lead_id and l.company_id=v_company and l.seller_id=v_seller for update;
    if not found or v_person_id is null or v_old_status='converted' then
      raise exception 'Lead não encontrado ou sem permissão.' using errcode='42501';
    end if;
    if not exists(select 1 from public.people p where p.id=v_person_id and p.company_id=v_company) then
      raise exception 'Contato do lead inválido.' using errcode='23503';
    end if;
    if exists(select 1 from public.customers c where c.company_id=v_company and c.person_id=v_person_id and c.status='active' and c.seller_id is distinct from v_seller) then
      raise exception 'This contact also belongs to another active seller portfolio; ask an administrator.' using errcode='42501';
    end if;
    update public.people set kind=v_kind,name=v_name,trade_name=nullif(btrim(p_person->>'trade_name'),''),tax_id=v_tax_id,
      email=nullif(btrim(p_person->>'email'),''),phone=nullif(btrim(p_person->>'phone'),''),
      whatsapp=nullif(btrim(p_person->>'whatsapp'),''),postal_code=nullif(btrim(p_person->>'postal_code'),''),
      address_line=nullif(btrim(p_person->>'address_line'),''),address_number=nullif(btrim(p_person->>'address_number'),''),
      address_extra=nullif(btrim(p_person->>'address_extra'),''),district=nullif(btrim(p_person->>'district'),''),
      city=nullif(btrim(p_person->>'city'),''),state=nullif(btrim(p_person->>'state'),''),
      notes=nullif(btrim(p_person->>'notes'),''),opened_at=p_opened_at,updated_at=now()
      where id=v_person_id and company_id=v_company;
    update public.leads set source=nullif(btrim(p_source),''),status=p_status,interest_product_id=p_interest_product_id,
      notes=nullif(btrim(p_notes),''),updated_at=now() where id=p_lead_id and company_id=v_company and seller_id=v_seller;
    return p_lead_id;
  end if;

  insert into public.people(company_id,kind,name,trade_name,tax_id,email,phone,whatsapp,postal_code,address_line,
    address_number,address_extra,district,city,state,notes,business_activity,primary_cnae,opened_at)
  values(v_company,v_kind,v_name,nullif(btrim(p_person->>'trade_name'),''),v_tax_id,
    nullif(btrim(p_person->>'email'),''),nullif(btrim(p_person->>'phone'),''),nullif(btrim(p_person->>'whatsapp'),''),
    nullif(btrim(p_person->>'postal_code'),''),nullif(btrim(p_person->>'address_line'),''),
    nullif(btrim(p_person->>'address_number'),''),nullif(btrim(p_person->>'address_extra'),''),
    nullif(btrim(p_person->>'district'),''),nullif(btrim(p_person->>'city'),''),nullif(btrim(p_person->>'state'),''),
    nullif(btrim(p_person->>'notes'),''),nullif(btrim(p_person->>'business_activity'),''),
    nullif(btrim(p_person->>'primary_cnae'),''),p_opened_at)
  returning id into v_person_id;
  insert into public.leads(company_id,person_id,source,status,seller_id,interest_product_id,notes)
    values(v_company,v_person_id,nullif(btrim(p_source),''),p_status,v_seller,p_interest_product_id,nullif(btrim(p_notes),''))
    returning id into p_lead_id;
  return p_lead_id;
end;
$$;

create or replace function public.commercial_seller_convert_lead(p_lead_id uuid)
returns uuid
language plpgsql security definer
set search_path=pg_catalog
as $$
declare v_company uuid; v_seller uuid; v_person uuid; v_status text; v_customer uuid; v_customer_seller uuid; v_customer_status text;
begin
  select c.company_id,c.seller_id into v_company,v_seller from public.commercial_assert_seller_context() c;
  select l.person_id,l.status into v_person,v_status from public.leads l
    where l.id=p_lead_id and l.company_id=v_company and l.seller_id=v_seller for update;
  if not found or v_person is null or v_status='lost' then raise exception 'Lead não encontrado ou sem acesso.' using errcode='42501'; end if;
  select c.id,c.seller_id,c.status into v_customer,v_customer_seller,v_customer_status
    from public.customers c where c.company_id=v_company and c.person_id=v_person for update;
  if found then
    if v_customer_status<>'active' then raise exception 'O cliente existente está inativo.' using errcode='42501'; end if;
    if v_customer_seller is distinct from v_seller and not exists(
      select 1 from public.opportunities o where o.company_id=v_company and o.customer_id=v_customer
        and o.person_id=v_person and o.seller_id=v_seller and o.status='open'
    ) then raise exception 'O cliente existente não pertence à sua carteira.' using errcode='42501'; end if;
  else
    insert into public.customers(company_id,person_id,seller_id,status) values(v_company,v_person,v_seller,'active')
      returning id into v_customer;
  end if;
  update public.leads set status='converted',converted_at=coalesce(converted_at,now()),updated_at=now()
    where id=p_lead_id and company_id=v_company and seller_id=v_seller;
  return v_customer;
end;
$$;

create or replace function public.commercial_seller_start_negotiation(p_lead_id uuid)
returns uuid
language plpgsql security definer
set search_path=pg_catalog
as $$
declare v_company uuid; v_seller uuid; v_customer uuid; v_person uuid; v_product uuid;
  v_opportunity uuid; v_stage uuid; v_title text;
begin
  select c.company_id,c.seller_id into v_company,v_seller from public.commercial_assert_seller_context() c;
  select l.person_id,l.interest_product_id into v_person,v_product from public.leads l
    where l.id=p_lead_id and l.company_id=v_company and l.seller_id=v_seller for update;
  if not found or v_person is null then raise exception 'Lead não encontrado ou sem acesso.' using errcode='42501'; end if;
  v_customer := public.commercial_seller_convert_lead(p_lead_id);
  select o.id into v_opportunity from public.opportunities o where o.company_id=v_company
    and ((o.customer_id=v_customer and o.person_id=v_person) or (o.lead_id=p_lead_id and o.customer_id is null and o.person_id=v_person))
    and o.seller_id=v_seller and o.pipeline_id='00000000-0000-0000-0000-000000000001'::uuid and o.status='open'
    order by o.created_at,o.id limit 1 for update;
  if v_opportunity is not null then
    update public.opportunities set lead_id=null,customer_id=v_customer
      where id=v_opportunity and company_id=v_company and lead_id=p_lead_id and customer_id is null;
    return v_opportunity;
  end if;
  select s.id into v_stage from public.pipeline_stages s where s.pipeline_id='00000000-0000-0000-0000-000000000001'::uuid
    and s.name='1º contato' and s.active and not s.is_won and not s.is_lost;
  if v_stage is null then raise exception 'A etapa 1º contato não está disponível.' using errcode='55000'; end if;
  select p.name into v_title from public.people p where p.id=v_person and p.company_id=v_company;
  if v_product is not null and not exists(select 1 from public.seller_active_products p where p.id=v_product and p.company_id=v_company) then v_product := null; end if;
  insert into public.opportunities(company_id,person_id,customer_id,lead_id,seller_id,product_id,pipeline_id,stage_id,title,status)
    values(v_company,v_person,null,p_lead_id,v_seller,v_product,'00000000-0000-0000-0000-000000000001'::uuid,v_stage,v_title,'open')
    returning id into v_opportunity;
  update public.opportunities set lead_id=null,customer_id=v_customer
    where id=v_opportunity and company_id=v_company and lead_id=p_lead_id and customer_id is null;
  return v_opportunity;
end;
$$;

-- Creates the initial proposal or a new draft version in one transaction.
-- Status changes, public sharing and internal acceptance remain administrative.
create or replace function public.commercial_seller_save_proposal(
  p_proposal_id uuid,p_customer_id uuid,p_opportunity_id uuid,p_payload jsonb
)
returns uuid
language plpgsql security definer
set search_path=pg_catalog
as $$
declare v_company uuid; v_seller uuid; v_person uuid; v_customer_seller uuid; v_customer_status text;
  v_proposal_id uuid:=p_proposal_id; v_proposal_status text; v_current_version integer; v_proposal_customer uuid;
  v_version integer; v_version_id uuid; v_number text; v_item jsonb; v_product uuid; v_quantity numeric;
  v_install numeric; v_extra numeric; v_monthly numeric; v_install_line numeric; v_extra_line numeric;
  v_monthly_line numeric; v_line numeric; v_position integer:=0; v_subtotal numeric:=0; v_monthly_total numeric:=0;
  v_discount numeric; v_total numeric; v_items jsonb; v_logo text; v_logo_path text; v_logo_parts text[]; v_request_headers jsonb;
begin
  select c.company_id,c.seller_id into v_company,v_seller from public.commercial_assert_seller_context() c;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Dados da proposta inválidos.' using errcode='22023'; end if;
  if p_opportunity_id is null then raise exception 'A proposta de vendedor precisa estar vinculada a uma oportunidade.' using errcode='22023'; end if;
  select c.person_id,c.seller_id,c.status into v_person,v_customer_seller,v_customer_status
    from public.customers c where c.id=p_customer_id and c.company_id=v_company for update;
  if not found or v_customer_status<>'active' then raise exception 'Cliente não encontrado ou sem acesso.' using errcode='42501'; end if;
  if v_customer_seller is distinct from v_seller and not exists(
    select 1 from public.opportunities own where own.company_id=v_company and own.customer_id=p_customer_id
      and own.person_id=v_person and own.seller_id=v_seller and own.status='open'
  ) then raise exception 'Cliente fora da carteira autorizada.' using errcode='42501'; end if;
  if not exists(select 1 from public.opportunities o where o.id=p_opportunity_id and o.company_id=v_company
    and o.customer_id=p_customer_id and o.person_id=v_person and o.seller_id=v_seller and o.status in ('open','won')) then
    raise exception 'Oportunidade não pertence ao vendedor ou ao cliente selecionado.' using errcode='42501';
  end if;

  v_items := p_payload->'items';
  if jsonb_typeof(v_items)<>'array' or jsonb_array_length(v_items)<1 or jsonb_array_length(v_items)>100 then
    raise exception 'A proposta deve conter de 1 a 100 itens.' using errcode='22023';
  end if;
  if nullif(btrim(p_payload->>'title'),'') is null or length(p_payload->>'title')>180
     or length(coalesce(p_payload->>'terms',''))>10000 or length(coalesce(p_payload->>'brandName',''))>120
     or length(coalesce(p_payload->>'brandTagline',''))>180 or length(coalesce(p_payload->>'introText',''))>1200
     or length(coalesce(p_payload->>'consultantName',''))>120 or length(coalesce(p_payload->>'consultantPhone',''))>60
     or length(coalesce(p_payload->>'consultantEmail',''))>254 or length(coalesce(p_payload->>'consultantCity',''))>120 then
    raise exception 'Campos de apresentação da proposta inválidos.' using errcode='22023';
  end if;
  v_discount := (p_payload->>'discount')::numeric;
  if v_discount is null or v_discount::text='NaN' or v_discount<0 or v_discount>999999999999.99 then
    raise exception 'Desconto inválido.' using errcode='22023';
  end if;
  v_logo := nullif(p_payload->>'logoUrl','');
  if v_logo is not null then
    v_request_headers := nullif(pg_catalog.current_setting('request.headers',true),'')::jsonb;
    v_logo_parts := pg_catalog.regexp_match(v_logo,'^https://([^/]+)/storage/v1/object/public/nexo-proposal-assets/(logos/([0-9a-f-]{36}/)?[A-Za-z0-9._-]+)$');
    if v_logo_parts is null or lower(v_logo_parts[1])<>lower(coalesce(v_request_headers->>'host','')) then
      raise exception 'Logotipo fora da origem HTTPS autorizada.' using errcode='22023';
    end if;
    v_logo_path := v_logo_parts[2];
    if not exists(select 1 from storage.objects o where o.bucket_id='nexo-proposal-assets' and o.name=v_logo_path) then
      raise exception 'Logotipo indisponível no catálogo público autorizado.' using errcode='22023';
    end if;
  end if;

  if p_proposal_id is null then
    if not exists(select 1 from public.opportunities o where o.id=p_opportunity_id and o.company_id=v_company and o.status='open') then
      raise exception 'Somente oportunidades abertas aceitam uma proposta inicial.' using errcode='42501';
    end if;
    for v_version in 1..5 loop
      v_number := 'NX-'||extract(year from now())::text||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
      begin
        insert into public.proposals(company_id,customer_id,opportunity_id,proposal_number,status,valid_until,current_version)
          values(v_company,p_customer_id,p_opportunity_id,v_number,'draft',nullif(p_payload->>'validUntil','')::date,null)
          returning id into v_proposal_id;
        exit;
      exception when unique_violation then v_proposal_id := null;
      end;
    end loop;
    if v_proposal_id is null then raise exception 'Não foi possível gerar um número único para a proposta.' using errcode='23505'; end if;
    v_version := 1;
  else
    select p.status,p.current_version,p.customer_id into v_proposal_status,v_current_version,v_proposal_customer
      from public.proposals p where p.id=p_proposal_id and p.company_id=v_company
        and public.commercial_proposal_row_access(p.company_id,p.customer_id,p.opportunity_id) for update;
    if not found or v_proposal_customer<>p_customer_id then raise exception 'Proposta não encontrada ou fora da carteira.' using errcode='42501'; end if;
    if v_proposal_status not in ('draft','sent','rejected','expired') then raise exception 'Esta proposta não aceita nova versão neste status.' using errcode='55000'; end if;
    if exists(select 1 from public.proposal_acceptances a where a.company_id=v_company and a.proposal_id=p_proposal_id and a.status='pending_internal_confirmation') then
      raise exception 'Revise o aceite pendente antes de criar uma versão.' using errcode='55000';
    end if;
    v_version := coalesce(v_current_version,0)+1;
  end if;

  for v_item in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_item)<>'object' or nullif(btrim(v_item->>'description'),'') is null then raise exception 'Descrição de item inválida.' using errcode='22023'; end if;
    v_quantity := (v_item->>'quantity')::numeric; v_install := (v_item->>'installationPrice')::numeric;
    v_extra := (v_item->>'extraPrice')::numeric; v_monthly := (v_item->>'monthlyPrice')::numeric;
    if v_quantity::text='NaN' or v_install::text='NaN' or v_extra::text='NaN' or v_monthly::text='NaN'
       or v_quantity<=0 or v_quantity>999999999.999 or v_install<0 or v_install>999999999999.99
       or v_extra<0 or v_extra>999999999999.99 or v_monthly<0 or v_monthly>999999999999.99
       or length(v_item->>'description')>500 or length(coalesce(v_item->>'extraDescription',''))>180
       or (v_extra>0 and nullif(btrim(v_item->>'extraDescription'),'') is null) then
      raise exception 'Preço, quantidade ou descrição de item inválidos.' using errcode='22023';
    end if;
    v_install_line := round(v_quantity*v_install,2); v_extra_line := round(v_quantity*v_extra,2);
    v_line := round(v_install_line+v_extra_line,2); v_monthly_line := round(v_quantity*v_monthly,2);
    if (v_item->>'lineTotal')::numeric<>v_line or (v_item->>'monthlyTotal')::numeric<>v_monthly_line then
      raise exception 'Totais do item não correspondem aos preços informados.' using errcode='22023';
    end if;
    v_subtotal := v_subtotal+v_line; v_monthly_total := v_monthly_total+v_monthly_line;
    v_product := nullif(v_item->>'productId','')::uuid;
    if v_product is not null and not exists(select 1 from public.seller_active_products p where p.id=v_product and p.company_id=v_company) then
      raise exception 'Produto ou serviço não ativo ou fora da empresa.' using errcode='23503';
    end if;
  end loop;
  v_total := round(v_subtotal-v_discount,2);
  if v_discount<0 or v_discount>v_subtotal or (p_payload->>'subtotal')::numeric<>v_subtotal
     or (p_payload->>'monthlyTotal')::numeric<>v_monthly_total or (p_payload->>'total')::numeric<>v_total then
    raise exception 'Totais da proposta inválidos.' using errcode='22023';
  end if;

  insert into public.proposal_versions(company_id,proposal_id,version,title,terms,currency,subtotal,discount,total,monthly_total,
    brand_name,brand_tagline,logo_url,intro_text,first_billing_date,consultant_name,consultant_phone,consultant_email,consultant_city,created_by)
  values(v_company,v_proposal_id,v_version,left(btrim(p_payload->>'title'),180),nullif(p_payload->>'terms',''),'BRL',v_subtotal,v_discount,v_total,v_monthly_total,
    nullif(p_payload->>'brandName',''),nullif(p_payload->>'brandTagline',''),v_logo,nullif(p_payload->>'introText',''),
    nullif(p_payload->>'firstBillingDate','')::date,nullif(p_payload->>'consultantName',''),nullif(p_payload->>'consultantPhone',''),
    nullif(p_payload->>'consultantEmail',''),nullif(p_payload->>'consultantCity',''),auth.uid())
  returning id into v_version_id;

  for v_item in select value from jsonb_array_elements(v_items) loop
    v_quantity := (v_item->>'quantity')::numeric; v_install := (v_item->>'installationPrice')::numeric;
    v_extra := (v_item->>'extraPrice')::numeric; v_monthly := (v_item->>'monthlyPrice')::numeric;
    v_install_line := round(v_quantity*v_install,2); v_extra_line := round(v_quantity*v_extra,2);
    v_line := round(v_install_line+v_extra_line,2); v_monthly_line := round(v_quantity*v_monthly,2);
    v_product := nullif(v_item->>'productId','')::uuid;
    insert into public.proposal_items(company_id,version_id,product_id,description,quantity,unit_price,line_total,position,
      installation_unit_price,extra_description,extra_unit_price,monthly_unit_price,monthly_line_total,optional)
    values(v_company,v_version_id,v_product,left(btrim(v_item->>'description'),500),v_quantity,
      round(v_install+v_extra,2),v_line,v_position,v_install,
      nullif(btrim(v_item->>'extraDescription'),''),v_extra,v_monthly,v_monthly_line,coalesce((v_item->>'optional')::boolean,false));
    v_position := v_position + 1;
  end loop;
  update public.proposals set current_version=v_version,opportunity_id=p_opportunity_id,
    valid_until=nullif(p_payload->>'validUntil','')::date,status='draft',updated_at=now()
    where id=v_proposal_id and company_id=v_company;
  return v_proposal_id;
end;
$$;

-- Narrow definer view: one authenticated seller's own rules, or company-wide
-- rows for an existing admin context. Never selects product costs or user IDs.
create view public.seller_commercial_commission_rules with (security_barrier=true) as
select s.id,s.company_id,s.name,s.active,s.installation_commission_percent,s.monthly_commission_percent,
  s.monthly_commission_mode,s.monthly_commission_competencies,s.monthly_installation_goal_count
from public.sellers s
where s.company_id=public.commercial_current_company_id()
  and (public.commercial_is_admin() or (public.commercial_seller_access_enabled()
    and public.commercial_current_role()='seller' and s.id=public.commercial_current_seller_id()
    and s.user_id=auth.uid() and s.active));
revoke all on public.seller_commercial_commission_rules from public,anon;
grant select on public.seller_commercial_commission_rules to authenticated;

revoke all on function public.commercial_assert_seller_context() from public,anon,authenticated;
revoke all on function public.commercial_seller_save_lead(uuid,jsonb,date,text,text,uuid,text) from public,anon,authenticated;
revoke all on function public.commercial_seller_convert_lead(uuid) from public,anon,authenticated;
revoke all on function public.commercial_seller_start_negotiation(uuid) from public,anon,authenticated;
revoke all on function public.commercial_seller_save_proposal(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.commercial_seller_save_lead(uuid,jsonb,date,text,text,uuid,text) to authenticated;
grant execute on function public.commercial_seller_convert_lead(uuid) to authenticated;
grant execute on function public.commercial_seller_start_negotiation(uuid) to authenticated;
grant execute on function public.commercial_seller_save_proposal(uuid,uuid,uuid,jsonb) to authenticated;

commit;
