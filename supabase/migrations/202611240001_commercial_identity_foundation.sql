-- ETAPA 08.7A: fundação de identidade comercial.
-- PREPARAÇÃO LOCAL SOMENTE: não execute sem autorização de homologação.
-- A role seller é estruturalmente aceita, mas nenhum usuário é promovido e a
-- migration 002 mantém o acesso seller desativado por função constante false.
begin;

do $$
declare
  role_check_count integer;
  role_check_definition text;
  seller_user_index_valid boolean;
  agenda_policy_count integer;
begin
  if to_regclass('public.crm_company_members') is null
     or to_regclass('public.crm_companies') is null
     or to_regclass('public.sellers') is null
     or to_regprocedure('public.is_crm_admin()') is null then
    raise exception 'Schema de empresas, vendedores ou is_crm_admin ausente; nenhuma alteração aplicada.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='crm_company_members' and column_name='role')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='crm_company_members' and column_name='active')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='crm_company_members' and column_name='company_id')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='sellers' and column_name='user_id')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='sellers' and column_name='company_id')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='sellers' and column_name='active') then
    raise exception 'Colunas necessárias para identidade comercial ausentes; nenhuma alteração aplicada.';
  end if;

  select count(*), min(pg_get_constraintdef(oid))
    into role_check_count, role_check_definition
    from pg_constraint
   where conrelid='public.crm_company_members'::regclass
     and contype='c'
     and pg_get_constraintdef(oid) ilike '%role%';
  if role_check_count <> 1 or position('crm_company_members_role_check' in coalesce((
      select conname from pg_constraint where conrelid='public.crm_company_members'::regclass
        and conname='crm_company_members_role_check' and contype='c'
    ),'')) = 0
     or role_check_definition not ilike '%owner%'
     or role_check_definition not ilike '%admin%' then
    raise exception 'Constraint de role diferente do modelo local esperado; revise manualmente antes de alterar.';
  end if;
  if exists (select 1 from public.crm_company_members where role not in ('owner','admin','seller')) then
    raise exception 'Há papéis empresariais desconhecidos; nenhum usuário ou papel foi convertido/removido.';
  end if;
  if exists (
    select 1
      from public.crm_company_members m
      join auth.users u on u.id=m.user_id
     where (m.role in ('owner','admin') and coalesce(u.raw_app_meta_data->>'crm_admin','false') <> 'true')
        or (m.role='seller' and coalesce(u.raw_app_meta_data->>'crm_admin','false') = 'true')
  ) then
    raise exception 'Papéis empresariais e claims crm_admin incompatíveis; corrija a associação em processo autorizado antes de prosseguir.';
  end if;
  if exists (select 1 from public.sellers where user_id is not null group by company_id,user_id having count(*) > 1) then
    raise exception 'Há usuários duplicados em sellers dentro da mesma empresa; resolva a ambiguidade antes de aplicar.';
  end if;
  if to_regclass('public.agenda_events') is null
     or to_regprocedure('public.has_agenda_permission(uuid,text)') is null then
    raise exception 'Agenda ou has_agenda_permission(uuid,text) ausente; revise a estrutura antes de aplicar.';
  end if;
  select count(*) into agenda_policy_count from pg_policies
   where schemaname='public' and tablename='agenda_events';
  if agenda_policy_count <> 4 or exists (
    select 1 from (values
      ('agenda_events_select','SELECT'),('agenda_events_insert','INSERT'),
      ('agenda_events_update','UPDATE'),('agenda_events_delete','DELETE')
    ) expected(policyname,cmd)
    where not exists (select 1 from pg_policies p where p.schemaname='public'
      and p.tablename='agenda_events' and p.policyname=expected.policyname and p.cmd=expected.cmd)
  ) then
    raise exception 'Policies da Agenda diferem das quatro esperadas; nenhuma alteração foi aplicada.';
  end if;
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname='agenda_events' and c.relrowsecurity) then
    raise exception 'RLS da Agenda precisa estar habilitado antes de substituir suas policies.';
  end if;

  select exists (
    select 1 from pg_index i
      join pg_class idx on idx.oid=i.indexrelid
      join pg_class tbl on tbl.oid=i.indrelid
      join pg_namespace n on n.oid=tbl.relnamespace
     where n.nspname='public' and tbl.relname='sellers'
       and idx.relname='sellers_user_id_unique_idx'
       and i.indisunique and i.indisvalid and i.indisready
       and i.indnkeyatts=1 and pg_get_indexdef(i.indexrelid,1,true)='user_id'
  ) into seller_user_index_valid;
  if not seller_user_index_valid then
    raise exception 'Índice único sellers_user_id_unique_idx(user_id) ausente ou incompatível; revise antes de prosseguir.';
  end if;
end $$;

alter table public.crm_company_members
  drop constraint crm_company_members_role_check;
alter table public.crm_company_members
  add constraint crm_company_members_role_check check (role in ('owner','admin','seller'));

-- Papel válido somente com associação ativa a empresa ativa e claim compatível.
-- Owner/admin continuam exigindo crm_admin; seller com claim crm_admin é negado.
create or replace function public.commercial_current_company_id()
returns uuid
language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select m.company_id
    from public.crm_company_members m
    join public.crm_companies c on c.id=m.company_id and c.active
   where auth.uid() is not null
     and m.user_id=auth.uid()
     and m.active
     and m.role in ('owner','admin','seller')
     and ((m.role in ('owner','admin') and coalesce(public.is_crm_admin(),false))
       or (m.role='seller' and not coalesce(public.is_crm_admin(),false)))
   limit 1
$$;

create or replace function public.commercial_current_role()
returns text
language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select m.role
    from public.crm_company_members m
   where auth.uid() is not null
     and m.user_id=auth.uid()
     and m.active
     and m.role in ('owner','admin','seller')
     and m.company_id=public.commercial_current_company_id()
   limit 1
$$;

create or replace function public.commercial_current_seller_id()
returns uuid
language plpgsql stable security definer
set search_path = pg_catalog, public, auth
as $$
declare
  seller_ids uuid[];
begin
  if auth.uid() is null
     or public.commercial_current_role() <> 'seller'
     or public.commercial_current_company_id() is null then
    return null;
  end if;
  select array_agg(s.id order by s.id)
    into seller_ids
    from public.sellers s
   where s.user_id=auth.uid()
     and s.company_id=public.commercial_current_company_id()
     and s.active;
  if coalesce(cardinality(seller_ids),0) <> 1 then return null; end if;
  return seller_ids[1];
end
$$;

create or replace function public.commercial_is_admin()
returns boolean
language sql stable security invoker
set search_path = pg_catalog, public, auth
as $$
  select coalesce(public.commercial_current_role() in ('owner','admin'),false)
     and coalesce(public.is_crm_admin(),false)
     and public.commercial_current_company_id() is not null
$$;

-- Feature gate intentionally cannot be enabled by an authenticated user.
-- A later, separately authorized migration must replace this constant function.
create or replace function public.commercial_seller_access_enabled()
returns boolean
language sql immutable security invoker
set search_path = pg_catalog
as $$ select false $$;

-- Row-value helper deliberately does not query customers, avoiding RLS recursion.
create or replace function public.commercial_customer_row_access(
  p_company_id uuid,
  p_customer_id uuid,
  p_person_id uuid,
  p_seller_id uuid,
  p_status text
)
returns boolean
language sql stable security invoker
set search_path = pg_catalog, public, auth
as $$
  select public.commercial_seller_access_enabled()
     and public.commercial_current_role()='seller'
     and public.commercial_current_company_id()=p_company_id
     and public.commercial_current_seller_id() is not null
     and p_status='active'
     and (
       p_seller_id=public.commercial_current_seller_id()
       or exists (
         select 1 from public.opportunities o
          where o.company_id=p_company_id
            and o.customer_id=p_customer_id
            and o.person_id=p_person_id
            and o.seller_id=public.commercial_current_seller_id()
            and o.status='open'
       )
     )
$$;

create or replace function public.commercial_proposal_row_access(
  p_company_id uuid,
  p_customer_id uuid,
  p_opportunity_id uuid
)
returns boolean
language sql stable security invoker
set search_path = pg_catalog, public, auth
as $$
  select public.commercial_seller_access_enabled()
     and public.commercial_current_role()='seller'
     and public.commercial_current_company_id()=p_company_id
     and public.commercial_current_seller_id() is not null
     and p_opportunity_id is not null
     and exists (
       select 1
         from public.customers c
         join public.opportunities o
           on o.id=p_opportunity_id
          and o.company_id=p_company_id
          and o.person_id=c.person_id
          and o.seller_id=public.commercial_current_seller_id()
        where c.id=p_customer_id
          and c.company_id=p_company_id
          and public.commercial_customer_row_access(c.company_id,c.id,c.person_id,c.seller_id,c.status)
     )
$$;

revoke all on function public.commercial_current_company_id() from public,anon;
revoke all on function public.commercial_current_role() from public,anon;
revoke all on function public.commercial_current_seller_id() from public,anon;
revoke all on function public.commercial_is_admin() from public,anon;
revoke all on function public.commercial_seller_access_enabled() from public,anon;
revoke all on function public.commercial_customer_row_access(uuid,uuid,uuid,uuid,text) from public,anon;
revoke all on function public.commercial_proposal_row_access(uuid,uuid,uuid) from public,anon;
grant execute on function public.commercial_current_company_id() to authenticated;
grant execute on function public.commercial_current_role() to authenticated;
grant execute on function public.commercial_current_seller_id() to authenticated;
grant execute on function public.commercial_is_admin() to authenticated;
grant execute on function public.commercial_seller_access_enabled() to authenticated;
grant execute on function public.commercial_customer_row_access(uuid,uuid,uuid,uuid,text) to authenticated;
grant execute on function public.commercial_proposal_row_access(uuid,uuid,uuid) to authenticated;

-- Fecha a janela anterior à migration 002: memberships seller não recebem
-- Agenda enquanto o gate estiver falso. Owner/admin mantêm leitura e escrita.
create or replace function public.has_agenda_permission(
  p_company_id uuid,
  p_permission text
)
returns boolean
language plpgsql stable security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_user_role text;
begin
  if auth.uid() is null or p_company_id is null
     or p_company_id <> public.current_crm_company_id() then
    return false;
  end if;
  select m.role into v_user_role
    from public.crm_company_members m
   where m.user_id=auth.uid() and m.company_id=p_company_id and m.active;
  if v_user_role in ('owner','admin') then return true; end if;
  if v_user_role='seller' then
    return p_permission='agenda.view'
       and public.commercial_seller_access_enabled()
       and not coalesce(public.is_crm_admin(),false)
       and public.commercial_current_seller_id() is not null;
  end if;
  return coalesce(public.is_crm_admin(),false);
end
$$;
revoke all on function public.has_agenda_permission(uuid,text) from public, anon, authenticated;
grant execute on function public.has_agenda_permission(uuid,text) to authenticated;

drop policy agenda_events_select on public.agenda_events;
drop policy agenda_events_insert on public.agenda_events;
drop policy agenda_events_update on public.agenda_events;
drop policy agenda_events_delete on public.agenda_events;
create policy agenda_events_select on public.agenda_events for select to authenticated
  using (company_id=public.current_crm_company_id()
    and public.has_agenda_permission(company_id,'agenda.view')
    and ((public.is_crm_admin() and not exists (select 1 from public.crm_company_members sm
        where sm.user_id=auth.uid() and sm.role='seller'))
      or exists (select 1 from public.crm_company_members m where m.user_id=auth.uid()
        and m.company_id=agenda_events.company_id and m.active and m.role in ('owner','admin'))
      or assigned_user_id=auth.uid()));
create policy agenda_events_insert on public.agenda_events for insert to authenticated
  with check (company_id=public.current_crm_company_id()
    and public.has_agenda_permission(company_id,'agenda.create'));
create policy agenda_events_update on public.agenda_events for update to authenticated
  using (company_id=public.current_crm_company_id()
    and public.has_agenda_permission(company_id,'agenda.edit'))
  with check (company_id=public.current_crm_company_id()
    and public.has_agenda_permission(company_id,'agenda.edit'));
create policy agenda_events_delete on public.agenda_events for delete to authenticated
  using (company_id=public.current_crm_company_id()
    and public.has_agenda_permission(company_id,'agenda.delete'));

commit;
