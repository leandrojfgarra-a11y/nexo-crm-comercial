-- Rollback do DDL da migration comercial 003.
-- Não remove dados criados por operações posteriores. Executar somente com o gate seller fechado.
begin;
do $$ begin
  if public.commercial_seller_access_enabled() then
    raise exception 'Feche o gate comercial antes de reverter as funções seller.';
  end if;
end $$;
drop policy if exists commercial_seller_read_related_activities on public.activities;
drop policy if exists commercial_seller_insert_related_activities on public.activities;
drop view if exists public.seller_commercial_commission_rules;
drop function if exists public.commercial_seller_save_proposal(uuid,uuid,uuid,jsonb);
drop function if exists public.commercial_seller_start_negotiation(uuid);
drop function if exists public.commercial_seller_convert_lead(uuid);
drop function if exists public.commercial_seller_save_lead(uuid,jsonb,date,text,text,uuid,text);
drop function if exists public.commercial_assert_seller_context();
-- Restores the original seller policy from migration 002.
create policy commercial_seller_insert_activities on public.activities for insert to authenticated
  with check (public.commercial_seller_access_enabled() and company_id=public.commercial_current_company_id()
    and opportunity_id is not null and exists (select 1 from public.opportunities o
      where o.id=activities.opportunity_id and o.company_id=activities.company_id
        and o.person_id is not distinct from activities.person_id
        and o.seller_id=public.commercial_current_seller_id()));
commit;
