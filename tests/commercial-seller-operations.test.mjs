import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('migration 003 is additive, transactional and preserves seller gate disabled', async () => {
  const sql = await read('supabase/migrations/202611250001_commercial_seller_operations.sql')
  assert.match(sql, /\bbegin;/i)
  assert.match(sql, /commit;\s*$/i)
  assert.match(sql, /if public\.commercial_seller_access_enabled\(\) then[\s\S]*raise exception/i)
  assert.doesNotMatch(sql, /create or replace function public\.commercial_seller_access_enabled/i)
  assert.doesNotMatch(sql, /insert\s+into\s+public\.crm_company_members|update\s+public\.crm_company_members/i)
  assert.match(sql, /to_regprocedure\('public\.commercial_seller_save_proposal/)
  assert.match(sql, /policyname in \('commercial_seller_read_related_activities'/)
})

test('seller RPC context is server-derived and requires active same-company identity plus enabled gate', async () => {
  const sql = await read('supabase/migrations/202611250001_commercial_seller_operations.sql')
  const context = sql.match(/create or replace function public\.commercial_assert_seller_context\([\s\S]*?\$\$;/i)?.[0] ?? ''
  assert.match(context, /auth\.uid\(\) is null/)
  assert.match(context, /commercial_current_role\(\) is distinct from 'seller'/)
  assert.match(context, /not public\.commercial_seller_access_enabled\(\)/)
  assert.match(context, /s\.company_id=public\.commercial_current_company_id\(\)/)
  assert.match(context, /s\.user_id=auth\.uid\(\) and s\.active/)
})

test('lead create/edit and conversion RPCs enforce ownership and duplicate serialization', async () => {
  const sql = await read('supabase/migrations/202611250001_commercial_seller_operations.sql')
  const saveLead = sql.match(/create or replace function public\.commercial_seller_save_lead\([\s\S]*?\$\$;/i)?.[0] ?? ''
  assert.match(saveLead, /declare[\s\S]*\bv_person_id\s+uuid\b/i)
  assert.match(saveLead, /c\.person_id=v_person_id\b/i)
  assert.doesNotMatch(saveLead, /\bv_person\b/i)
  assert.match(sql, /pg_advisory_xact_lock/)
  assert.match(sql, /l\.id=p_lead_id and l\.company_id=v_company and l\.seller_id=v_seller for update/i)
  assert.match(sql, /insert into public\.leads\(company_id,person_id,source,status,seller_id/)
  assert.match(sql, /update public\.leads set status='converted'/)
  assert.match(sql, /v_customer_seller is distinct from v_seller/)
  assert.match(sql, /commercial_seller_save_lead\(uuid,jsonb,date,text,text,uuid,text\) to authenticated/i)
})

test('negotiation is one database operation and rejects foreign lead identifiers', async () => {
  const sql = await read('supabase/migrations/202611250001_commercial_seller_operations.sql')
  const fn = sql.match(/create or replace function public\.commercial_seller_start_negotiation\([\s\S]*?\$\$;/i)?.[0] ?? ''
  assert.match(fn, /where l\.id=p_lead_id and l\.company_id=v_company and l\.seller_id=v_seller for update/i)
  assert.match(fn, /commercial_seller_convert_lead\(p_lead_id\)/i)
  assert.match(fn, /insert into public\.opportunities\(company_id,person_id,customer_id,lead_id,seller_id/)
  assert.match(fn, /values\(v_company,v_person,null,p_lead_id,v_seller/)
  assert.match(fn, /update public\.opportunities set lead_id=null,customer_id=v_customer/)
})

test('seller proposal RPC derives ownership from opportunity, customer and approved product projection', async () => {
  const sql = await read('supabase/migrations/202611250001_commercial_seller_operations.sql')
  const fn = sql.match(/create or replace function public\.commercial_seller_save_proposal\([\s\S]*?\$\$;/i)?.[0] ?? ''
  assert.match(fn, /commercial_assert_seller_context/)
  assert.match(fn, /own\.seller_id=v_seller and own\.status='open'/i)
  assert.match(fn, /o\.seller_id=v_seller and o\.status in \('open','won'\)/i)
  assert.match(fn, /seller_active_products/)
  assert.match(fn, /request\.headers/)
  assert.match(fn, /v_logo_parts\[1\].*request_headers->>'host'/s)
  assert.match(fn, /storage\.objects o where o\.bucket_id='nexo-proposal-assets'/)
  assert.match(fn, /v_proposal_status not in \('draft','sent','rejected','expired'\)/i)
  assert.match(fn, /pending_internal_confirmation/)
  assert.match(fn, /insert into public\.proposal_versions/)
  assert.match(fn, /insert into public\.proposal_items/)
})

test('commission view exposes only own seller rules and no cost columns', async () => {
  const sql = await read('supabase/migrations/202611250001_commercial_seller_operations.sql')
  const view = sql.match(/create view public\.seller_commercial_commission_rules[\s\S]*?revoke all on public\.seller_commercial_commission_rules/i)?.[0] ?? ''
  assert.match(view, /company_id=public\.commercial_current_company_id\(\)/)
  assert.match(view, /s\.id=public\.commercial_current_seller_id\(\)/)
  assert.match(view, /s\.user_id=auth\.uid\(\) and s\.active/)
  assert.match(view, /commercial_seller_access_enabled\(\)/)
  const selectedColumns = view.match(/select ([\s\S]*?) from public\.sellers/i)?.[1] ?? ''
  assert.doesNotMatch(selectedColumns, /standard_cost|margin|user_id/i)
})

test('application seller paths use authenticated session RPCs and retain administrative approval controls', async () => {
  const [leads, proposals, proposalDetail, commissionPage, detailUi, shell] = await Promise.all([
    read('app/leads/actions.ts'), read('app/propostas/actions.ts'), read('components/proposal-detail.tsx'),
    read('app/comissoes/page.tsx'), read('app/clientes/[id]/page.tsx'), read('components/app-shell.tsx'),
  ])
  assert.match(leads, /createClient\(\)[\s\S]*commercial_seller_save_lead/)
  assert.match(proposals, /createClient\(\)[\s\S]*commercial_seller_save_proposal/)
  assert.match(proposals, /assertAdministrativeOperation/)
  assert.match(proposalDetail, /canManage && proposal\.status === 'sent'/)
  assert.match(proposalDetail, /canCreateVersion && editable/)
  assert.match(commissionPage, /seller_commercial_commission_rules/)
  assert.match(detailUi, /customer\.seller_id === actor\.sellerId/)
  assert.match(shell, /sellerAllowedPaths[^\n]*\/comissoes/)
})

test('rollback removes only migration 003 DDL and restores previous activity policy', async () => {
  const rollback = await read('supabase/rollback/202611250001_commercial_seller_operations_rollback.sql')
  assert.match(rollback, /\bbegin;/i)
  assert.match(rollback, /commercial_seller_access_enabled\(\) then[\s\S]*raise exception/i)
  assert.match(rollback, /create policy commercial_seller_insert_activities/i)
  assert.match(rollback, /commit;\s*$/i)
  assert.doesNotMatch(rollback, /delete from|truncate|drop table/i)
})
