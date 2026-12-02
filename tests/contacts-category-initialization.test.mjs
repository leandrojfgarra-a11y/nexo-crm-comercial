import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const migration = await readFile(new URL('../supabase/migrations/202611300002_contacts_module.sql', import.meta.url), 'utf8')
const rollback = await readFile(new URL('../supabase/migrations/rollback_202611300002_contacts_module.sql', import.meta.url), 'utf8')
const precheck = await readFile(new URL('../ETAPA_10_09S_4A_PRECHECK.sql', import.meta.url), 'utf8')
const postcheck = await readFile(new URL('../ETAPA_10_09S_4A_POSTCHECK.sql', import.meta.url), 'utf8')
const page = await readFile(new URL('../app/contatos/page.tsx', import.meta.url), 'utf8')
const categoriesRoute = await readFile(new URL('../app/api/contacts/categories/route.ts', import.meta.url), 'utf8')

test('initial seed only selects active companies and authorized active owner/admin memberships', () => {
  const seed = migration.slice(migration.indexOf('-- Seed the standard categories'), migration.indexOf('-- S.3E: idempotency ledger'))
  assert.match(seed, /where c\.active/i)
  assert.match(seed, /m\.active and m\.role in \('owner','admin'\)/i)
  assert.match(seed, /u\.raw_app_meta_data->>'crm_admin'/i)
  assert.match(seed, /order by case when m\.role='owner' then 0 else 1 end,m\.user_id/i)
  assert.match(seed, /on conflict\(company_id,normalized_name\) do nothing/i)
  assert.doesNotMatch(seed, /role='seller'/i)
})

test('lazy category initializer derives identity and tenant from authenticated context', () => {
  const fn = migration.slice(migration.indexOf('create or replace function public.ensure_crm_contact_categories()'), migration.indexOf('-- Seed the standard categories'))
  assert.match(fn, /auth\.uid\(\)/i)
  assert.match(fn, /public\.current_crm_company_id\(\)/i)
  assert.match(fn, /public\.is_crm_admin\(\)/i)
  assert.match(fn, /m\.user_id=v_user and m\.active/i)
  assert.match(fn, /m\.role in \('owner','admin'\)/i)
  assert.match(fn, /on conflict\(company_id,normalized_name\) do nothing/i)
  assert.match(fn, /set search_path=pg_catalog,public,auth/i)
  assert.match(fn, /revoke all on function public\.ensure_crm_contact_categories\(\) from public,anon/i)
  assert.match(fn, /grant execute on function public\.ensure_crm_contact_categories\(\) to authenticated/i)
  assert.doesNotMatch(fn, /p_company|p_user/i)
})

test('precheck reports ineligible companies without blocking migration', () => {
  assert.match(precheck, /not eligible: deferred until authorized admin access/i)
  assert.doesNotMatch(precheck, /A company has no active member/i)
  assert.match(precheck, /eligible_owners/i)
  assert.match(precheck, /eligible_admins/i)
})

test('postcheck validates seed categories only for currently eligible active companies', () => {
  assert.match(postcheck, /c\.active and exists/i)
  assert.match(postcheck, /m\.role IN \('owner','admin'\)/i)
  assert.match(postcheck, /raw_app_meta_data->>'crm_admin'/i)
  assert.match(postcheck, /ensure_crm_contact_categories\(\)/i)
  assert.match(rollback, /drop function if exists public\.ensure_crm_contact_categories\(\)/i)
})

test('first authorized Contacts page and categories endpoint invoke lazy initialization', () => {
  assert.match(page, /rpc\('ensure_crm_contact_categories'\)/)
  assert.match(categoriesRoute, /rpc\('ensure_crm_contact_categories'\)/)
})
