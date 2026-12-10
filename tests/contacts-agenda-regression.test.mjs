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

test('Google status checks the authenticated CRM tenant then returns disabled before Google storage', async () => {
  const server = await read('lib/contacts/google-integration.server.ts')
  const start = server.indexOf('export async function getContactsGoogleStatus(')
  const end = server.indexOf('\nfunction googlePersonUrl', start)
  const status = server.slice(start, end)
  assert.ok(status.indexOf('await resolveTenantContext(session)') < status.indexOf('if (!activationReady) return'))
  assert.ok(status.indexOf('if (!activationReady) return') < status.indexOf("session.from('google_contacts_accounts')"))
  assert.match(status, /session\.from\('google_contacts_accounts'\)/)
  assert.doesNotMatch(status, /getContactsGoogleContext\(|createContactsServiceClient\(/)
  assert.match(status, /diagnostics\.record\('status_gate'/)
  assert.match(status, /configurationRequirements: config\.requirements/)
  assert.match(status, /activationReady: false/)
})

test('local contact saves use the session RPC and delegate edit history verification to the transaction', async () => {
  const actions = await read('app/contatos/actions.ts')
  const save = actions.slice(actions.indexOf('export async function saveContact'), actions.indexOf('export async function deleteContact'))
  const rpc = save.indexOf("supabase.rpc('save_crm_contact_bundle'")
  assert.ok(rpc >= 0)
  assert.doesNotMatch(save, /createContactsServiceClient|google_contact_mappings|google_contact_sync_queue/)
  assert.match(save, /googleSyncEnabled && input\.syncPreference === 'bidirectional' \? 'bidirectional' : 'local_only'/)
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
  assert.match(workspace, /<ContactsGoogleSync moduleReady=\{setupReady\}/)
  assert.match(google, /canConnectGoogle\(integrationState\)/)
  assert.match(google, /disabled=\{busy \|\| !moduleReady \|\| !status\.activationReady\}/)
  assert.match(workspace, /googleSyncEnabled \? <label>Preferência Google/)
  assert.match(localActions, /googleSyncEnabled && input\.syncPreference === 'bidirectional' \? 'bidirectional' : 'local_only'/)
  assert.match(localActions, /CONTACTS_GOOGLE_SYNC_ENABLED === 'true' \? mode : 'crm_only'/)
  assert.doesNotMatch(localActions, /createContactsServiceClient|google_contact_mappings|google_contact_sync_queue/)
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

test('favorite changes use the authenticated tenant-scoped update and touch only is_favorite', async () => {
  const actions = await read('app/contatos/actions.ts')
  const action = actions.slice(actions.indexOf('export async function setContactFavorite'), actions.indexOf('export async function deleteContact'))
  assert.match(action, /requireTenantContext\(\)/)
  assert.match(action, /createClient\(\)/)
  assert.match(action, /\.update\(\{ is_favorite: favorite \}\)/)
  assert.match(action, /\.eq\('id', contactId\)/)
  assert.match(action, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(action, /\.is\('deleted_at', null\)/)
  assert.doesNotMatch(action, /createContactsServiceClient|save_crm_contact_bundle|organization_name|display_name|sync_preference/)
  assert.match(action, /\.select\('id'\)[\s\S]*?\.maybeSingle\(\)/)
})

test('favorite list control reports marked state and refreshes only after successful persistence', async () => {
  const workspace = await read('components/contacts-workspace.tsx')
  const toggle = workspace.slice(workspace.indexOf('function toggleFavorite'), workspace.indexOf('function unlink'))
  assert.match(toggle, /setContactFavorite\(contact\.id, !contact\.is_favorite\)/)
  assert.match(toggle, /if \(result\.ok\) refresh\(\)/)
  assert.doesNotMatch(toggle, /saveContact\(/)
  assert.match(workspace, /aria-pressed=\{contact\.is_favorite\}/)
  assert.match(workspace, /Adicionar aos favoritos de/)
  assert.match(workspace, /Remover dos favoritos de/)
  assert.match(workspace, /\{contact\.is_favorite \? 'Remover dos favoritos' : 'Adicionar aos favoritos'\}/)
})

test('transactional edit RPC validates active membership and serializes Google history checks', async () => {
  const migration = await read('supabase/migrations/202612080001_contacts_transactional_local_edit.sql')
  assert.match(migration, /security definer set search_path=pg_catalog,public,auth/)
  assert.match(migration, /public\.current_crm_company_id\(\)/)
  assert.match(migration, /public\.is_crm_admin\(\)/)
  assert.match(migration, /m\.user_id=v_user and m\.company_id=v_company and m\.active/)
  assert.match(migration, /m\.role in \('owner','admin'\)/)
  assert.match(migration, /for share of m,c/)
  assert.match(migration, /has_table_privilege\(current_user,'public\.google_contact_mappings','SELECT'\)/)
  assert.match(migration, /r\.rolsuper or r\.rolbypassrls/)
  assert.match(migration, /errcode='P0C06'/)
  assert.match(migration, /and \(c\.created_by=v_user or c\.visibility='company'\)[\s\S]*?for update/)
  assert.match(migration, /google_contact_mappings m[\s\S]*?order by m\.id for update/)
  assert.match(migration, /google_contact_sync_queue q[\s\S]*?order by q\.id for update/)
  assert.match(migration, /errcode='P0C01'/)
  assert.match(migration, /errcode='P0C02'/)
  assert.doesNotMatch(migration, /set status='cancelled'|set contact_id=null|set suppressed=true/)
  assert.match(migration, /from public,anon,authenticated,service_role;[\s\S]*?to authenticated;/)
})

test('favorite direct update remains authorized by the existing table grant and RLS policy', async () => {
  const base = await read('supabase/migrations/202611300002_contacts_module.sql')
  const action = await read('app/contatos/actions.ts')
  assert.match(base, /grant select,insert,update,delete on public\.crm_contact_categories,public\.crm_contacts/)
  assert.match(base, /create policy crm_contacts_update_owner_or_shared[\s\S]*?created_by=auth\.uid\(\) or visibility='company'/)
  assert.match(base, /with check\(public\.is_crm_admin\(\) and company_id=public\.current_crm_company_id\(\)[\s\S]*?source='crm'[\s\S]*?sync_preference='local_only'[\s\S]*?sync_status='local_only'/)
  const favorite = action.slice(action.indexOf('export async function setContactFavorite'), action.indexOf('export async function deleteContact'))
  assert.match(favorite, /\.update\(\{ is_favorite: favorite \}\)/)
  assert.match(favorite, /createClient\(\)/)
})

test('transactional local edits keep existing signature and preserve mappings and queue history', async () => {
  const migration = await read('supabase/migrations/202612080001_contacts_transactional_local_edit.sql')
  const rollback = await read('preparacao-migrations/contacts-s5c4f/rollback_202612080001_contacts_transactional_local_edit.sql')
  assert.match(migration, /save_crm_contact_bundle\(\s*p_contact_id uuid, p_display_name text, p_organization_name text/)
  assert.match(migration, /sync_preference='local_only'[\s\S]*?google_contact_mappings[\s\S]*?google_contact_sync_queue[\s\S]*?is_google_managed/)
  assert.match(migration, /contact_google_history_conflict/)
  assert.match(migration, /from public,anon,authenticated,service_role/)
  assert.match(rollback, /set status='cancelled'/)
  assert.match(rollback, /set contact_id=null,suppressed=true,sync_enabled=false/)
  assert.match(rollback, /Use somente após reverter a aplicação/)
})

test('transactional edit errors have safe user-facing messages', () => {
  assert.equal(classifyContactsQueryError({ code: 'P0C01' }), 'contacts_google_history_conflict')
  assert.equal(classifyContactsQueryError({ code: 'P0C02' }), 'contacts_sync_in_progress')
  assert.equal(classifyContactsQueryError({ code: 'P0C03' }), 'contacts_google_read_only')
  assert.equal(classifyContactsQueryError({ code: 'P0C06' }), 'contacts_history_unavailable')
  assert.match(contactsErrorMessage('contacts_google_history_conflict'), /histórico Google/)
  assert.match(contactsErrorMessage('contacts_sync_in_progress'), /sincronização/)
})

test('private edit authorization remains tenant and owner scoped in the save RPC', async () => {
  const migration = await read('supabase/migrations/202611300002_contacts_module.sql')
  const rpcStart = migration.indexOf('create or replace function public.save_crm_contact_bundle(')
  const rpcEnd = migration.indexOf('\n$$;', rpcStart)
  const rpc = migration.slice(rpcStart, rpcEnd)
  assert.match(rpc, /v_company uuid := public\.current_crm_company_id\(\)/)
  assert.match(rpc, /v_user uuid := auth\.uid\(\)/)
  assert.match(rpc, /where id=p_contact_id and company_id=v_company and deleted_at is null\s+and \(created_by=v_user or visibility='company'\)/)
  assert.match(rpc, /if v_contact is null then raise exception 'contact not found'/)
})

test('local edit no longer depends on the service client and fails safely on Google history', async () => {
  const actions = await read('app/contatos/actions.ts')
  const diagnostics = await read('lib/contacts/diagnostics.mjs')
  const save = actions.slice(actions.indexOf('export async function saveContact'), actions.indexOf('export async function setContactFavorite'))
  const migration = await read('supabase/migrations/202612080001_contacts_transactional_local_edit.sql')
  assert.doesNotMatch(save, /createContactsServiceClient|google_contact_mappings|google_contact_sync_queue/)
  assert.match(migration, /google_contact_mappings[\s\S]*?google_contact_sync_queue[\s\S]*?contact_google_history_conflict/)
  assert.match(diagnostics, /contacts_google_history_conflict/)
})

test('contact action icons, category action, pagination and selection retain dark theme contrast', async () => {
  const workspace = await read('components/contacts-workspace.tsx')
  const css = await read('components/contacts-workspace.module.css')
  assert.match(workspace, /function ContactActionIcon/)
  assert.match(workspace, /<ContactActionIcon name="view" \/>/)
  assert.match(workspace, /<ContactActionIcon name="edit" \/>/)
  assert.match(workspace, /<ContactActionIcon name="delete" \/>/)
  assert.match(workspace, /aria-label=\{`Editar contato \$\{contact\.display_name\}`\}/)
  assert.match(workspace, /styles\.categoryAddButton/)
  assert.match(css, /\.dark-theme\) \.pagination\{border-top-color:#354963\}/)
  assert.match(css, /\.dark-theme\) \.selectContact input\{color-scheme:dark;accent-color:#7cb7ff\}/)
  assert.match(css, /\.actions \.actionFavorite\[aria-pressed="true"\]/)
  assert.match(css, /\.actions \.actionFavorite\[aria-pressed="false"\]/)
})
