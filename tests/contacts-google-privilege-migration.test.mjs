import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('migration grants only audited operations on Google and local Contacts tables', async () => {
  const migration = await read('../supabase/migrations/202612090001_contacts_google_service_role_grants.sql')
  const normalized = migration.toLowerCase().replace(/\s+/g, ' ')
  for (const [privileges, table] of [
    ['select, insert, update, delete', 'google_contacts_accounts'],
    ['select, insert, update', 'google_contact_mappings'],
    ['select, insert, update', 'google_contact_sync_queue'],
    ['select, insert, update', 'google_contact_sync_states'],
    ['select, insert, update', 'google_contact_sync_runs'],
    ['select, insert, update', 'google_contact_conflicts'],
    ['select', 'crm_contact_categories'],
    ['select, insert, update, delete', 'crm_contacts'],
    ['select, insert, update, delete', 'crm_contact_methods'],
  ]) assert.ok(normalized.includes(`grant ${privileges} on table public.${table} to service_role;`), `${table} grant`)
  assert.doesNotMatch(normalized, /grant all|on all tables|to public|to anon|to authenticated|alter default privileges/)
  assert.doesNotMatch(normalized, /google_contacts_rate_limits|grant execute/)
  assert.match(normalized, /begin;[\s\S]*commit;/)
})

test('rollback removes only migration grants; precheck protects reversible baseline and RPC roles', async () => {
  const rollback = (await read('../preparacao-migrations/contacts-s5c5f/rollback_202612090001_contacts_google_service_role_grants.sql')).toLowerCase().replace(/\s+/g, ' ')
  const precheck = await read('../preparacao-migrations/contacts-s5c5f/precheck_readonly.sql')
  const postcheck = await read('../preparacao-migrations/contacts-s5c5f/postcheck.sql')
  assert.doesNotMatch(rollback, /drop |delete from|truncate |to public|to anon|to authenticated/)
  assert.match(precheck, /BEGIN TRANSACTION READ ONLY/i)
  assert.match(precheck, /pre-existing direct service_role grant/i)
  assert.match(precheck, /reserve_google_contacts_request[\s\S]*claim_google_contacts_sync_queue/)
  assert.match(postcheck, /policy inventory changed/i)
  assert.match(postcheck, /token column exposed to anon\/authenticated/i)
  assert.match(postcheck, /unexpected service_role RPC EXECUTE/i)
})
