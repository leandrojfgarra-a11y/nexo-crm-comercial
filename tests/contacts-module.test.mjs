import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { canSeeContact, dedupeContactEmails, normalizeContactEmail, normalizeContactPage, validateContactMethods } from '../lib/contacts/contact-utils.mjs'

test('contact validation accepts optional channels and rejects invalid email/phone/WhatsApp', () => {
  assert.equal(validateContactMethods([]).ok, true)
  assert.equal(validateContactMethods([{ kind: 'email', value: 'ana@example.com' }]).ok, true)
  assert.equal(validateContactMethods([{ kind: 'email', value: 'not-an-email' }]).ok, false)
  assert.equal(validateContactMethods([{ kind: 'phone', value: '123' }]).ok, false)
  assert.equal(validateContactMethods([{ kind: 'email', value: 'ana@example.com', whatsapp: true }]).ok, false)
})

test('contact page size is bounded to supported options and pagination is one based', () => {
  assert.deepEqual(normalizeContactPage(2, 10), { page: 2, size: 10, from: 10, to: 19 })
  assert.equal(normalizeContactPage(0, 50).page, 1)
  assert.equal(normalizeContactPage(4, 500).size, 25)
})

test('private contacts are owner only; shared contacts remain company and admin scoped', () => {
  const viewer = { companyId: 'company-a', userId: 'user-a', isAdmin: true }
  assert.equal(canSeeContact({ companyId: 'company-a', createdBy: 'user-a', visibility: 'private' }, viewer), true)
  assert.equal(canSeeContact({ companyId: 'company-a', createdBy: 'user-b', visibility: 'private' }, viewer), false)
  assert.equal(canSeeContact({ companyId: 'company-a', createdBy: 'user-b', visibility: 'company' }, viewer), true)
  assert.equal(canSeeContact({ companyId: 'company-b', createdBy: 'user-a', visibility: 'company' }, viewer), false)
  assert.equal(canSeeContact({ companyId: 'company-a', createdBy: 'user-a', visibility: 'private' }, { ...viewer, isAdmin: false }), false)
})

test('email deduplication uses trimmed lowercase addresses and preserves first source entry', () => {
  assert.equal(normalizeContactEmail(' Ana@Example.com '), 'ana@example.com')
  const result = dedupeContactEmails([
    { kind: 'email', value: ' A@Example.com ' },
    { kind: 'email', value: 'a@example.com' },
    { kind: 'phone', value: '5551234' },
  ])
  assert.equal(result.length, 1)
  assert.equal(result[0].value, ' A@Example.com ')
})

test('contacts schema uses tenant constraints, RLS, private default, protected token columns and safe local delete', async () => {
  const sql = await readFile(new URL('../supabase/migrations/202611300002_contacts_module.sql', import.meta.url), 'utf8')
  assert.match(sql, /enable row level security/)
  assert.match(sql, /visibility text not null default 'private'/)
  assert.match(sql, /revoke all on public\.google_contacts_accounts,[\s\S]*?from authenticated/)
  assert.match(sql, /create or replace function public\.delete_crm_contact/)
  assert.match(sql, /guard_crm_contact_owner_fields/)
  assert.match(sql, /update public\.google_contact_mappings set contact_id=null,suppressed=true/)
  assert.match(sql, /foreign key\(customer_id,company_id\)[\s\S]*?references public\.customers\(id,company_id\)/)
  assert.doesNotMatch(sql, /delete from public\.(customers|leads|accountants|people)/i)
  assert.match(sql, /crm_contact_methods\.contact_id/)
  assert.match(sql, /google_contact_mappings\.company_id/)
})

test('module route is present under Relationship but seller path allow-list remains unexpanded', async () => {
  const shell = await readFile(new URL('../components/app-shell.tsx', import.meta.url), 'utf8')
  assert.match(shell, /\['Contatos', '\/contatos'\]/)
  const sellerAllow = shell.match(/const sellerAllowedPaths = new Set\(\[([^\]]+)\]\)/)?.[1] ?? ''
  assert.doesNotMatch(sellerAllow, /'\/contatos'/)
})

test('CRUD actions require tenant context and use transactional save/delete functions', async () => {
  const actions = await readFile(new URL('../app/contatos/actions.ts', import.meta.url), 'utf8')
  const api = await readFile(new URL('../app/api/contacts/route.ts', import.meta.url), 'utf8')
  assert.match(actions, /requireTenantContext\(\)/)
  assert.match(actions, /rpc\('save_crm_contact_bundle'/)
  assert.match(actions, /rpc\('delete_crm_contact'/)
  assert.match(actions, /archiveContactCategory/)
  assert.match(api, /requireTenantContext\(\)/)
  assert.match(api, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(api, /private, no-store/)
})
