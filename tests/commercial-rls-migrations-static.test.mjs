import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const identity = readFileSync(new URL('../supabase/migrations/202611240001_commercial_identity_foundation.sql', import.meta.url), 'utf8')
const rls = readFileSync(new URL('../supabase/migrations/202611240002_commercial_rls_preparation_disabled.sql', import.meta.url), 'utf8')

test('commercial identity migration is additive, fail-closed, and does not promote users', () => {
  assert.match(identity, /begin;[\s\S]*commit;/i)
  assert.match(identity, /role in \('owner','admin','seller'\)/i)
  assert.match(identity, /role in \('owner','admin'\).*crm_admin/i)
  assert.match(identity, /role='seller'.*crm_admin/i)
  assert.match(identity, /seller_ids uuid\[\]/i)
  assert.match(identity, /cardinality\(seller_ids\),0\) <> 1/i)
  assert.match(identity, /select false/i)
  assert.doesNotMatch(identity, /update\s+auth\.users|insert\s+into\s+auth\.users/i)
  assert.doesNotMatch(identity, /grant\s+.*crm_admin/i)
})

test('RLS migration requires exact known policy sets before replacing permissive policies', () => {
  assert.match(rls, /from pg_policies/i)
  assert.match(rls, /found_count <> 1/i)
  assert.match(rls, /drop policy %i on public\.%i/i)
  assert.match(rls, /commercial_admin_all/i)
  assert.match(rls, /commercial_seller_access_enabled\(\)/i)
  assert.match(rls, /O conjunto de policies em storage\.objects difere/i)
  assert.match(rls, /found_count <> 8/i)
  assert.match(rls, /A view public\.seller_active_products já existe/i)
})

test('seller policies are gated and protect tenant, owner, and related rows', () => {
  for (const policy of [
    'commercial_seller_read_leads', 'commercial_seller_read_people',
    'commercial_seller_read_customers', 'commercial_seller_read_opportunities',
    'commercial_seller_insert_opportunities', 'commercial_seller_update_opportunities',
    'commercial_seller_read_proposals', 'commercial_seller_insert_proposals',
    'commercial_seller_read_sales', 'commercial_seller_read_own_goals',
  ]) assert.match(rls, new RegExp(`create policy ${policy}[\\s\\S]*?commercial_seller_access_enabled\\(\\)|create policy ${policy}[\\s\\S]*?commercial_proposal_row_access`, 'i'))
  assert.match(rls, /company_id=public\.commercial_current_company_id\(\)/i)
  assert.match(rls, /seller_id=public\.commercial_current_seller_id\(\)/i)
  assert.match(rls, /status='open'/i)
  assert.match(rls, /lead_id is not null and customer_id is null/i)
  assert.match(rls, /customer_id is not null and lead_id is null/i)
})

test('sensitive product columns and public proposal token mechanisms remain constrained', () => {
  const productView = rls.match(/create or replace view public\.seller_active_products[\s\S]*?;/i)?.[0] ?? ''
  assert.match(productView, /with \(security_barrier=true\)/i)
  assert.match(productView, /p\.default_monthly_value,p\.billing_mode,p\.active/i)
  assert.doesNotMatch(productView, /standard_cost/i)
  assert.match(rls, /get_public_proposal\(text\)/i)
  assert.match(rls, /submit_public_proposal_acceptance\(text,text,text\)/i)
  assert.doesNotMatch(rls, /create or replace function public\.(get_public_proposal|submit_public_proposal_acceptance)/i)
  assert.match(rls, /security_invoker=true/i)
})

test('static review does not execute SQL and leaves seller activation for a later migration', () => {
  assert.match(identity, /A later, separately authorized migration must replace this constant function/i)
  assert.match(rls, /A ativação deve ocorrer em migration posterior/i)
  assert.doesNotMatch(rls, /set\s+role\s+authenticated|set\s+request\.jwt\.claim/i)
})

test('identity migration preserves the existing global seller user index', () => {
  assert.match(identity, /sellers_user_id_unique_idx/i)
  assert.match(identity, /i\.indisunique and i\.indisvalid and i\.indisready/i)
  assert.match(identity, /i\.indnkeyatts=1 and pg_get_indexdef\(i\.indexrelid,1,true\)='user_id'/i)
  assert.doesNotMatch(identity, /create\s+unique\s+index\s+sellers_company_user_unique_idx/i)
})

test('migration 001 closes the Agenda gap before migration 002 without widening writes', () => {
  const agendaFunction = identity.match(/create or replace function public\.has_agenda_permission\([\s\S]*?create policy agenda_events_select/i)?.[0] ?? ''
  const agendaPolicies = identity.match(/drop policy agenda_events_select[\s\S]*?commit;/i)?.[0] ?? ''
  assert.match(identity, /agenda_events_select','SELECT'[\s\S]*agenda_events_delete','DELETE'/i)
  assert.match(identity, /policies da agenda diferem das quatro esperadas/i)
  assert.match(agendaFunction, /public\.commercial_seller_access_enabled\(\)/i)
  assert.match(agendaFunction, /p_permission='agenda\.view'/i)
  assert.match(agendaFunction, /public\.commercial_current_seller_id\(\) is not null/i)
  assert.match(agendaFunction, /v_user_role in \('owner','admin'\) then return true/i)
  assert.match(agendaFunction, /if v_user_role='seller' then[\s\S]*commercial_seller_access_enabled\(\)[\s\S]*not coalesce\(public\.is_crm_admin\(\),false\)/i)
  assert.match(agendaPolicies, /is_crm_admin\(\) and not exists[\s\S]*sm\.role='seller'/i)
  assert.match(agendaPolicies, /agenda_events_insert[\s\S]*agenda\.create/i)
  assert.match(agendaPolicies, /agenda_events_update[\s\S]*agenda\.edit/i)
  assert.match(agendaPolicies, /agenda_events_delete[\s\S]*agenda\.delete/i)
  assert.match(agendaPolicies, /has_agenda_permission\(company_id,'agenda\.view'\)/i)
})

test('migration 002 refuses Agenda policies that do not depend on migration 001 guard', () => {
  assert.match(rls, /pg_get_functiondef\('public\.has_agenda_permission\(uuid,text\)'::regprocedure\)[\s\S]*commercial_seller_access_enabled/i)
  assert.match(rls, /p\.qual[\s\S]*not ilike '%has_agenda_permission%'/i)
})

test('auth user picker is company-scoped and rejects seller identities from other companies', () => {
  const picker = rls.match(/create or replace function public\.search_crm_auth_users\([\s\S]*?\$\$;/i)?.[0] ?? ''
  assert.match(picker, /commercial_is_admin\(\)/i)
  assert.match(picker, /v_company_id uuid := public\.commercial_current_company_id\(\)/i)
  assert.match(picker, /s\.company_id=v_company_id and s\.active/i)
  assert.match(picker, /m\.company_id<>v_company_id/i)
  assert.match(picker, /s\.company_id<>v_company_id/i)
  assert.match(picker, /p_current_seller_id is null or s\.id<>p_current_seller_id/i)
})

test('Agenda remains admin-write-only and seller reads stay behind the disabled gate', () => {
  const agenda = rls.match(/create or replace function public\.has_agenda_permission\([\s\S]*?create policy agenda_events_delete[\s\S]*?;/i)?.[0] ?? ''
  assert.match(rls, /agenda_events_select','SELECT'[\s\S]*agenda_events_delete','DELETE'/i)
  assert.match(agenda, /commercial_seller_access_enabled\(\)/i)
  assert.match(agenda, /p_permission='agenda\.view'/i)
  assert.match(agenda, /assigned_user_id=auth\.uid\(\)/i)
  assert.match(agenda, /create policy agenda_events_insert[\s\S]*commercial_is_admin\(\)/i)
  assert.match(agenda, /create policy agenda_events_update[\s\S]*commercial_is_admin\(\)/i)
  assert.match(agenda, /create policy agenda_events_delete[\s\S]*commercial_is_admin\(\)/i)
  assert.match(agenda, /drop policy agenda_events_select[\s\S]*drop policy agenda_events_delete/i)
})

test('private Storage stays admin-scoped by customer company and public proposal logos remain readable', () => {
  const privateStorage = rls.match(/create policy nexo_crm_private_files_admin_read[\s\S]*?-- Logo/i)?.[0] ?? ''
  assert.equal((privateStorage.match(/public\.commercial_is_admin\(\)/gi) ?? []).length, 5)
  assert.match(privateStorage, /c\.company_id=public\.commercial_current_company_id\(\)/i)
  assert.match(rls, /\('nexo_proposal_logo_public_read'\)/i)
  assert.doesNotMatch(rls, /drop policy nexo_proposal_logo_public_read/i)
  assert.match(rls, /nexo-proposal-assets[\s\S]*commercial_current_company_id\(\)::text/i)
})
