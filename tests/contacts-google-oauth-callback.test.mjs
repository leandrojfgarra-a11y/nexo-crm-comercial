import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { runContactsGoogleOAuthCallback } from '../lib/contacts/google-oauth-callback.mjs'
import { createContactsGoogleOAuthDiagnostics } from '../lib/contacts/google-oauth-callback.mjs'
import { GOOGLE_OAUTH_RETURN_CODES, removeProcessedGoogleOAuthReturn } from '../lib/contacts/google-oauth-return.mjs'
import { diagnoseContactsGoogleScopes, hasContactsGooglePermissions } from '../lib/contacts/google-people.mjs'

const SECRET_FIXTURES = {
  authorizationCode: 'fake-authorization-code-sensitive',
  state: 'fake-oauth-state-sensitive',
  accessToken: 'fake-access-token-sensitive',
  refreshToken: 'fake-refresh-token-sensitive',
  email: 'private.user@example.invalid',
  subject: 'fake-google-subject-sensitive',
  cookie: 'fake-session-cookie-sensitive',
}

function makeDependencies(overrides = {}) {
  const events = []
  const calls = []
  const logger = {
    info: (event, data) => events.push({ level: 'info', event, data }),
    error: (event, data) => events.push({ level: 'error', event, data }),
  }
  const dependencies = {
    correlationId: '08f96096-8f93-4d71-8100-0c3e35fb01d7',
    logger,
    stateCookieName: 'nexo_contacts_google_oauth_state',
    getConfig: () => ({ configured: true, redirectUri: 'https://crm.example/api/contatos/google/callback', clientId: 'fake-client-id', clientSecret: 'fake-client-secret' }),
    isEnabled: () => true,
    createSession: async () => { calls.push('session'); return { kind: 'session' } },
    resolveTenant: async () => { calls.push('tenant'); return { userId: 'fake-user-id', companyId: 'fake-company-id' } },
    createServiceClient: async () => { calls.push('service'); return { kind: 'service' } },
    checkPrivilegedAccess: async () => { calls.push('privileged-check') },
    readStateCookie: () => 'fake-signed-state-cookie',
    verifyState: () => true,
    exchangeCode: async () => { calls.push('exchange'); return { ok: true, status: 200, tokens: { access_token: SECRET_FIXTURES.accessToken, refresh_token: SECRET_FIXTURES.refreshToken, expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/contacts' } } },
    getGrantedScopes: async () => ({ scopes: ['openid', 'email', 'https://www.googleapis.com/auth/contacts'], scopeFieldPresent: true }),
    diagnoseScopes: diagnoseContactsGoogleScopes,
    hasRequiredScopes: hasContactsGooglePermissions,
    fetchIdentity: async () => ({ ok: true, status: 200, profile: { sub: SECRET_FIXTURES.subject, email: SECRET_FIXTURES.email, email_verified: true } }),
    normalizeIdentity: profile => profile?.sub && profile?.email_verified ? { sub: profile.sub, email: profile.email } : null,
    encryptToken: async () => 'encrypted-fake-token',
    findExisting: async () => ({ data: null, error: null }),
    deactivatePrior: async () => {},
    saveAccount: async () => { calls.push('save-account'); return { id: 'fake-account-id' } },
    confirmStatusVisibility: async () => ({ id: 'fake-account-id', status: 'connected', is_active: true }),
    saveSyncStates: async () => {},
    ...overrides,
  }
  return { dependencies, events, calls }
}

function makeRequest(search = `?code=${SECRET_FIXTURES.authorizationCode}&state=${SECRET_FIXTURES.state}`) {
  return new Request(`https://crm.example/api/contatos/google/callback${search}`, {
    headers: { cookie: `${SECRET_FIXTURES.cookie}; nexo_contacts_google_oauth_state=fake-signed-state-cookie` },
  })
}

const resultOf = response => new URL(response.headers.get('location')).searchParams.get('google')

test('callback mocks: successful persistence is reported with a correlation id and all callback stages', async () => {
  const { dependencies, events, calls } = makeDependencies()
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  const location = new URL(response.headers.get('location'))
  assert.equal(location.searchParams.get('google'), 'connected')
  assert.equal(location.searchParams.get('google_diagnostic_id'), dependencies.correlationId)
  assert.equal(response.status, 302)
  assert.ok(calls.includes('session') && calls.includes('service') && calls.includes('privileged-check'))
  for (const stage of [
    'callback_received', 'configuration_validation', 'session_recovery', 'tenant_identification',
    'service_client_creation', 'privileged_access_check', 'state_validation', 'token_exchange',
    'scope_validation', 'google_identity_query', 'identity_validation', 'refresh_token_check',
    'token_encryption', 'existing_account_lookup', 'prior_account_deactivation', 'account_persistence',
    'sync_state_persistence', 'status_visibility_confirmation', 'persistence_confirmation', 'final_redirect',
  ]) assert.ok(events.some(event => event.data.stage === stage), `missing log stage: ${stage}`)
})

test('callback mocks: Google cancellation exits without creating clients', async () => {
  const { dependencies, calls } = makeDependencies()
  const response = await runContactsGoogleOAuthCallback(makeRequest('?error=access_denied'), dependencies)
  assert.equal(resultOf(response), 'authorization-cancelled')
  assert.deepEqual(calls, [])
})

test('callback mocks: invalid state is denied before token exchange', async () => {
  const { dependencies, calls, events } = makeDependencies({ verifyState: () => false })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'state-error')
  assert.ok(!calls.includes('exchange'))
  assert.ok(events.some(event => event.data.stage === 'state_validation' && event.data.result === 'denied'))
})

test('callback mocks: invalid session is distinguished from privileged database access', async () => {
  const { dependencies, events } = makeDependencies({ createSession: async () => { throw Object.assign(new Error('private'), { code: 'unauthenticated' }) } })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'session-expired')
  assert.ok(events.some(event => event.data.stage === 'session_recovery' && event.data.code === 'session-expired'))
})

test('callback mocks: privileged permission denial keeps the SQLSTATE and is not assumed to be the current root cause', async () => {
  const { dependencies, events } = makeDependencies({
    checkPrivilegedAccess: async () => { throw Object.assign(new Error('secret detail'), { code: '42501', status: 403, publicCode: 'contacts_permission_denied' }) },
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'contacts_permission_denied')
  assert.ok(events.some(event => event.data.stage === 'privileged_access_check' && event.data.sqlState === '42501'))
})

test('callback mocks: token exchange failure and insufficient scopes are explicit', async () => {
  const tokenFailure = makeDependencies({ exchangeCode: async () => ({ ok: false, status: 400, tokens: {} }) })
  assert.equal(resultOf(await runContactsGoogleOAuthCallback(makeRequest(), tokenFailure.dependencies)), 'authorization-failed')
  const missingScopes = makeDependencies({ getGrantedScopes: async () => ({ scopes: ['openid', 'email'], scopeFieldPresent: true }) })
  assert.equal(resultOf(await runContactsGoogleOAuthCallback(makeRequest(), missingScopes.dependencies)), 'contacts-permission-denied')
  const diagnostic = missingScopes.events.find(event => event.data.stage === 'scope_validation')
  assert.deepEqual(diagnostic.data.scopeDiagnostics, {
    scopeFieldPresent: true, recognizedScopeCount: 2, contactsReadGranted: false, contactsWriteGranted: false,
    otherContactsGranted: false, identityGranted: true, missingRequiredScopes: ['contacts'], scopeLookupHttpStatus: null,
  })
})

test('callback accepts OpenID email alias and optional other contacts omission without Gmail permissions', async () => {
  const { dependencies, events } = makeDependencies({
    getGrantedScopes: async () => ({ scopes: ['openid', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/contacts'], scopeFieldPresent: true }),
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'connected')
  const diagnostic = events.find(event => event.data.stage === 'scope_validation')
  assert.deepEqual(diagnostic.data.scopeDiagnostics, {
    scopeFieldPresent: true, recognizedScopeCount: 3, contactsReadGranted: true, contactsWriteGranted: true,
    otherContactsGranted: false, identityGranted: true, missingRequiredScopes: [], scopeLookupHttpStatus: null,
  })
})

test('callback scope lookup uses tokeninfo only when token response scope is absent and never assumes grants', async () => {
  const { dependencies, events } = makeDependencies({
    getGrantedScopes: async () => ({ scopes: ['openid', 'email'], scopeFieldPresent: false, scopeLookupHttpStatus: 200 }),
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'contacts-permission-denied')
  const diagnostic = events.find(event => event.data.stage === 'scope_validation')
  assert.equal(diagnostic.data.scopeDiagnostics.scopeFieldPresent, false)
  assert.equal(diagnostic.data.scopeDiagnostics.scopeLookupHttpStatus, 200)
  assert.deepEqual(diagnostic.data.scopeDiagnostics.missingRequiredScopes, ['contacts'])
})

test('callback records safe missing-scope metrics if the scope lookup itself fails', async () => {
  const { dependencies, events } = makeDependencies({
    exchangeCode: async () => ({ ok: true, status: 200, tokens: { access_token: SECRET_FIXTURES.accessToken, refresh_token: SECRET_FIXTURES.refreshToken } }),
    getGrantedScopes: async () => { throw Object.assign(new Error(SECRET_FIXTURES.accessToken), { status: 503 }) },
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'unexpected')
  const diagnostic = events.find(event => event.data.stage === 'scope_validation')
  assert.equal(diagnostic.data.scopeDiagnostics.scopeFieldPresent, false)
  assert.equal(diagnostic.data.scopeDiagnostics.scopeLookupHttpStatus, 503)
  assert.deepEqual(diagnostic.data.scopeDiagnostics.missingRequiredScopes, ['openid', 'email', 'contacts'])
  assert.ok(!JSON.stringify(events).includes(SECRET_FIXTURES.accessToken))
})

test('callback mocks: unverified or missing Google identity is rejected before account lookup', async () => {
  const { dependencies, events } = makeDependencies({
    normalizeIdentity: () => null,
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'identity-verification-failed')
  assert.ok(events.some(event => event.data.stage === 'identity_validation' && event.data.result === 'denied'))
})

test('callback mocks: missing refresh token without an existing account prevents persistence', async () => {
  const { dependencies, calls, events } = makeDependencies({
    exchangeCode: async () => ({ ok: true, status: 200, tokens: { access_token: SECRET_FIXTURES.accessToken, scope: 'openid email https://www.googleapis.com/auth/contacts' } }),
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'offline-consent-required')
  assert.ok(!calls.includes('save-account'))
  assert.ok(events.some(event => event.data.stage === 'refresh_token_check' && event.data.result === 'denied'))
})

test('callback mocks: storage persistence errors are structured and never serialized raw', async () => {
  const { dependencies, events } = makeDependencies({
    saveAccount: async () => { throw Object.assign(new Error('email token cookie private'), { code: '42501', status: 403 }) },
  })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'contacts_permission_denied')
  assert.ok(events.some(event => event.data.stage === 'account_persistence' && event.data.sqlState === '42501'))
  const serialized = JSON.stringify(events)
  for (const secret of Object.values(SECRET_FIXTURES)) assert.ok(!serialized.includes(secret))
  assert.ok(!serialized.includes('secret detail'))
})

test('callback mocks: account persisted but invisible to the authenticated status query is not reported as connected', async () => {
  const { dependencies } = makeDependencies({ confirmStatusVisibility: async () => null })
  const response = await runContactsGoogleOAuthCallback(makeRequest(), dependencies)
  assert.equal(resultOf(response), 'contacts_storage_unavailable')
})

test('OAuth return codes are allow-listed, messages are Portuguese, and only processed result parameters are removed', async () => {
  assert.ok(GOOGLE_OAUTH_RETURN_CODES.includes('connected'))
  const source = new URL('https://crm.example/contatos?view=all&google=state-error&google_diagnostic_id=08f96096-8f93-4d71-8100-0c3e35fb01d7#panel')
  const processed = removeProcessedGoogleOAuthReturn(source)
  assert.equal(processed.processed, true)
  assert.equal(processed.message, 'Não foi possível validar esta autorização. Inicie uma nova conexão pelo painel de Contatos.')
  assert.equal(processed.url.search, '?view=all')
  assert.equal(processed.url.hash, '#panel')
  const untrusted = removeProcessedGoogleOAuthReturn('https://crm.example/contatos?view=all&google=arbitrary-error&keep=1')
  assert.equal(untrusted.processed, false)
  assert.equal(untrusted.url.searchParams.get('google'), 'arbitrary-error')
})

test('OAuth UI refreshes status and confirms success only when the endpoint reports a connected account', async () => {
  const component = await readFile(new URL('../components/contacts-google-sync.tsx', import.meta.url), 'utf8')
  assert.match(component, /const latestStatus = await refresh\(\)/)
  assert.match(component, /processed\.result === 'connected'/)
  assert.match(component, /latestStatus\?\.connected && latestStatus\.account/)
  assert.match(component, /window\.history\.replaceState/)
})

test('OAuth diagnostics accept only allow-listed stages and sanitized metadata', async () => {
  const events = []
  const logger = { info: (event, data) => events.push(data), error: (event, data) => events.push(data) }
  const diagnostics = createContactsGoogleOAuthDiagnostics({ correlationId: 'test-correlation', logger })
  diagnostics.record('token_exchange', 'error', {
    code: 'authorization-failed',
    error: Object.assign(new Error(Object.values(SECRET_FIXTURES).join(' ')), { code: '42501', status: 403 }),
    httpStatus: 403,
    durationMs: 7,
  })
  diagnostics.record('unlisted-stage', 'error', { code: 'private', error: { code: 'NOT-SQL' } })
  assert.equal(events.length, 1)
  assert.deepEqual(events[0], {
    correlationId: 'test-correlation', stage: 'token_exchange', result: 'error', code: 'authorization-failed',
    sqlState: '42501', httpStatus: 403, durationMs: 7,
  })
  for (const secret of Object.values(SECRET_FIXTURES)) assert.ok(!JSON.stringify(events).includes(secret))
})

test('OAuth scope log sanitizer exposes only safe booleans, count, status, and fixed missing-scope names', () => {
  const events = []
  const logger = { info: (event, data) => events.push(data), error: (event, data) => events.push(data) }
  const diagnostics = createContactsGoogleOAuthDiagnostics({ correlationId: 'test-scope-correlation', logger })
  diagnostics.record('scope_validation', 'denied', {
    code: 'contacts-permission-denied',
    scopeDiagnostics: {
      scopeFieldPresent: true, recognizedScopeCount: 3, contactsReadGranted: true, contactsWriteGranted: false,
      otherContactsGranted: false, identityGranted: true, missingRequiredScopes: ['contacts', SECRET_FIXTURES.email, 'secret-scope'],
      scopeLookupHttpStatus: 200, rawResponse: Object.values(SECRET_FIXTURES).join('|'),
    },
  })
  assert.deepEqual(events[0].scopeDiagnostics, {
    scopeFieldPresent: true, recognizedScopeCount: 3, contactsReadGranted: true, contactsWriteGranted: false,
    otherContactsGranted: false, identityGranted: true, missingRequiredScopes: ['contacts'], scopeLookupHttpStatus: 200,
  })
  for (const secret of Object.values(SECRET_FIXTURES)) assert.ok(!JSON.stringify(events).includes(secret))
  assert.ok(!JSON.stringify(events).includes('rawResponse'))
})

test('Contacts OAuth callback remains isolated from Gmail OAuth callback and storage', async () => {
  const gmailCallback = await readFile(new URL('../app/api/gmail/callback/route.ts', import.meta.url), 'utf8')
  const gmailServer = await readFile(new URL('../lib/gmail/server.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(gmailCallback, /contacts-google-oauth-callback|google_contacts_accounts/)
  assert.doesNotMatch(gmailServer, /google_contacts_accounts/)
})

test('server client is created independently from the cookie session and tenant filters remain enforced', async () => {
  const service = await readFile(new URL('../lib/contacts/google-integration.server.ts', import.meta.url), 'utf8')
  const clientFactory = service.slice(service.indexOf('export function createContactsServiceClient'), service.indexOf('type ContactsResolvedContext'))
  assert.match(clientFactory, /SUPABASE_SECRET_KEY \|\| process\.env\.SUPABASE_SERVICE_ROLE_KEY/)
  assert.match(clientFactory, /persistSession: false/)
  assert.doesNotMatch(clientFactory, /createClient\(\)|cookie|Authorization/)
  assert.match(service, /\.eq\('company_id', tenant\.companyId\)\.eq\('connected_by', tenant\.userId\)\.eq\('google_subject', subject\)/)
  assert.match(service, /\.eq\('id', accountId\)\.eq\('company_id', tenant\.companyId\)\.eq\('connected_by', tenant\.userId\)\.eq\('is_active', true\)/)
})
