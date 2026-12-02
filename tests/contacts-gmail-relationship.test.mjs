import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('Gmail recipient search includes visible standalone contacts and remains bounded/private', () => {
  const route = read('app/api/gmail/people/recipients/route.ts')
  assert.match(route, /from\('crm_contacts'\)/)
  assert.match(route, /from\('crm_contact_methods'\)/)
  assert.match(route, /is\('deleted_at', null\)/)
  assert.match(route, /mergeRecipientSuggestions\(\[agendaCandidates, crmCandidates, accountants\], 20\)/)
  assert.doesNotMatch(route, /people\.googleapis\.com|search_google_people_contacts/)
  assert.match(route, /private, no-store/)
  assert.doesNotMatch(route, /people\/me\/connections|people\.connections\.list/)
})

test('Contacts agenda no longer preloads commercial tables and link lookup is tenant scoped and bounded', () => {
  const page = read('app/contatos/page.tsx')
  const lookup = read('app/api/contacts/commercial-options/route.ts')
  assert.doesNotMatch(page, /limit\(500\)|from\('customers'\)|from\('leads'\)|from\('accountants'\)/)
  assert.match(lookup, /requireTenantContext\(\)/)
  assert.match(lookup, /eq\('company_id', tenant\.companyId\)/)
  assert.match(lookup, /limit\(12\)|limit\(8\)/)
  assert.match(lookup, /Cache-Control': 'private, no-store'/)
})

test('Commercial save action is a user-confirmed editable preview and links without merging or deleting records', () => {
  const button = read('components/save-to-contacts-button.tsx')
  const actions = read('app/contatos/actions.ts')
  assert.match(button, /Prévia editável/)
  assert.match(button, /Possíveis contatos existentes/)
  assert.match(button, /linkCommercialRecord\(contactId, type, recordId\)/)
  assert.match(actions, /export async function linkCommercialRecord/)
  assert.match(actions, /eq\('company_id', tenant\.companyId\)/)
  assert.match(actions, /crm_contact_links'\)\.insert/)
  assert.doesNotMatch(button, /window\.location\.assign\(`https:\/\/wa\.me/)
})

test('Contact links can be removed independently while CRM records remain', () => {
  const actions = read('app/contatos/actions.ts')
  const ui = read('components/contacts-workspace.tsx')
  assert.match(actions, /export async function unlinkCommercialRecord/)
  assert.match(actions, /crm_contact_links'\)\.delete/)
  assert.match(ui, /Remover somente o vínculo\? O cadastro comercial e seu histórico serão preservados/)
  assert.match(ui, /Remover vínculo/)
})

test('Email action opens Gmail compose with a selected address and does not send', () => {
  const page = read('app/email/page.tsx')
  const gmail = read('components/gmail-workspace.tsx')
  const contacts = read('components/contacts-workspace.tsx')
  assert.match(contacts, /\/email\?compose=1&to=/)
  assert.match(page, /initialRecipient/)
  assert.match(gmail, /recipientHandoffConsumed/)
  assert.match(gmail, /setCompose\(true\)/)
  assert.match(gmail, /setRecipients\(\{ to: \[\{ email: initialRecipient/)
})

test('Contacts and commercial modules expose the relationship action without changing sellers', () => {
  for (const file of ['app/clientes/page.tsx', 'app/leads/page.tsx', 'app/contadores/page.tsx']) {
    const source = read(file)
    assert.match(source, /SaveToContactsButton/)
  }
  assert.match(read('components/save-to-contacts-button.tsx'), /Salvar na agenda/)
  const sellerPolicy = read('supabase/migrations/202611300002_contacts_module.sql')
  assert.match(sellerPolicy, /public\.is_crm_admin\(\)/)
})

test('Contact channel picker supports phone calls, WhatsApp, Gmail compose, and copying each address', () => {
  const ui = read('components/contacts-workspace.tsx')
  assert.match(ui, /href=\{"tel:"/)
  assert.match(ui, /window\.open\(`https:\/\/wa\.me\//)
  assert.match(ui, /window\.location\.assign\(`/)
  assert.match(ui, /navigator\.clipboard\.writeText\(method\.value\)/)
  assert.match(ui, /setCopyStatus\("Telefone copiado\."\)/)
  assert.match(ui, /setCopyStatus\("E-mail copiado\."\)/)
})

test('Contact actions have local color classes with dark-theme variants', () => {
  const ui = read('components/contacts-workspace.tsx')
  const css = read('components/contacts-workspace.module.css')
  for (const action of ['actionWhatsApp', 'actionEmail', 'actionView', 'actionEdit', 'actionDelete', 'actionFavorite']) assert.match(ui, new RegExp(`styles\\.${action}`))
  assert.match(css, /\.actions \.actionWhatsApp/)
  assert.match(css, /\.actions \.actionEmail/)
  assert.match(css, /\.actions \.actionView/)
  assert.match(css, /\.actions \.actionDelete/)
  assert.match(css, /:global\(\.dark-theme\).*\.actionWhatsApp/)
})

test('Commercial preview builds a local contact and a link without bulk importing CRM records', () => {
  const button = read('components/save-to-contacts-button.tsx')
  const page = read('app/contatos/page.tsx')
  assert.match(button, /Prévia editável/)
  assert.match(button, /linkType: type, linkId: recordId/)
  assert.match(button, /dados não serão mesclados automaticamente/)
  assert.doesNotMatch(page, /limit\(500\)/)
})
