import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  canConnectGoogle,
  classifyContactsQueryError,
  contactCommercialLinkName,
  contactsErrorMessage,
  getContactsErrorCode,
  googleIntegrationState,
} from '../lib/contacts/diagnostics.mjs'
import { resolveContactCategoryId, validateContactMethods } from '../lib/contacts/contact-utils.mjs'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('agenda query uses the real lead-to-people relation and keeps optional commercial embeds', async () => {
  const api = await read('app/api/contacts/route.ts')
  const migration = await read('supabase/migrations/202610290001_initial_schema.sql')
  const contactsMigration = await read('supabase/migrations/202611300002_contacts_module.sql')
  assert.match(migration, /create table public\.leads \([\s\S]*?person_id uuid references public\.people\(id\)/)
  assert.match(contactsMigration, /crm_contact_links_lead_company_fk foreign key\(lead_id,company_id\)[\s\S]*?references public\.leads\(id,company_id\)/)
  assert.match(api, /crm_contact_links\(customer_id,lead_id,accountant_id,customers\(id,people\(name,trade_name\)\),leads\(id,person_id,people\(name,trade_name\)\),accountants\(id,name\)\)/)
  assert.doesNotMatch(api, /leads\(id,company_name,contact_name\)/)
  assert.match(api, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(api, /crm_contact_categories\(name\)/)
  assert.match(api, /crm_contact_methods\(id,kind,value,label,is_primary,is_whatsapp,position\)/)
  assert.match(api, /is_favorite/)
  assert.match(api, /\.range\(from, from \+ size - 1\)/)
})
test('linked and unlinked contacts retain customer, lead, and accountant labels safely', () => {
  assert.equal(contactCommercialLinkName(null), null)
  assert.equal(contactCommercialLinkName({}), null)
  assert.equal(contactCommercialLinkName({ customer_id: 'c1', customers: { people: { name: 'Ana', trade_name: 'Ana Ltda.' } } }), 'Ana Ltda.')
  assert.equal(contactCommercialLinkName({ lead_id: 'l1', leads: { person_id: 'p1', people: { name: 'Bruno', trade_name: null } } }), 'Bruno')
  assert.equal(contactCommercialLinkName({ lead_id: 'l2', leads: { person_id: null, people: null } }), null)
  assert.equal(contactCommercialLinkName({ accountant_id: 'a1', accountants: { name: 'Escritório Sul' } }), 'Escritório Sul')
})

test('new local contact submits the visible first category instead of an empty UUID', async () => {
  const categories = [{ id: 'category-clients', name: 'Clientes' }, { id: 'category-other', name: 'Outros' }]
  assert.equal(resolveContactCategoryId('', categories), 'category-clients')
  assert.equal(resolveContactCategoryId('category-other', categories), 'category-other')
  assert.equal(resolveContactCategoryId('stale-category', categories), 'category-clients')
  const workspace = await read('components/contacts-workspace.tsx')
  const action = await read('app/contatos/actions.ts')
  assert.match(workspace, /categoryId: resolveContactCategoryId\(initial\?\.categoryId, categories\)/)
  assert.match(workspace, /value=\{form\.categoryId\}/)
  assert.match(workspace, /saveContact\(\{ \.\.\.form, categoryId, tags \}\)/)
  assert.match(action, /if \(!categoryId\) return \{ ok: false, message: 'Selecione uma categoria para o contato\.'/)
})

test('the reported channels validate with one WhatsApp phone and one email', () => {
  assert.deepEqual(validateContactMethods([
    { kind: 'phone', value: '+55 (11) 99999-9999', primary: true, whatsapp: true },
    { kind: 'email', value: 'teste@example.test', primary: true, whatsapp: false },
  ]), { ok: true, message: '' })
})

test('an empty category UUID is classified as invalid input, not a generic contact query failure', () => {
  assert.equal(classifyContactsQueryError({ code: '22P02' }), 'contacts_invalid_identifier')
  assert.match(contactsErrorMessage('contacts_invalid_identifier'), /categoria ou o cadastro relacionado/i)
})

test('Google status checks the authenticated CRM tenant then returns disabled before service storage', async () => {
  const server = await read('lib/contacts/google-integration.server.ts')
  const start = server.indexOf('export async function getContactsGoogleStatus()')
  const end = server.indexOf('\n}\n', start)
  const status = server.slice(start, end)
  assert.ok(status.indexOf('await resolveTenantContext(session)') < status.indexOf('if (!activationReady) return'))
  assert.ok(status.indexOf('if (!activationReady) return') < status.indexOf('getContactsGoogleContext(undefined'))
  assert.match(status, /configurationRequirements: config\.requirements/)
  assert.match(status, /activationReady: false/)
})

test('a new local contact bypasses Google history service preflight while edits retain the mapping guard', async () => {
  const actions = await read('app/contatos/actions.ts')
  const save = actions.slice(actions.indexOf('export async function saveContact'), actions.indexOf('export async function deleteContact'))
  const guard = save.indexOf("if (!googleSyncEnabled && input.id)")
  const client = save.indexOf('createContactsServiceClient()')
  const rpc = save.indexOf("supabase.rpc('save_crm_contact_bundle'")
  assert.ok(guard >= 0 && client > guard && rpc > client)
  assert.match(save, /outcomeUnknown \? 'unknown' : 'not-saved'/)
  assert.match(save, /revalidation\.failed-after-write/)
})

test('narrow contact editor layouts keep the primary and WhatsApp checkboxes visible', async () => {
  const css = await read('components/contacts-workspace.module.css')
  assert.doesNotMatch(css, /\.methodRow \.check:nth-last-of-type\(1\)\s*\{\s*display\s*:\s*none/i)
  assert.match(css, /@media\(max-width:700px\)[\s\S]*?\.methodRow \.check\{grid-column:auto\}/)
})

test('commercial lookup searches related people and scopes customers, leads, and accountants to the tenant', async () => {
  const route = await read('app/api/contacts/commercial-options/route.ts')
  const workspace = await read('components/contacts-workspace.tsx')
  assert.match(route, /from\('people'\).*\.eq\('company_id', tenant\.companyId\)/s)
  assert.match(route, /from\('leads'\)\.select\('id,person_id,people\(name,trade_name\)'\)/)
  assert.match(route, /\.in\('person_id', personIds\)/)
  assert.match(route, /from\('customers'\).*\.eq\('company_id', tenant\.companyId\)/s)
  assert.match(route, /from\('accountants'\).*\.eq\('company_id', tenant\.companyId\)/s)
  assert.doesNotMatch(route, /company_name|contact_name/)
  assert.match(workspace, /contactCommercialLinkName\(link\)/)
})

test('query failures are classified without logging raw errors or personal data', async () => {
  assert.equal(classifyContactsQueryError({ code: '42P01' }), 'contacts_structure_unavailable')
  assert.equal(classifyContactsQueryError({ code: '42703' }), 'contacts_column_unavailable')
  assert.equal(classifyContactsQueryError({ code: 'PGRST200' }), 'contacts_relationship_unavailable')
  assert.equal(classifyContactsQueryError({ code: 'PGRST201' }), 'contacts_relationship_unavailable')
  assert.equal(classifyContactsQueryError({ code: '42501' }), 'contacts_permission_denied')
  assert.equal(classifyContactsQueryError({ code: '08006' }), 'contacts_communication_failed')
  assert.equal(classifyContactsQueryError({ code: 'XX999', message: 'private contact data' }), 'contacts_query_failed')
  assert.equal(getContactsErrorCode({ code: 'XX999', message: 'private contact data' }), 'XX999')
  assert.equal(getContactsErrorCode({ code: 'bad-code', message: 'secret' }), 'UNKNOWN')
  assert.match(contactsErrorMessage('contacts_query_failed'), /consultar os contatos/i)
  assert.doesNotMatch(contactsErrorMessage('contacts_column_unavailable'), /migration.*n[aã]o foi aplicada/i)

  const api = await read('app/api/contacts/route.ts')
  const page = await read('app/contatos/page.tsx')
  assert.match(api, /contacts\.list\.failed.*diagnosticCode/s)
  assert.match(page, /contacts\.categories\.initialize\.failed/)
  assert.match(page, /contacts\.categories\.list\.failed/)
  assert.doesNotMatch(api, /console\.error\([^\n]*(?:message|details|data|token|cookie)/i)
})

test('local agenda stays separate from OAuth and the disabled Google feature flag', async () => {
  assert.equal(googleIntegrationState({ status: { connected: false, activationReady: false, configurationReady: false } }), 'disabled')
  assert.equal(canConnectGoogle('disabled'), false)
  assert.equal(googleIntegrationState({ status: { connected: false, activationReady: true, configurationReady: false } }), 'oauth_incomplete')
  assert.equal(canConnectGoogle('oauth_incomplete'), false)
  assert.equal(googleIntegrationState({ status: { connected: false, activationReady: true, configurationReady: true } }), 'awaiting_authorization')
  assert.equal(canConnectGoogle('awaiting_authorization'), true)
  assert.equal(googleIntegrationState({ status: { connected: true, activationReady: true, configurationReady: true } }), 'connected')
  assert.equal(googleIntegrationState({ status: { connected: true, activationReady: false, configurationReady: true } }), 'connected_disabled')
  assert.equal(googleIntegrationState({ failed: true }), 'communication_failed')

  const localApi = await read('app/api/contacts/route.ts')
  const localActions = await read('app/contatos/actions.ts')
  const workspace = await read('components/contacts-workspace.tsx')
  const google = await read('components/contacts-google-sync.tsx')
  const server = await read('lib/contacts/google-integration.server.ts')
  const exampleEnv = await read('.env.example')
  assert.doesNotMatch(localApi, /CONTACTS_GOOGLE_SYNC_ENABLED|GMAIL_CLIENT_ID|GOOGLE_CONTACTS_REDIRECT_URI/)
  assert.doesNotMatch(localActions, /GMAIL_CLIENT_ID|GOOGLE_CONTACTS_REDIRECT_URI/)
  assert.match(workspace, /<ContactsGoogleSync enabled=\{setupReady\}/)
  assert.match(google, /canConnectGoogle\(integrationState\)/)
  assert.match(google, /disabled=\{busy \|\| !enabled \|\| !status\.activationReady\}/)
  assert.match(workspace, /googleSyncEnabled \? <label>Preferência Google/)
  assert.match(localActions, /googleSyncEnabled && input\.syncPreference === 'bidirectional' \? 'bidirectional' : 'local_only'/)
  assert.match(localActions, /CONTACTS_GOOGLE_SYNC_ENABLED === 'true' \? mode : 'crm_only'/)
  assert.match(localActions, /createContactsServiceClient\(\)/)
  assert.match(localActions, /google_contact_mappings'\)\.select\('id'\).*\.eq\('source', 'contacts'\)/s)
  assert.match(localActions, /google_contact_sync_queue'\)\.select\('id,status'\).*\.in\('status', \['pending', 'processing', 'reconcile', 'failed'\]\)/s)
  assert.match(localActions, /currentContact\.data\?\.sync_preference === 'bidirectional' \|\| mappings\.data\?\.length \|\| operations\.data\?\.length/)
  assert.match(localActions, /nenhum dado foi alterado/i)
  assert.match(exampleEnv, /^CONTACTS_GOOGLE_SYNC_ENABLED=false$/m)
  assert.match(server, /process\.env\.CONTACTS_GOOGLE_SYNC_ENABLED === 'true'/)
  assert.match(server, /configurationRequirements: config\.requirements/)
  assert.match(server, /clientIdPresent: Boolean\(clientId\)/)
  assert.match(server, /clientSecretPresent: Boolean\(clientSecret\)/)
  assert.match(server, /encryptionKeyPresent: Boolean\(encryptionKey\)/)
  assert.match(server, /redirectUriValid: validRedirect/)
  assert.doesNotMatch(server, /configurationRequirements:[^\n]*(?:clientSecret|encryptionKey|redirectUri),/)
})
