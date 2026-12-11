import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createPeopleOAuthState, verifyPeopleOAuthState } from '../lib/gmail/people-oauth.mjs'
import {
  CONTACTS_GOOGLE_RECOGNIZED_SCOPES, CONTACTS_GOOGLE_REQUIRED_SCOPES, CONTACTS_GOOGLE_SCOPES, GOOGLE_CONTACTS_SCOPES, buildGoogleContactPayload,
  classifyContactsApiStatus, collectGooglePeoplePages, mergeGoogleUserDefined, normalizeGooglePerson,
  createContactsGoogleAuthorizationParams, diagnoseContactsGoogleScopes, filterContactsGoogleScopes, hasContactsGooglePermissions, matchGoogleContactCandidates, normalizeContactsGoogleIdentity, normalizeContactsGoogleScopes, resolveContactsGoogleScopes,
  projectManagedContact, reconcileManagedContact, retryDelayMs, resolveAmbiguousCreateRetry,
} from '../lib/contacts/google-people.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('Contacts authorization requests OIDC identity and preserves People scopes', () => {
  assert.deepEqual(CONTACTS_GOOGLE_SCOPES, ['openid', 'email', GOOGLE_CONTACTS_SCOPES.contacts, GOOGLE_CONTACTS_SCOPES.otherContacts])
  assert.deepEqual(CONTACTS_GOOGLE_REQUIRED_SCOPES, ['openid', 'email', GOOGLE_CONTACTS_SCOPES.contacts])
  assert.ok(GOOGLE_CONTACTS_SCOPES.contacts.endsWith('/contacts'))
  assert.ok(GOOGLE_CONTACTS_SCOPES.otherContacts.endsWith('/contacts.other.readonly'))
})

test('normalizes Google returned scope aliases and accepts the optional other contacts permission as omitted', () => {
  assert.deepEqual(normalizeContactsGoogleScopes('openid email contacts contacts.other.readonly'), CONTACTS_GOOGLE_SCOPES)
  assert.deepEqual(normalizeContactsGoogleScopes(`openid email ${GOOGLE_CONTACTS_SCOPES.contacts}`), CONTACTS_GOOGLE_REQUIRED_SCOPES)
  assert.equal(hasContactsGooglePermissions(CONTACTS_GOOGLE_REQUIRED_SCOPES), true)
  assert.equal(hasContactsGooglePermissions(['openid', 'email', GOOGLE_CONTACTS_SCOPES.otherContacts]), false)
})

test('Google OIDC email scope alias is accepted without requiring the optional other contacts scope', () => {
  const granted = ['openid', 'https://www.googleapis.com/auth/userinfo.email', GOOGLE_CONTACTS_SCOPES.contacts]
  assert.deepEqual(normalizeContactsGoogleScopes(granted), CONTACTS_GOOGLE_REQUIRED_SCOPES)
  assert.equal(hasContactsGooglePermissions(granted), true)
  assert.deepEqual(normalizeContactsGoogleScopes(`openid email https://www.google.com/m8/feeds/`), CONTACTS_GOOGLE_REQUIRED_SCOPES)
  assert.ok(CONTACTS_GOOGLE_RECOGNIZED_SCOPES.includes('https://www.googleapis.com/auth/contacts.readonly'))
})

test('read-only contacts, Gmail-only scopes, and Gmail People scopes without Contacts write are insufficient', () => {
  const readonly = diagnoseContactsGoogleScopes(['openid', 'email', 'https://www.googleapis.com/auth/contacts.readonly'])
  assert.equal(readonly.contactsReadGranted, true)
  assert.equal(readonly.contactsWriteGranted, false)
  assert.deepEqual(readonly.missingRequiredScopes, ['contacts'])
  assert.equal(hasContactsGooglePermissions(['openid', 'email', 'https://www.googleapis.com/auth/contacts.readonly']), false)
  assert.equal(hasContactsGooglePermissions(['https://www.googleapis.com/auth/gmail.readonly']), false)
  assert.equal(hasContactsGooglePermissions(['openid', 'email', 'https://www.googleapis.com/auth/contacts.readonly', 'https://www.googleapis.com/auth/contacts.other.readonly']), false)
  assert.equal(hasContactsGooglePermissions(['openid', 'email', 'https://www.googleapis.com/auth/contacts', 'https://www.googleapis.com/auth/gmail.readonly']), true)
  assert.deepEqual(filterContactsGoogleScopes(['openid', 'email', GOOGLE_CONTACTS_SCOPES.contacts, GOOGLE_CONTACTS_SCOPES.otherContacts, 'https://www.googleapis.com/auth/gmail.readonly']), CONTACTS_GOOGLE_SCOPES)
})

test('authorization request encodes required and optional scopes with offline incremental consent', () => {
  const params = createContactsGoogleAuthorizationParams({ clientId: 'fake-client', redirectUri: 'https://crm.example/callback', state: 'fake-state' })
  assert.equal(params.get('scope'), CONTACTS_GOOGLE_SCOPES.join(' '))
  assert.equal(params.get('access_type'), 'offline')
  assert.equal(params.get('prompt'), 'consent')
  assert.equal(params.get('include_granted_scopes'), 'true')
  assert.equal(params.get('response_type'), 'code')
  assert.ok(params.toString().includes('scope=openid+email+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcontacts'))
})

test('scope diagnostics report only bounded permission booleans and allowlisted missing names', () => {
  const result = diagnoseContactsGoogleScopes([
    'openid', 'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/contacts.readonly', 'https://www.googleapis.com/auth/gmail.readonly',
  ], { scopeFieldPresent: false, scopeLookupHttpStatus: 200 })
  assert.deepEqual(result, {
    scopeFieldPresent: false, recognizedScopeCount: 3, contactsReadGranted: true, contactsWriteGranted: false,
    otherContactsGranted: false, identityGranted: true, missingRequiredScopes: ['contacts'], scopeLookupHttpStatus: 200,
  })
  assert.equal(result.missingRequiredScopes.some(value => value.includes('googleapis.com')), false)
})

test('missing token response scope queries tokeninfo and never assumes requested scopes were granted', async () => {
  let lookedUpToken = null
  const result = await resolveContactsGoogleScopes({ access_token: 'fake-token', scope: '' }, async token => {
    lookedUpToken = token
    return { ok: true, status: 200, scope: `openid email ${GOOGLE_CONTACTS_SCOPES.contacts}` }
  })
  assert.equal(lookedUpToken, 'fake-token')
  assert.equal(result.scopeFieldPresent, false)
  assert.equal(result.scopeLookupHttpStatus, 200)
  assert.deepEqual(result.scopes, CONTACTS_GOOGLE_REQUIRED_SCOPES)

  const failedLookup = await resolveContactsGoogleScopes({ access_token: 'fake-token' }, async () => ({ ok: false, status: 403, scope: CONTACTS_GOOGLE_SCOPES.join(' ') }))
  assert.deepEqual(failedLookup.scopes, [])
  assert.equal(failedLookup.scopeLookupHttpStatus, 403)
})

test('validates Google identity using stable subject and verified email claims', () => {
  assert.deepEqual(normalizeContactsGoogleIdentity({ sub: 'google-sub-123', email: ' Ana@Example.com ', email_verified: true }), { sub: 'google-sub-123', email: 'ana@example.com' })
  assert.equal(normalizeContactsGoogleIdentity({}), null)
  assert.equal(normalizeContactsGoogleIdentity({ email: 'ana@example.com', email_verified: true }), null)
  assert.equal(normalizeContactsGoogleIdentity({ sub: 'google-sub-123', email_verified: true }), null)
  assert.equal(normalizeContactsGoogleIdentity({ sub: 'google-sub-123', email: 'not-an-email', email_verified: true }), null)
  assert.equal(normalizeContactsGoogleIdentity({ sub: 'google-sub-123', email: 'ana@example.com', email_verified: false }), null)
})

test('OAuth state rejects tampering, expiration and cross-user or cross-company replay', () => {
  const now = 1_800_000_000_000
  const secret = 'a-test-secret-with-at-least-32-bytes'
  const identity = { userId: 'user-a', companyId: 'company-a', connectionId: 'independent-contacts-v1', secret, now }
  const { state, cookie } = createPeopleOAuthState(identity)
  const verify = overrides => verifyPeopleOAuthState({ cookie, state, ...identity, now: now + 1000, ...overrides })
  assert.equal(verify(), true)
  assert.equal(verify({ state: 'tampered' }), false)
  assert.equal(verify({ now: now + 600_001 }), false)
  assert.equal(verify({ userId: 'user-b' }), false)
  assert.equal(verify({ companyId: 'company-b' }), false)
})

test('normalizes a simulated person including organization, title, methods, marker and tombstone', () => {
  const person = normalizeGooglePerson({
    resourceName: 'people/c123', etag: 'e1', names: [{ displayName: 'Ana Lima' }],
    organizations: [{ name: 'Nexo', title: 'Contadora', department: 'Fiscal' }],
    emailAddresses: [{ value: ' ANA@EXAMPLE.COM ' }, { value: 'ana@example.com' }],
    phoneNumbers: [{ value: '+55 (11) 99999-1111' }],
    userDefined: [{ key: 'Nexo CRM Responsible', value: 'Ana' }],
    clientData: [{ key: 'nexo_crm_contact_id', value: 'local-id' }], metadata: { deleted: true },
  })
  assert.equal(person.display_name, 'Ana Lima')
  assert.equal(person.organization_name, 'Nexo')
  assert.equal(person.job_title, 'Contadora')
  assert.deepEqual(person.emails, ['ana@example.com'])
  assert.deepEqual(person.phones, ['+55 (11) 99999-1111'])
  assert.equal(person.responsible_name, 'Ana')
  assert.equal(person.marker, 'local-id')
  assert.equal(person.removed, true)
  assert.equal(normalizeGooglePerson({ resourceName: 'other/c123' }), null)
})

test('builds managed fields and preserves Google user-defined fields outside CRM management', () => {
  const person = buildGoogleContactPayload({ display_name: 'Ana Lima', organization_name: 'Nexo', responsible_name: 'Ana', job_title: 'Fiscal', department: 'Contábil', emails: ['ana@example.com'], phones: ['+5511999991111'] }, 'local-1')
  assert.equal(person.clientData[0].value, 'local-1')
  assert.equal(person.userDefined[0].key, 'Nexo CRM Responsible')
  const merged = mergeGoogleUserDefined([{ key: 'Google custom', value: 'keep' }, { key: 'Nexo CRM Responsible', value: 'old' }], person.userDefined)
  assert.deepEqual(merged, [{ key: 'Google custom', value: 'keep' }, person.userDefined[0]])
})

test('merges disjoint edits and detects overlapping field conflicts', () => {
  const base = projectManagedContact({ display_name: 'Ana', organization_name: 'A', emails: ['ana@example.com'], phones: [] })
  const local = { ...base, display_name: 'Ana Lima' }
  const remote = { ...base, organization_name: 'Nexo' }
  const disjoint = reconcileManagedContact(base, local, remote)
  assert.deepEqual(disjoint.conflicts, [])
  assert.equal(disjoint.merged.display_name, 'Ana Lima')
  assert.equal(disjoint.merged.organization_name, 'Nexo')
  const overlapping = reconcileManagedContact(base, local, { ...remote, display_name: 'Ana Souza' })
  assert.deepEqual(overlapping.conflicts, ['display_name'])
})

test('classifies Google API failures and applies bounded Retry-After delay', () => {
  assert.equal(classifyContactsApiStatus(401), 'reauthorization_required')
  assert.equal(classifyContactsApiStatus(403), 'permission_required')
  assert.equal(classifyContactsApiStatus(410, 'EXPIRED_SYNC_TOKEN'), 'sync_token_expired')
  assert.equal(classifyContactsApiStatus(429), 'quota_limited')
  assert.equal(classifyContactsApiStatus(503), 'temporary_failure')
  assert.equal(retryDelayMs({ attempt: 2, retryAfter: '60', maxDelayMs: 5000 }), 5000)
})

test('ambiguous Google create adopts its marker or holds for review without blind duplicate POST', () => {
  assert.equal(resolveAmbiguousCreateRetry('write_result_ambiguous', true), 'adopt_remote')
  assert.equal(resolveAmbiguousCreateRetry('write_result_ambiguous', false), 'hold_for_review')
  assert.equal(resolveAmbiguousCreateRetry('create_result_ambiguous_needs_review', false), 'hold_for_review')
  assert.equal(resolveAmbiguousCreateRetry(null, false), 'create')
})

test('manual queue reprocessing retains ambiguous-create marker state for another reconciliation pass', async () => {
  const service = await read('../lib/contacts/google-integration.server.ts')
  const reprocess = service.slice(service.indexOf('export async function reprocessFailedGoogleContactOperations'), service.indexOf('export async function previewGoogleContactsImport'))
  assert.match(reprocess, /\.in\('error_code', ambiguousCodes\)/)
  assert.match(reprocess, /heldForReconciliation/)
  assert.match(reprocess, /write_result_ambiguous.*create_result_ambiguous_needs_review/)
})

test('consumes all simulated People API pages and commits only the last sync token', async () => {
  const requested = []
  const consumed = []
  const pages = new Map([
    [null, { connections: [{ resourceName: 'people/a' }], nextPageToken: 'p2' }],
    ['p2', { connections: [{ resourceName: 'people/b' }], nextPageToken: 'p3' }],
    ['p3', { connections: [{ resourceName: 'people/c' }], nextSyncToken: 'cursor-final' }],
  ])
  const result = await collectGooglePeoplePages({
    fetchPage: async token => { requested.push(token); return pages.get(token) },
    itemsFromPage: page => page.connections,
    onItems: async items => consumed.push(...items),
  })
  assert.deepEqual(requested, [null, 'p2', 'p3'])
  assert.deepEqual(consumed.map(item => item.resourceName), ['people/a', 'people/b', 'people/c'])
  assert.equal(result.nextSyncToken, 'cursor-final')
  assert.equal(result.pageCount, 3)
})

test('expired cursor failure escapes page collection and never returns a replacement token', async () => {
  const failure = Object.assign(new Error('expired'), { code: 'sync_token_expired' })
  await assert.rejects(collectGooglePeoplePages({ fetchPage: async () => { throw failure }, itemsFromPage: page => page.items }), error => error.code === 'sync_token_expired')
  await assert.rejects(collectGooglePeoplePages({ fetchPage: async () => ({ items: [] }), itemsFromPage: page => page.items }), error => error.code === 'google_sync_cursor_missing')
})

test('email and phone matches are review suggestions only, never automatic merges', () => {
  const person = { emails: ['info@empresa.com'], phones: ['+5511999991111'] }
  const candidates = [{ id: 'crm-1', emails: ['INFO@EMPRESA.COM'], phones: ['5511999991111'] }]
  const result = matchGoogleContactCandidates(person, candidates)
  assert.equal(result.matches.length, 1)
  assert.equal(result.automatic, false)
})

test('uses separate callback, encrypted independent tokens, explicit sync gate and no external revocation', async () => {
  const service = await read('../lib/contacts/google-integration.server.ts')
  const gmail = await read('../lib/gmail/server.ts')
  const callbackFlow = await read('../lib/contacts/google-oauth-callback.mjs')
  assert.match(service, /\/api\/contatos\/google\/callback/)
  assert.match(service, /GOOGLE_CONTACTS_REDIRECT_URI/)
  assert.match(service, /createContactsGoogleAuthorizationParams\(/)
  assert.match(service, /resolveContactsGoogleScopes\(tokens/)
  assert.match(service, /process\.env\.CONTACTS_GOOGLE_SYNC_ENABLED === 'true'/)
  assert.match(service, /contactsSyncEnabled\(\).*contacts-sync-disabled/)
  assert.match(service, /verifyPeopleOAuthState\(/)
  assert.match(service, /getContactsGoogleContext\(\)/)
  assert.match(service, /runContactsGoogleOAuthCallback\(request/)
  assert.match(callbackFlow, /identity/)
  assert.match(service, /normalizeIdentity: normalizeContactsGoogleIdentity/)
  assert.match(callbackFlow, /identity-verification-failed/)
  assert.match(callbackFlow, /contacts-permission-denied/)
  assert.match(service, /redirectUri: config\.redirectUri/)
  assert.ok(service.indexOf("if (!contactsSyncEnabled()) return Response.redirect(callbackRedirect(requestUrl, 'contacts-sync-disabled'))") < service.indexOf('const config = getContactsGoogleConfig()', service.indexOf('export async function beginContactsGoogleOAuth')))
  assert.ok(callbackFlow.indexOf("if (!enabled)") < callbackFlow.indexOf("dependencies.exchangeCode"))
  assert.match(service, /url\.pathname === callbackPath/)
  assert.match(callbackFlow, /config\.redirectUri !== `\$\{requestUrl\.origin\}\/api\/contatos\/google\/callback`/)
  const begin = service.slice(service.indexOf('export async function beginContactsGoogleOAuth'), service.indexOf('function readStateCookie'))
  assert.ok(begin.indexOf("if (!contactsSyncEnabled())") < begin.indexOf('getContactsGoogleContext()'))
  const callback = service.slice(service.indexOf('export async function handleContactsGoogleOAuthCallback'), service.indexOf('export async function getContactsGoogleStatus'))
  assert.match(callback, /runContactsGoogleOAuthCallback/)
  assert.match(service, /sync_token_expired/)
  assert.match(service, /runPull\(context as NonNullableContext, source\)/)
  assert.match(service, /encryptToken: encryptGmailToken/)
  assert.match(service, /google_contacts_accounts/)
  assert.match(service, /CONTACTS_GOOGLE_SYNC_ENABLED/)
  assert.match(service, /requireContactsSyncEnabled\(\)/)
  assert.doesNotMatch(service, /oauth2\.googleapis\.com\/revoke/)
  assert.match(service, /requireContactsSyncEnabled\(\)/)
  assert.match(service, /GOOGLE_CONTACTS_REDIRECT_URI/)
  assert.match(gmail, /gmail\.readonly/)
  assert.match(gmail, /gmail\.send/)
  assert.doesNotMatch(gmail, /auth\/contacts(?:\.other\.readonly)?['"]?/)
  assert.match(gmail, /'openid'/)
  assert.match(gmail, /'email'/)
  const callbackRoute = await read('../app/api/contatos/google/callback/route.ts')
  assert.match(callbackRoute, /handleContactsGoogleOAuthCallback/)
  assert.match(service, /\/api\/contatos\/google\/callback/)
})

test('server migration separates owner-scoped queue, rate limits and deletion modes', async () => {
  const sql = await read('../supabase/migrations/202611300002_contacts_module.sql')
  const rollback = await read('../supabase/migrations/rollback_202611300002_contacts_module.sql')
  assert.match(sql, /enable row level security/i)
  assert.match(sql, /reserve_google_contacts_request/)
  assert.match(sql, /claim_google_contacts_sync_queue/)
  assert.match(sql, /skip locked/i)
  assert.match(sql, /crm_only.*crm_and_google.*unlink_google/s)
  assert.match(sql, /revoke all on function public\.save_crm_contact_bundle/i)
  assert.match(rollback, /google_contact_sync_queue/i)
  assert.match(rollback, /customers, leads, accountants, people/i)
})

test('old coupled Gmail draft is archived outside the ordered migration folder', async () => {
  const { access } = await import('node:fs/promises')
  await access(new URL('../preparacao-migrations/archived-drafts/people-s3-v1/202611300001_google_people_contacts.sql', import.meta.url))
  const route = await read('../app/api/contatos/google/sync/route.ts')
  assert.match(route, /runGoogleContactsSync/)
})

test('import and sync routes are private responses; Gmail routes stay separate', async () => {
  const status = await read('../app/api/contatos/google/status/route.ts')
  const importPreview = await read('../app/api/contatos/google/import/preview/route.ts')
  const confirm = await read('../app/api/contatos/google/import/confirm/route.ts')
  const disconnect = await read('../app/api/contatos/google/disconnect/route.ts')
  for (const source of [status, importPreview, confirm, disconnect]) assert.match(source, /private, no-store/)
  assert.match(confirm, /body\.confirmed !== true/)
  const workspace = await read('../components/contacts-google-sync.tsx')
  assert.match(workspace, /Revisar e mesclar/)
  assert.match(workspace, /Aplicar mesclagem revisada/)
  assert.match(disconnect, /disconnectGoogleContacts/)
})
