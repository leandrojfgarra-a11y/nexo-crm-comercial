import 'server-only'

import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createHash, randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveTenantContext } from '@/lib/tenant/context'
import { createPeopleOAuthState, verifyPeopleOAuthState } from '@/lib/gmail/people-oauth.mjs'
import { createGmailTokenCoordinator } from '@/lib/gmail/token-coordinator.mjs'
import { decryptGmailToken, encryptGmailToken } from '@/lib/gmail/server'
import { DEFAULT_GOOGLE_CATEGORY, GOOGLE_CONTACTS_SCOPES, GOOGLE_PERSON_FIELDS, buildGoogleContactPayload, classifyContactsApiStatus, collectGooglePeoplePages, createContactsGoogleAuthorizationParams, diagnoseContactsGoogleScopes, hasContactsGooglePermissions, normalizeContactsGoogleIdentity, normalizeGooglePerson, normalizeGoogleContactEmail, normalizeGoogleContactPhone, projectManagedContact, reconcileManagedContact, retryDelayMs, resolveAmbiguousCreateRetry, resolveContactsGoogleScopes, mergeGoogleUserDefined } from './google-people.mjs'
import { createContactsGoogleStatusDiagnostics } from './google-status-diagnostics.mjs'
import { runContactsGoogleOAuthCallback } from './google-oauth-callback.mjs'

const STATE_COOKIE = 'nexo_contacts_google_oauth_state'
const STATE_BINDING = 'independent-contacts-v1'
const API_ROOT = 'https://people.googleapis.com/v1'
const tokenCoordinator = createGmailTokenCoordinator({ skewMs: 60_000, maxEntries: 128 })
const contactsSyncEnabled = () => process.env.CONTACTS_GOOGLE_SYNC_ENABLED === 'true'

function requireContactsSyncEnabled() {
  if (!contactsSyncEnabled()) throw new ContactsGoogleError('contacts_sync_not_homologated', 423)
}

export class ContactsGoogleError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code); this.name = 'ContactsGoogleError' }
}

function requireWriteSuccess(result: { error?: { code?: string } | null }, code: string) {
  if (result.error) throw new ContactsGoogleError(code, 503)
}

function contactsOAuthStorageErrorCode(error: { code?: string }) {
  const code = error.code?.toUpperCase() ?? ''
  if (code === '42501') return 'contacts_permission_denied'
  if (['PGRST301', 'PGRST302', '28000', '28P01'].includes(code)) return 'contacts_server_storage_unavailable'
  if (['42P01', 'PGRST205', 'PGRST204'].includes(code)) return 'migration-required'
  return 'contacts_storage_unavailable'
}

export function getContactsGoogleConfig() {
  const clientId = process.env.GMAIL_CLIENT_ID?.trim()
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim()
  const encryptionKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY?.trim()
  const redirectUri = process.env.GOOGLE_CONTACTS_REDIRECT_URI?.trim()
  const callbackPath = '/api/contatos/google/callback'
  let validRedirect = false
  try {
    const url = new URL(redirectUri ?? '')
    validRedirect = url.pathname === callbackPath && !url.search && !url.hash &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  } catch { /* configuração ausente */ }
  const requirements = {
    clientIdPresent: Boolean(clientId),
    clientSecretPresent: Boolean(clientSecret),
    encryptionKeyPresent: Boolean(encryptionKey),
    redirectUriValid: validRedirect,
  }
  return { clientId, clientSecret, encryptionKey, redirectUri, requirements, configured: Object.values(requirements).every(Boolean) }
}

export function createContactsServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new ContactsGoogleError('contacts_server_storage_unavailable', 503)
  return createSupabaseClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

type ContactsResolvedContext = {
  session: Awaited<ReturnType<typeof createClient>>
  tenant: Awaited<ReturnType<typeof resolveTenantContext>>
}

type ContactsStatusDiagnostics = ReturnType<typeof createContactsGoogleStatusDiagnostics>

export async function getContactsGoogleContext(accountId?: string, resolved?: ContactsResolvedContext, diagnostics?: ContactsStatusDiagnostics) {
  const session = resolved?.session ?? await createClient()
  const tenant = resolved?.tenant ?? await resolveTenantContext(session)
  let service: ReturnType<typeof createContactsServiceClient>
  try {
    service = createContactsServiceClient()
    diagnostics?.record('service_client_init')
  } catch (error) {
    diagnostics?.record('service_client_init', error)
    throw error
  }
  const { error: probeError } = await service.from('google_contacts_accounts').select('id').limit(0)
  diagnostics?.record('storage_probe', probeError)
  if (probeError) throw new ContactsGoogleError(['42P01', 'PGRST205', 'PGRST204'].includes(probeError.code ?? '') ? 'migration_required' : 'contacts_storage_unavailable', 503)
  let query = service.from('google_contacts_accounts').select('*').eq('company_id', tenant.companyId).eq('connected_by', tenant.userId)
  if (accountId) query = query.eq('id', accountId)
  else query = query.eq('is_active', true)
  const { data: account, error } = await query.order('authorized_at', { ascending: false }).limit(1).maybeSingle()
  diagnostics?.record('account_lookup', error)
  if (error) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  return { session, service, tenant, account }
}

function accountTokenKey(account: { id: string; company_id: string; connected_by: string; refresh_token_encrypted?: string | null }) {
  const fingerprint = createHash('sha256').update(account.refresh_token_encrypted ?? '').digest('hex')
  return [account.company_id, account.connected_by, account.id, fingerprint].join(':')
}

export async function getContactsAccessToken(context: Awaited<ReturnType<typeof getContactsGoogleContext>> & { account: NonNullable<Awaited<ReturnType<typeof getContactsGoogleContext>>['account']> }) {
  const account = context.account
  if (!['connected', 'partial'].includes(account.status) || !account.access_token_encrypted || !account.refresh_token_encrypted) {
    throw new ContactsGoogleError(account.status === 'reauthorization_required' ? 'reauthorization_required' : 'google_contacts_not_connected', 409)
  }
  const key = accountTokenKey(account)
  const result = await tokenCoordinator.get({
    key,
    expiresAt: Date.parse(account.access_token_expires_at ?? ''),
    readCurrentToken: () => decryptGmailToken(account.access_token_encrypted),
    renew: async () => {
      const config = getContactsGoogleConfig()
      if (!config.clientId || !config.clientSecret) throw new ContactsGoogleError('google_oauth_configuration_required', 503)
      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: decryptGmailToken(account.refresh_token_encrypted), grant_type: 'refresh_token' }),
      })
      const body = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string }
      if (!response.ok || !body.access_token) {
        if (body.error === 'invalid_grant') {
          tokenCoordinator.invalidate(key)
          await context.service.from('google_contacts_accounts').update({ status: 'reauthorization_required', updated_at: new Date().toISOString() }).eq('id', account.id).eq('company_id', context.tenant.companyId).eq('connected_by', context.tenant.userId)
          throw new ContactsGoogleError('reauthorization_required', 401)
        }
        throw new ContactsGoogleError(response.status === 429 ? 'google_quota_limited' : 'google_token_refresh_failed', response.status || 502)
      }
      const expiresAt = Date.now() + Math.max(60, body.expires_in ?? 3600) * 1000
      const { error } = await context.service.from('google_contacts_accounts').update({
        access_token_encrypted: encryptGmailToken(body.access_token), access_token_expires_at: new Date(expiresAt).toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', account.id).eq('company_id', context.tenant.companyId).eq('connected_by', context.tenant.userId)
      if (error) throw new ContactsGoogleError('contacts_token_save_failed', 503)
      account.access_token_encrypted = encryptGmailToken(body.access_token)
      account.access_token_expires_at = new Date(expiresAt).toISOString()
      return { token: body.access_token, expiresAt }
    },
  })
  return result.token
}

async function reserveSlot(context: Awaited<ReturnType<typeof getContactsGoogleContext>> & { account: NonNullable<Awaited<ReturnType<typeof getContactsGoogleContext>>['account']> }, bucket: 'read' | 'write', maxWaitMs = 60_000) {
  const { data, error } = await context.session.rpc('reserve_google_contacts_request', { p_google_account_id: context.account.id, p_bucket: bucket })
  if (error) throw new ContactsGoogleError('rate_limit_reservation_failed', 503)
  const delay = Math.max(0, Math.min(60_000, Number(data) || 0))
  if (delay > maxWaitMs) {
    const error = new ContactsGoogleError('google_rate_deferred', 429) as ContactsGoogleError & { retryAfterMs?: number }
    error.retryAfterMs = delay
    throw error
  }
  if (delay) await new Promise(resolve => setTimeout(resolve, delay))
}

export async function peopleRequest(context: Awaited<ReturnType<typeof getContactsGoogleContext>> & { account: NonNullable<Awaited<ReturnType<typeof getContactsGoogleContext>>['account']> }, url: URL, init: RequestInit = {}, bucket: 'read' | 'write' = 'read', options: { maxAttempts?: number; maxRateWaitMs?: number } = {}) {
  await reserveSlot(context, bucket, options.maxRateWaitMs)
  const token = await getContactsAccessToken(context)
  const method = String(init.method ?? 'GET').toUpperCase()
  const safeToRetry = method === 'GET'
  const attempts = safeToRetry ? Math.max(1, Math.min(3, options.maxAttempts ?? 3)) : 1
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response
    try { response = await fetch(url, { ...init, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } }) }
    catch { throw new ContactsGoogleError(['POST', 'PATCH', 'DELETE'].includes(method) ? 'write_result_ambiguous' : 'google_network_failure', 502) }
    if (response.ok) return response.status === 204 ? {} : await response.json().catch(() => ({})) as Record<string, any>
    const payload = await response.clone().json().catch(() => ({})) as any
    const reason = payload?.error?.errors?.[0]?.reason ?? payload?.error?.status ?? ''
    if (response.status === 401) {
      tokenCoordinator.invalidate(accountTokenKey(context.account))
      await context.service.from('google_contacts_accounts').update({ status: 'reauthorization_required', updated_at: new Date().toISOString() }).eq('id', context.account.id).eq('company_id', context.tenant.companyId)
      throw new ContactsGoogleError('reauthorization_required', 401)
    }
    if (response.status === 404 && method === 'DELETE') return { alreadyDeleted: true }
    const classifiedCode = classifyContactsApiStatus(response.status, reason)
    const code = !safeToRetry && (response.status === 408 || response.status >= 500) ? 'write_result_ambiguous' : classifiedCode
    if (safeToRetry && (response.status === 429 || response.status >= 500 || response.status === 408) && attempt < attempts - 1) {
      const delay = retryDelayMs({ attempt, retryAfter: response.headers.get('Retry-After'), maxDelayMs: 20_000 })
      await new Promise(resolve => setTimeout(resolve, delay))
      await reserveSlot(context, bucket)
      continue
    }
    const error = new ContactsGoogleError(code, response.status) as ContactsGoogleError & { reason?: string; retryAfter?: string | null; retryAfterMs?: number | null }
    ;(error as ContactsGoogleError & { reason?: string; retryAfter?: string | null }).reason = reason
    ;(error as ContactsGoogleError & { reason?: string; retryAfter?: string | null }).retryAfter = response.headers.get('Retry-After')
    const retryAfter = Number(response.headers.get('Retry-After'))
    error.retryAfterMs = response.headers.get('Retry-After') ? Number.isFinite(retryAfter) ? Math.max(0, retryAfter * 1000) : null : null
    throw error
  }
  throw new ContactsGoogleError('google_request_failed', 502)
}

function callbackRedirect(requestUrl: string, result: string) {
  const url = new URL('/contatos', requestUrl)
  url.searchParams.set('google', result)
  return url
}

export async function beginContactsGoogleOAuth(requestUrl: string) {
  if (!contactsSyncEnabled()) return Response.redirect(callbackRedirect(requestUrl, 'contacts-sync-disabled'))
  const config = getContactsGoogleConfig()
  if (!config.configured) return Response.redirect(callbackRedirect(requestUrl, 'oauth-configuration-required'))
  try {
    const context = await getContactsGoogleContext()
    const { state, cookie } = createPeopleOAuthState({ userId: context.tenant.userId, companyId: context.tenant.companyId, connectionId: STATE_BINDING, secret: config.clientSecret! })
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = createContactsGoogleAuthorizationParams({ clientId: config.clientId!, redirectUri: config.redirectUri!, state }).toString()
    const response = NextResponse.redirect(url)
    response.cookies.set(STATE_COOKIE, cookie, { httpOnly: true, secure: new URL(requestUrl).protocol === 'https:', sameSite: 'lax', path: '/api/contatos/google/callback', maxAge: 600 })
    return response
  } catch (error) {
    const code = error instanceof ContactsGoogleError ? error.code : 'contacts-authorization-unavailable'
    return Response.redirect(callbackRedirect(requestUrl, code === 'migration_required' ? 'migration-required' : 'authorization-unavailable'))
  }
}

function readStateCookie(cookieHeader: string | null) {
  const pair = cookieHeader?.split(';').map(part => part.trim()).find(part => part.startsWith(`${STATE_COOKIE}=`))
  return pair ? decodeURIComponent(pair.slice(STATE_COOKIE.length + 1)) : ''
}

export async function handleContactsGoogleOAuthCallback(request: Request) {
  const config = getContactsGoogleConfig()
  return runContactsGoogleOAuthCallback(request, {
    stateCookieName: STATE_COOKIE,
    isEnabled: contactsSyncEnabled,
    getConfig: () => config,
    createSession: () => createClient(),
    resolveTenant: (session: Awaited<ReturnType<typeof createClient>>) => resolveTenantContext(session),
    createServiceClient: () => createContactsServiceClient(),
    classifyStorageError: contactsOAuthStorageErrorCode,
    checkPrivilegedAccess: async (service: ReturnType<typeof createContactsServiceClient>) => {
      const { error } = await service.from('google_contacts_accounts').select('id').limit(0)
      if (error) {
        const publicCode = contactsOAuthStorageErrorCode(error)
        throw Object.assign(new Error('Google Contacts privileged access check failed'), error, { publicCode })
      }
    },
    readStateCookie,
    verifyState: ({ cookie, state, userId, companyId, secret }: { cookie: string; state: string; userId: string; companyId: string; secret: string }) =>
      verifyPeopleOAuthState({ cookie, state, secret, userId, companyId, connectionId: STATE_BINDING }),
    exchangeCode: async ({ code, config: oauthConfig }: { code: string; config: ReturnType<typeof getContactsGoogleConfig> }) => {
      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: oauthConfig.clientId!, client_secret: oauthConfig.clientSecret!, redirect_uri: oauthConfig.redirectUri!, grant_type: 'authorization_code' }),
      })
      const tokens = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }
      if (!response.ok || !tokens.access_token) throw Object.assign(new Error('Google token exchange failed'), { status: response.status, publicCode: 'authorization-failed' })
      return { ok: response.ok, status: response.status, tokens }
    },
    getGrantedScopes: async (tokens: { scope?: string; access_token: string }) => {
      return resolveContactsGoogleScopes(tokens, async (accessToken: string) => {
        const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken ?? '')}`, { cache: 'no-store' })
        const info = await response.json().catch(() => ({})) as { scope?: string }
        return { ok: response.ok, status: response.status, scope: info.scope }
      })
    },
    hasRequiredScopes: hasContactsGooglePermissions,
    diagnoseScopes: diagnoseContactsGoogleScopes,
    fetchIdentity: async (accessToken: string) => {
      const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      })
      const profile = await response.json().catch(() => ({})) as { sub?: string; email?: string; email_verified?: boolean }
      return { ok: response.ok, status: response.status, profile }
    },
    normalizeIdentity: normalizeContactsGoogleIdentity,
    encryptToken: encryptGmailToken,
    findExisting: ({ service, tenant, subject }: { service: ReturnType<typeof createContactsServiceClient>; tenant: Awaited<ReturnType<typeof resolveTenantContext>>; subject: string }) =>
      service.from('google_contacts_accounts').select('id,refresh_token_encrypted')
        .eq('company_id', tenant.companyId).eq('connected_by', tenant.userId).eq('google_subject', subject).maybeSingle(),
    deactivatePrior: async ({ service, tenant }: { service: ReturnType<typeof createContactsServiceClient>; tenant: Awaited<ReturnType<typeof resolveTenantContext>> }) => {
      const { error } = await service.from('google_contacts_accounts').update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('company_id', tenant.companyId).eq('connected_by', tenant.userId)
      if (error) throw error
    },
    saveAccount: async ({ service, tenant, identity, granted, accessTokenEncrypted, refreshTokenEncrypted, expiresAt }: {
      service: ReturnType<typeof createContactsServiceClient>; tenant: Awaited<ReturnType<typeof resolveTenantContext>>;
      identity: { sub: string; email: string }; granted: string[]; accessTokenEncrypted: string; refreshTokenEncrypted: string; expiresAt: number
    }) => {
      const { data, error } = await service.from('google_contacts_accounts').upsert({
        company_id: tenant.companyId, connected_by: tenant.userId,
        google_subject: identity.sub, google_email: identity.email,
        status: 'connected', is_active: true, granted_scopes: granted,
        access_token_encrypted: accessTokenEncrypted, refresh_token_encrypted: refreshTokenEncrypted,
        access_token_expires_at: new Date(expiresAt).toISOString(),
        authorized_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }, { onConflict: 'company_id,connected_by,google_subject' }).select('id').single()
      if (error) throw error
      return data
    },
    confirmStatusVisibility: async ({ session, tenant, accountId }: {
      session: Awaited<ReturnType<typeof createClient>>; tenant: Awaited<ReturnType<typeof resolveTenantContext>>; accountId: string
    }) => {
      const { data, error } = await session.from('google_contacts_accounts')
        .select('id,status,is_active')
        .eq('id', accountId).eq('company_id', tenant.companyId).eq('connected_by', tenant.userId).eq('is_active', true)
        .maybeSingle()
      if (error) throw Object.assign(new Error('Authenticated status visibility check failed'), error, {
        publicCode: contactsOAuthStorageErrorCode(error),
      })
      return data
    },
    saveSyncStates: async ({ service, tenant, accountId, granted }: {
      service: ReturnType<typeof createContactsServiceClient>; tenant: Awaited<ReturnType<typeof resolveTenantContext>>; accountId: string; granted: string[]
    }) => {
      const stateRows = (['contacts', 'other_contacts'] as const).map(source => ({
        company_id: tenant.companyId, google_account_id: accountId, source,
        status: source === 'contacts' ? granted.includes(GOOGLE_CONTACTS_SCOPES.contacts) ? 'pending' : 'error' : granted.includes(GOOGLE_CONTACTS_SCOPES.otherContacts) ? 'pending' : 'error',
        sync_token_encrypted: null, active_snapshot_id: null, lease_id: null, lease_expires_at: null, updated_at: new Date().toISOString(),
      }))
      const { error } = await service.from('google_contact_sync_states').upsert(stateRows, { onConflict: 'google_account_id,source' })
      if (error) throw error
    },
  })
}

export async function getContactsGoogleStatus(options: {
  activationEnabled: boolean
  configuration: ReturnType<typeof getContactsGoogleConfig>
  diagnostics: ContactsStatusDiagnostics
}) {
  // Status is an administrative CRM feature even when Google sync is off.
  // Resolve the authenticated tenant first; all status reads use its JWT and RLS.
  const { activationEnabled: activationReady, configuration: config, diagnostics } = options
  diagnostics.record('status_gate')
  let session: Awaited<ReturnType<typeof createClient>>
  let tenant: Awaited<ReturnType<typeof resolveTenantContext>>
  try {
    session = await createClient()
    tenant = await resolveTenantContext(session)
    diagnostics.record('session_tenant_context')
  } catch (error) {
    diagnostics.record('session_tenant_context', error)
    throw error
  }
  if (!activationReady) return {
    connected: false, configurationReady: config.configured, configurationRequirements: config.requirements,
    migrationReady: true, activationReady: false, account: null, counts: null, states: [], history: [], conflicts: [],
  }
  // Status reads run with the authenticated user's JWT and existing column grants/RLS.
  // Token-bearing service access remains isolated to OAuth and synchronization paths.
  const { error: probeError } = await session.from('google_contacts_accounts').select('id').limit(0)
  diagnostics.record('storage_probe', probeError)
  if (probeError) throw new ContactsGoogleError(['42P01', 'PGRST205', 'PGRST204'].includes(probeError.code ?? '') ? 'migration_required' : 'contacts_storage_unavailable', 503)

  const accountQuery = session.from('google_contacts_accounts')
    .select('id,company_id,connected_by,google_email,status,is_active,granted_scopes,authorized_at')
    .eq('company_id', tenant.companyId)
    .eq('connected_by', tenant.userId)
    .eq('is_active', true)
  const { data: account, error: accountError } = await accountQuery
    .order('authorized_at', { ascending: false }).limit(1).maybeSingle()
  diagnostics.record('account_lookup', accountError)
  if (accountError) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  if (!account) return { connected: false, configurationReady: config.configured, configurationRequirements: config.requirements, migrationReady: true, activationReady, account: null, counts: null, states: [], history: [], conflicts: [] }
  const [mappings, mappedContacts, pending, failed, conflicts, conflictRows, states, history] = await Promise.all([
    session.from('google_contact_mappings').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).eq('google_account_id', account.id).eq('suppressed', false),
    session.from('google_contact_mappings').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).eq('google_account_id', account.id).eq('suppressed', false).not('contact_id', 'is', null),
    session.from('google_contact_sync_queue').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).eq('google_account_id', account.id).in('status', ['pending', 'processing', 'reconcile']),
    session.from('google_contact_sync_queue').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).eq('google_account_id', account.id).eq('status', 'failed'),
    session.from('google_contact_conflicts').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).eq('google_account_id', account.id).eq('status', 'open'),
    session.from('google_contact_conflicts').select('id,contact_id,changed_fields,local_version,created_at').eq('company_id', tenant.companyId).eq('google_account_id', account.id).eq('status', 'open').order('created_at', { ascending: false }).limit(20),
    session.from('google_contact_sync_states').select('source,status,last_full_sync_at,last_incremental_sync_at').eq('company_id', tenant.companyId).eq('google_account_id', account.id).order('source'),
    session.from('google_contact_sync_runs').select('id,source,operation,status,created_count,updated_count,removed_count,error_code,started_at,finished_at').eq('company_id', tenant.companyId).eq('google_account_id', account.id).order('started_at', { ascending: false }).limit(10),
  ])
  diagnostics.record('mapping_counts', mappings.error)
  diagnostics.record('mapped_contact_counts', mappedContacts.error)
  diagnostics.record('pending_queue', pending.error)
  diagnostics.record('failed_queue', failed.error)
  diagnostics.record('conflict_counts', conflicts.error)
  diagnostics.record('conflict_rows', conflictRows.error)
  diagnostics.record('sync_states', states.error)
  diagnostics.record('sync_history', history.error)
  const failure = [mappings, mappedContacts, pending, failed, conflicts, conflictRows, states, history].find(result => result.error)
  if (failure?.error) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  return {
    connected: ['connected', 'partial'].includes(account.status), configurationReady: config.configured, configurationRequirements: config.requirements, migrationReady: true, activationReady,
    account: { id: account.id, email: account.google_email, status: account.status, scopes: account.granted_scopes },
    counts: { imported: mappings.count ?? 0, synced: mappedContacts.count ?? 0, pending: pending.count ?? 0, errors: failed.count ?? 0, conflicts: conflicts.count ?? 0 },
    states: states.data ?? [], history: history.data ?? [], conflicts: conflictRows.data ?? [],
  }
}

function googlePersonUrl(resourceName: string) {
  if (!/^people\/[A-Za-z0-9_-]{1,200}$/.test(resourceName)) throw new ContactsGoogleError('invalid_resource_name', 400)
  return new URL(`${API_ROOT}/${resourceName}`)
}

async function fetchAllSource(context: NonNullableContext, source: 'contacts' | 'other_contacts', syncToken?: string | null, onPage?: (items: any[]) => Promise<void>) {
  const rows: any[] = []
  const result = await collectGooglePeoplePages({
    fetchPage: async (pageToken: string | null) => {
    const url = new URL(source === 'contacts' ? `${API_ROOT}/people/me/connections` : `${API_ROOT}/otherContacts`)
    url.searchParams.set(source === 'contacts' ? 'personFields' : 'readMask', source === 'contacts' ? GOOGLE_PERSON_FIELDS : 'names,emailAddresses,phoneNumbers,metadata')
    url.searchParams.set('pageSize', '500')
    if (source === 'contacts') url.searchParams.set('sources', 'READ_SOURCE_TYPE_CONTACT')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    if (syncToken) url.searchParams.set('syncToken', syncToken)
    if (!syncToken) url.searchParams.set('requestSyncToken', 'true')
    return peopleRequest(context, url)
    },
    itemsFromPage: (page: any) => (Array.isArray(source === 'contacts' ? page.connections : page.otherContacts) ? (source === 'contacts' ? page.connections : page.otherContacts) : []).map(normalizeGooglePerson).filter(Boolean),
    onItems: async (items: any[]) => { if (onPage) await onPage(items); else rows.push(...items) },
  }).catch(error => {
    if ((error as Error).message === 'Google sync cursor missing') throw new ContactsGoogleError('google_sync_cursor_missing', 502)
    throw error
  })
  return { rows, nextSyncToken: result.nextSyncToken, pageCount: result.pageCount }
}

type NonNullableContext = Awaited<ReturnType<typeof getContactsGoogleContext>> & { account: NonNullable<Awaited<ReturnType<typeof getContactsGoogleContext>>['account']> }

async function getCategoryId(context: NonNullableContext) {
  const { data, error } = await context.service.from('crm_contact_categories').select('id').eq('company_id', context.tenant.companyId).eq('normalized_name', DEFAULT_GOOGLE_CATEGORY).eq('is_active', true).maybeSingle()
  if (error || !data) throw new ContactsGoogleError('contact_category_unavailable', 503)
  return data.id as string
}

function methodsForPerson(person: ReturnType<typeof normalizeGooglePerson>) {
  if (!person) return []
  const methods = [
    ...person.phones.map((value, position) => ({ company_id: '', contact_id: '', kind: 'phone', value, normalized_value: value.replace(/\D/g, ''), label: '', is_primary: position === 0, is_whatsapp: false, is_google_managed: true, position })),
    ...person.emails.map((value, position) => ({ company_id: '', contact_id: '', kind: 'email', value, normalized_value: value.trim().toLocaleLowerCase('en-US'), label: '', is_primary: position === 0, is_whatsapp: false, is_google_managed: true, position })),
  ]
  return methods
}

async function applyImportedPerson(context: NonNullableContext, source: 'contacts' | 'other_contacts', person: NonNullable<ReturnType<typeof normalizeGooglePerson>>) {
  if (source !== 'contacts') throw new ContactsGoogleError('contacts_main_source_only', 400)
  const service = context.service
  const companyId = context.tenant.companyId
  const account = context.account
  const { data: mapping, error: mappingError } = await service.from('google_contact_mappings').select('*')
    .eq('company_id', companyId).eq('google_account_id', account.id).eq('source', source).eq('resource_name', person.resource_name).maybeSingle()
  if (mappingError) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  if (mapping?.suppressed) return { status: 'suppressed' as const, created: false, updated: false }
  if (!mapping && !person.phones.some(value => normalizeGoogleContactPhone(value).length >= 7 && normalizeGoogleContactPhone(value).length <= 15)) {
    return { status: 'ignored_no_valid_phone' as const, created: false, updated: false }
  }
  if (mapping) {
    const { error } = await service.from('google_contact_mappings').update({ last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', mapping.id).eq('company_id', companyId)
    if (error) throw new ContactsGoogleError('contact_mapping_save_failed', 503)
  }
  if (person.removed) {
    if (mapping?.contact_id && source === 'contacts') {
      const { data: contact } = await service.from('crm_contacts').select('id,version,display_name,organization_name,responsible_name,job_title,department').eq('company_id', companyId).eq('id', mapping.contact_id).maybeSingle()
      const localChanged = contact && Number(contact.version) > Number(mapping.last_synced_local_version ?? 0)
      if (localChanged) {
        const { data: openConflict } = await service.from('google_contact_conflicts').select('id').eq('company_id', companyId).eq('google_account_id', account.id).eq('contact_id', contact.id).eq('status', 'open').maybeSingle()
        if (!openConflict) await service.from('google_contact_conflicts').insert({ company_id: companyId, google_account_id: account.id, contact_id: contact.id, changed_fields: ['google_contact_removed'], local_version: contact.version, remote_etag: person.etag, status: 'open' })
        await service.from('crm_contacts').update({ sync_status: 'conflict' }).eq('id', contact.id).eq('company_id', companyId)
        return { status: 'conflict' as const, created: false, updated: false }
      }
      requireWriteSuccess(await service.from('google_contact_mappings').update({ contact_id: null, sync_enabled: false, suppressed: true, remote_etag: person.etag, updated_at: new Date().toISOString() }).eq('id', mapping.id).eq('company_id', companyId), 'contact_mapping_save_failed')
      requireWriteSuccess(await service.from('crm_contacts').update({ sync_preference: 'local_only', sync_status: 'local_only', updated_at: new Date().toISOString() }).eq('id', contact!.id).eq('company_id', companyId), 'contact_update_failed')
      requireWriteSuccess(await service.from('crm_contact_methods').update({ is_google_managed: false }).eq('contact_id', contact!.id).eq('company_id', companyId), 'contact_methods_update_failed')
    }
    return { status: 'removed_remote_preserved_local' as const, created: false, updated: false }
  }
  const methods = methodsForPerson(person).map(method => ({ ...method, company_id: companyId }))
  const baseline = projectManagedContact({ ...person, emails: person.emails, phones: person.phones })
  const now = new Date().toISOString()
  let contactId = mapping?.contact_id as string | null | undefined
  let created = false
  let updated = false
  if (!contactId) {
    const categoryId = await getCategoryId(context)
    const isWritableMainContact = source === 'contacts' && account.granted_scopes.includes(GOOGLE_CONTACTS_SCOPES.contacts)
    const { data: contact, error } = await service.from('crm_contacts').insert({
      company_id: companyId, created_by: context.tenant.userId, category_id: categoryId,
      display_name: person.display_name.slice(0, 180), organization_name: person.organization_name || null,
      responsible_name: person.responsible_name || null, job_title: person.job_title || null, department: person.department || null,
      visibility: 'private', source: 'google', sync_preference: isWritableMainContact ? 'bidirectional' : 'local_only',
      sync_status: isWritableMainContact ? 'synced' : 'local_only', version: 1, updated_at: now,
    }).select('id,version').single()
    if (error || !contact) throw new ContactsGoogleError('contact_import_failed', 503)
    contactId = contact.id
    created = true
    if (methods.length) {
      const { error: methodsError } = await service.from('crm_contact_methods').insert(methods.map(method => ({ ...method, contact_id: contactId })))
      if (methodsError) throw new ContactsGoogleError('contact_import_failed', 503)
    }
    const { error: saveMappingError } = await service.from('google_contact_mappings').upsert({
      company_id: companyId, google_account_id: account.id, contact_id: contactId, source, resource_name: person.resource_name,
      remote_etag: person.etag || null, remote_update_time: person.source_updated_at, last_synced_local_version: contact.version,
      base_snapshot: baseline, last_seen_at: now, sync_enabled: isWritableMainContact, suppressed: false, updated_at: now,
    }, { onConflict: 'google_account_id,source,resource_name' })
    if (saveMappingError) throw new ContactsGoogleError('contact_mapping_save_failed', 503)
    return { status: 'created' as const, created, updated }
  }

  const { data: contact, error: contactError } = await service.from('crm_contacts').select('id,company_id,created_by,version,display_name,organization_name,responsible_name,job_title,department,notes,category_id,is_favorite,visibility,sync_preference,source,sync_status')
    .eq('id', contactId).eq('company_id', companyId).maybeSingle()
  if (contactError || !contact) throw new ContactsGoogleError('contact_lookup_failed', 503)
  const { data: existingMethods, error: methodsError } = await service.from('crm_contact_methods').select('id,kind,value,is_google_managed,is_primary,is_whatsapp,label,position')
    .eq('contact_id', contactId).eq('company_id', companyId)
  if (methodsError) throw new ContactsGoogleError('contact_lookup_failed', 503)
  const localProjection = projectManagedContact({ ...contact, emails: existingMethods.filter(row => row.kind === 'email').map(row => row.value), phones: existingMethods.filter(row => row.kind === 'phone').map(row => row.value) })
  const baselineForMerge = person.phones.length ? baseline : { ...baseline, phones: (mapping.base_snapshot as Record<string, unknown> | null)?.phones ?? localProjection.phones }
  const decision = reconcileManagedContact(mapping.base_snapshot ?? {}, localProjection, baselineForMerge)
  if (decision.conflicts.length) {
    const { data: openConflict } = await service.from('google_contact_conflicts').select('id').eq('company_id', companyId).eq('google_account_id', account.id).eq('contact_id', contactId).eq('status', 'open').maybeSingle()
    if (!openConflict) await service.from('google_contact_conflicts').insert({ company_id: companyId, google_account_id: account.id, contact_id: contactId, changed_fields: decision.conflicts, local_version: contact.version, remote_etag: person.etag, status: 'open' })
    requireWriteSuccess(await service.from('crm_contacts').update({ sync_status: 'conflict' }).eq('id', contactId).eq('company_id', companyId), 'contact_update_failed')
    requireWriteSuccess(await service.from('google_contact_mappings').update({ remote_etag: person.etag || null, remote_update_time: person.source_updated_at, last_seen_at: now, updated_at: now }).eq('id', mapping.id).eq('company_id', companyId), 'contact_mapping_save_failed')
    return { status: 'conflict' as const, created: false, updated: false }
  }
  const merged: Record<string, any> = decision.merged
  const patch: Record<string, unknown> = { updated_at: now }
  for (const field of decision.remoteChanged) {
    if (field === 'emails' || field === 'phones') continue
    const column = field
    patch[column] = merged[field] || null
  }
  if (decision.remoteChanged.length) {
    if (Object.keys(patch).length > 1) {
      const { error } = await service.from('crm_contacts').update(patch).eq('id', contactId).eq('company_id', companyId)
      if (error) throw new ContactsGoogleError('contact_update_failed', 503)
    }
    for (const kind of ['email', 'phone'] as const) {
      const field = kind === 'email' ? 'emails' : 'phones'
      if (!decision.remoteChanged.includes(field)) continue
      const current = existingMethods.filter(method => method.kind === kind && !method.is_google_managed)
      requireWriteSuccess(await service.from('crm_contact_methods').delete().eq('contact_id', contactId).eq('company_id', companyId).eq('kind', kind).eq('is_google_managed', true), 'contact_methods_update_failed')
      const incoming = (merged[field] ?? []).map((value: string, position: number) => ({
        company_id: companyId, contact_id: contactId, kind, value,
        normalized_value: kind === 'email' ? value.toLocaleLowerCase('en-US') : value.replace(/\D/g, ''),
        label: '', is_primary: position === 0, is_whatsapp: false, is_google_managed: true, position,
      }))
      if (incoming.length) {
        const { error } = await service.from('crm_contact_methods').insert(incoming)
        if (error) throw new ContactsGoogleError('contact_methods_update_failed', 503)
      }
      void current
    }
    updated = true
  }
  const needsPush = decision.localChanged.length > 0
  const nextVersion = Number(contact.version) + (updated ? 1 : 0)
  requireWriteSuccess(await service.from('crm_contacts').update({ sync_status: needsPush ? 'pending' : 'synced', version: nextVersion, updated_at: now }).eq('id', contactId).eq('company_id', companyId), 'contact_update_failed')
  requireWriteSuccess(await service.from('google_contact_mappings').update({
    remote_etag: person.etag || null, remote_update_time: person.source_updated_at,
    base_snapshot: projectManagedContact(baselineForMerge), last_synced_local_version: needsPush ? mapping.last_synced_local_version : nextVersion,
    last_seen_at: now, updated_at: now,
  }).eq('id', mapping.id).eq('company_id', companyId), 'contact_mapping_save_failed')
  if (needsPush) await enqueueContactOperation(context, contactId, 'update', nextVersion)
  return { status: updated ? 'updated' as const : 'unchanged' as const, created, updated }
}

async function enqueueContactOperation(context: NonNullableContext, contactId: string, operation: 'create' | 'update' | 'delete', localVersion: number) {
  const { error } = await context.service.from('google_contact_sync_queue').insert({
    company_id: context.tenant.companyId, google_account_id: context.account.id, contact_id: contactId,
    operation, local_version: localVersion, created_by: context.tenant.userId,
  })
  if (error && error.code !== '23505') throw new ContactsGoogleError('sync_queue_save_failed', 503)
}

async function runPull(context: NonNullableContext, source: 'contacts' | 'other_contacts') {
  if (source !== 'contacts') throw new ContactsGoogleError('contacts_main_source_only', 400)
  const { count: activeImports, error: importCheckError } = await context.service.from('google_contact_import_sessions')
    .select('id', { count: 'exact', head: true }).eq('company_id', context.tenant.companyId)
    .eq('google_account_id', context.account.id).in('status', ['queued', 'running', 'paused', 'awaiting_selection'])
  if (importCheckError) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  if ((activeImports ?? 0) > 0) throw new ContactsGoogleError('contact_import_in_progress', 409)
  const scope = source === 'contacts' ? GOOGLE_CONTACTS_SCOPES.contacts : GOOGLE_CONTACTS_SCOPES.otherContacts
  if (!context.account.granted_scopes.includes(scope)) return { source, status: 'permission_required', created: 0, updated: 0, conflicts: 0 }
  const stateResult = await context.service.from('google_contact_sync_states').select('id,sync_token_encrypted,active_snapshot_id,status')
    .eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('source', source).maybeSingle()
  if (stateResult.error || !stateResult.data) throw new ContactsGoogleError('sync_state_unavailable', 503)
  const state = stateResult.data
  const leaseId = randomUUID()
  const { data: claimed, error: leaseError } = await context.service.from('google_contact_sync_states').update({ status: 'syncing', lease_id: leaseId, lease_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(), updated_at: new Date().toISOString() })
    .eq('id', state.id).eq('company_id', context.tenant.companyId).or(`lease_id.is.null,lease_expires_at.lt.${new Date().toISOString()}`).select('id').maybeSingle()
  if (leaseError || !claimed) throw new ContactsGoogleError('sync_already_running', 409)
  const run = await context.service.from('google_contact_sync_runs').insert({ company_id: context.tenant.companyId, google_account_id: context.account.id, actor_id: context.tenant.userId, source, operation: state.active_snapshot_id ? 'incremental' : 'full', status: 'running' }).select('id').single()
  if (run.error || !run.data) throw new ContactsGoogleError('sync_history_unavailable', 503)
  let mode = state.sync_token_encrypted && state.active_snapshot_id ? 'incremental' : 'full'
  let cursor = mode === 'incremental' ? decryptGmailToken(state.sync_token_encrypted) : null
  const summary = { created: 0, updated: 0, conflicts: 0, removed: 0, errors: 0 }
  const startedAt = new Date().toISOString()
  const snapshotId = mode === 'full' ? randomUUID() : state.active_snapshot_id
  let handledInLease = 0
  try {
    let nextSyncToken: string
    const consume = async (items: any[]) => {
      for (const person of items) {
        const result = await applyImportedPerson(context, source, person)
        if (result.created) summary.created += 1
        if (result.updated) summary.updated += 1
        if (result.status === 'conflict') summary.conflicts += 1
        if (result.status === 'removed_remote_preserved_local') summary.removed += 1
        handledInLease += 1
        if (handledInLease % 50 === 0) {
          const { data: renewed, error: renewError } = await context.service.from('google_contact_sync_states').update({ lease_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(), updated_at: new Date().toISOString() })
            .eq('id', state.id).eq('company_id', context.tenant.companyId).eq('lease_id', leaseId).select('id').maybeSingle()
          if (renewError || !renewed) throw new ContactsGoogleError('sync_lease_lost', 409)
        }
      }
    }
    if (mode === 'full' && source === 'contacts') {
      const { data: unseen, error: unseenError } = await context.service.from('google_contact_mappings').select('id,contact_id,resource_name,last_synced_local_version')
        .eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('source', source).eq('suppressed', false).not('contact_id', 'is', null).lt('last_seen_at', startedAt)
      if (unseenError) throw new ContactsGoogleError('sync_reconcile_failed', 503)
      for (const mapping of unseen ?? []) {
        if (!mapping.contact_id) continue
        const { data: contact } = await context.service.from('crm_contacts').select('id,version').eq('id', mapping.contact_id).eq('company_id', context.tenant.companyId).maybeSingle()
        if (!contact) continue
        const changedLocally = Number(contact.version) > Number(mapping.last_synced_local_version ?? 0)
        if (changedLocally) {
          const { data: openConflict } = await context.service.from('google_contact_conflicts').select('id').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', contact.id).eq('status', 'open').maybeSingle()
          if (!openConflict) await context.service.from('google_contact_conflicts').insert({ company_id: context.tenant.companyId, google_account_id: context.account.id, contact_id: contact.id, changed_fields: ['google_contact_removed'], local_version: contact.version, status: 'open' })
          await context.service.from('crm_contacts').update({ sync_status: 'conflict' }).eq('id', contact.id).eq('company_id', context.tenant.companyId)
          summary.conflicts += 1
        } else {
          await context.service.from('google_contact_mappings').update({ contact_id: null, sync_enabled: false, suppressed: true, updated_at: new Date().toISOString() }).eq('id', mapping.id).eq('company_id', context.tenant.companyId)
          await context.service.from('crm_contacts').update({ sync_preference: 'local_only', sync_status: 'local_only' }).eq('id', contact.id).eq('company_id', context.tenant.companyId)
          await context.service.from('crm_contact_methods').update({ is_google_managed: false }).eq('contact_id', contact.id).eq('company_id', context.tenant.companyId)
          summary.removed += 1
        }
      }
    }
    try { nextSyncToken = (await fetchAllSource(context, source, cursor, consume)).nextSyncToken }
    catch (error) {
      if (error instanceof ContactsGoogleError && error.code === 'sync_token_expired' && mode === 'incremental') {
        mode = 'full'; cursor = null
        summary.created = 0; summary.updated = 0; summary.conflicts = 0; summary.removed = 0
        nextSyncToken = (await fetchAllSource(context, source, null, consume)).nextSyncToken
      } else throw error
    }
    const now = new Date().toISOString()
    const { error: finalizeError } = await context.service.from('google_contact_sync_states').update({
      sync_token_encrypted: encryptGmailToken(nextSyncToken), active_snapshot_id: snapshotId, status: summary.errors ? 'partial' : 'ready',
      lease_id: null, lease_expires_at: null, ...(mode === 'full' ? { last_full_sync_at: now } : { last_incremental_sync_at: now }), updated_at: now,
    }).eq('id', state.id).eq('company_id', context.tenant.companyId).eq('lease_id', leaseId)
    if (finalizeError) throw new ContactsGoogleError('sync_finalize_failed', 503)
    await context.service.from('google_contact_sync_runs').update({ operation: mode, status: summary.conflicts ? 'partial' : 'ready', created_count: summary.created, updated_count: summary.updated, removed_count: summary.removed, finished_at: now }).eq('id', run.data.id).eq('company_id', context.tenant.companyId)
    return { source, mode, ...summary, status: summary.conflicts ? 'partial' : 'ready' }
  } catch (error) {
    const code = error instanceof ContactsGoogleError ? error.code : 'sync_failed'
    await context.service.from('google_contact_sync_states').update({ status: code === 'sync_token_expired' ? 'expired' : 'error', lease_id: null, lease_expires_at: null, updated_at: new Date().toISOString() }).eq('id', state.id).eq('company_id', context.tenant.companyId).eq('lease_id', leaseId)
    await context.service.from('google_contact_sync_runs').update({ status: 'error', error_code: code.slice(0, 80), finished_at: new Date().toISOString() }).eq('id', run.data.id).eq('company_id', context.tenant.companyId)
    throw error
  }
}

async function remotePersonByMarker(context: NonNullableContext, contactId: string) {
  const url = new URL(`${API_ROOT}/people/me/connections`)
  url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
  url.searchParams.set('pageSize', '500')
  let pageToken: string | null = null
  do {
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const page = await peopleRequest(context, url)
    const match = (page.connections ?? []).find((person: any) => person.clientData?.some((item: any) => item.key === 'nexo_crm_contact_id' && item.value === contactId))
    if (match) return match
    pageToken = page.nextPageToken || null
    url.searchParams.delete('pageToken')
  } while (pageToken)
  return null
}

async function contactToGoogleModel(context: NonNullableContext, contactId: string) {
  const { data: contact, error } = await context.service.from('crm_contacts').select('id,company_id,version,display_name,organization_name,responsible_name,job_title,department,sync_preference,deleted_at')
    .eq('id', contactId).eq('company_id', context.tenant.companyId).maybeSingle()
  if (error || !contact) throw new ContactsGoogleError('contact_lookup_failed', 503)
  const { data: methods, error: methodError } = await context.service.from('crm_contact_methods').select('kind,value,is_google_managed')
    .eq('contact_id', contactId).eq('company_id', context.tenant.companyId)
  if (methodError) throw new ContactsGoogleError('contact_lookup_failed', 503)
  return { ...contact, emails: methods.filter(row => row.kind === 'email').map(row => row.value), phones: methods.filter(row => row.kind === 'phone').map(row => row.value) }
}

async function saveMapping(context: NonNullableContext, person: any, contact: any, source: 'contacts' | 'other_contacts' = 'contacts') {
  const mapped = normalizeGooglePerson(person)
  if (!mapped) throw new ContactsGoogleError('invalid_google_person', 502)
  const { error } = await context.service.from('google_contact_mappings').upsert({
    company_id: context.tenant.companyId, google_account_id: context.account.id, contact_id: contact.id, source,
    resource_name: mapped.resource_name, remote_etag: mapped.etag || null, remote_update_time: mapped.source_updated_at,
    last_synced_local_version: contact.version, base_snapshot: projectManagedContact({ ...contact, emails: contact.emails ?? [], phones: contact.phones ?? [] }),
    last_seen_at: new Date().toISOString(), sync_enabled: source === 'contacts', suppressed: false, updated_at: new Date().toISOString(),
  }, { onConflict: 'google_account_id,source,resource_name' })
  if (error) throw new ContactsGoogleError('contact_mapping_save_failed', 503)
}

async function processQueueItem(context: NonNullableContext, item: any, leaseId: string) {
  if (item.operation === 'delete') {
    const { data: mapping } = await context.service.from('google_contact_mappings').select('id,source,resource_name,remote_etag,contact_id')
      .eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', item.contact_id).eq('source', 'contacts').maybeSingle()
    if (!mapping) throw new ContactsGoogleError('remote_mapping_missing', 409)
    const url = googlePersonUrl(mapping.resource_name)
    url.pathname += ':deleteContact'
    await peopleRequest(context, url, { method: 'DELETE' }, 'write')
    await context.service.from('google_contact_mappings').update({ contact_id: null, sync_enabled: false, suppressed: true, updated_at: new Date().toISOString() }).eq('id', mapping.id).eq('company_id', context.tenant.companyId)
    await context.service.from('google_contact_sync_queue').update({ contact_id: null, status: 'done', processing_lease_id: null, processing_lease_expires_at: null, updated_at: new Date().toISOString() }).eq('id', item.id).eq('processing_lease_id', leaseId)
    if (item.contact_id) await context.service.from('crm_contacts').delete().eq('id', item.contact_id).eq('company_id', context.tenant.companyId).not('deleted_at', 'is', null)
    return
  }
  if (!item.contact_id) throw new ContactsGoogleError('queue_contact_missing', 409)
  const contact = await contactToGoogleModel(context, item.contact_id)
  if (contact.deleted_at) throw new ContactsGoogleError('contact_pending_remote_delete', 409)
  const mappingResult = await context.service.from('google_contact_mappings').select('*').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', item.contact_id).eq('source', 'contacts').eq('sync_enabled', true).eq('suppressed', false).maybeSingle()
  if (mappingResult.error) throw new ContactsGoogleError('contact_mapping_read_failed', 503)
  let remote: any
  if (item.operation === 'create' || !mappingResult.data) {
    remote = await remotePersonByMarker(context, item.contact_id)
    const createDecision = resolveAmbiguousCreateRetry(item.error_code, Boolean(remote))
    if (!remote && createDecision !== 'create') {
      // A timed-out create may already have succeeded remotely. Keep reconciling
      // by its clientData marker, but never issue a second POST while the prior
      // result is ambiguous and the marker has not become visible yet.
      throw new ContactsGoogleError('create_result_ambiguous_needs_review', 409)
    }
    if (!remote && createDecision === 'create') {
      const url = new URL(`${API_ROOT}/people:createContact`)
      url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
      const payload = buildGoogleContactPayload(contact, item.contact_id)
      try { remote = await peopleRequest(context, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 'write') }
      catch (error) {
        const code = error instanceof ContactsGoogleError && ['write_result_ambiguous', 'temporary_failure'].includes(error.code) ? 'reconcile' : 'failed'
        await context.service.from('google_contact_sync_queue').update({ status: code, error_code: error instanceof ContactsGoogleError ? error.code : 'create_failed', next_attempt_at: new Date(Date.now() + 30_000).toISOString(), processing_lease_id: null, processing_lease_expires_at: null, updated_at: new Date().toISOString() }).eq('id', item.id).eq('processing_lease_id', leaseId)
        return
      }
    }
  } else {
    const mapping = mappingResult.data
    const currentUrl = googlePersonUrl(mapping.resource_name)
    currentUrl.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
    remote = await peopleRequest(context, currentUrl)
    const remoteModel = normalizeGooglePerson(remote)
    if (!remoteModel || remoteModel.removed) throw new ContactsGoogleError('remote_contact_missing', 409)
    const local = projectManagedContact(contact)
    const currentRemote = projectManagedContact({ ...remoteModel, emails: remoteModel.emails, phones: remoteModel.phones })
    const decision = reconcileManagedContact(mapping.base_snapshot ?? {}, local, currentRemote)
    if (decision.conflicts.length) {
      await context.service.from('google_contact_conflicts').insert({ company_id: context.tenant.companyId, google_account_id: context.account.id, contact_id: contact.id, changed_fields: decision.conflicts.length ? decision.conflicts : decision.localChanged, local_version: contact.version, remote_etag: remote.etag, status: 'open' })
      await context.service.from('crm_contacts').update({ sync_status: 'conflict' }).eq('id', contact.id).eq('company_id', context.tenant.companyId)
      await context.service.from('google_contact_sync_queue').update({ status: 'conflict', error_code: 'etag_conflict', processing_lease_id: null, processing_lease_expires_at: null, updated_at: new Date().toISOString() }).eq('id', item.id).eq('processing_lease_id', leaseId)
      return
    }
    const merged = decision.merged
    const payload: Record<string, any> = buildGoogleContactPayload({ ...merged, emails: merged.emails, phones: merged.phones }, contact.id)
    payload.etag = remote.etag
    payload.resourceName = mapping.resource_name
    const oldOrg = mapping.base_snapshot ?? {}
    const existingOrganizations = Array.isArray(remote.organizations) ? remote.organizations : []
    const wasCrmManaged = (org: any) => String(org?.name ?? '') === String(oldOrg.organization_name ?? '') && String(org?.title ?? '') === String(oldOrg.job_title ?? '') && String(org?.department ?? '') === String(oldOrg.department ?? '')
    const preservedOrganizations = existingOrganizations.filter((org: any) => !wasCrmManaged(org))
    payload.organizations = [...(payload.organizations ?? []), ...preservedOrganizations]
    const existingNames = Array.isArray(remote.names) ? remote.names : []
    payload.names = [...(payload.names ?? []), ...existingNames.filter((name: any) => !name?.metadata?.primary)]
    payload.userDefined = mergeGoogleUserDefined(remote.userDefined ?? [], payload.userDefined ?? [])
    const url = googlePersonUrl(mapping.resource_name)
    url.pathname += ':updateContact'
    url.searchParams.set('updatePersonFields', 'names,emailAddresses,phoneNumbers,organizations,userDefined')
    url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
    remote = await peopleRequest(context, url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 'write')
  }
  const { data: stillClaimed } = await context.service.from('google_contact_sync_queue').select('id').eq('id', item.id).eq('status', 'processing').eq('processing_lease_id', leaseId).maybeSingle()
  if (!stillClaimed) return
  const { data: latestContact } = await context.service.from('crm_contacts').select('version,sync_preference,deleted_at').eq('id', item.contact_id).eq('company_id', context.tenant.companyId).maybeSingle()
  if (latestContact?.sync_preference === 'bidirectional' && !latestContact.deleted_at) {
    await saveMapping(context, remote, { ...contact, version: contact.version, emails: contact.emails, phones: contact.phones })
    await context.service.from('crm_contacts').update({ sync_status: Number(latestContact.version) > Number(contact.version) ? 'pending' : 'synced' }).eq('id', item.contact_id).eq('company_id', context.tenant.companyId)
  }
  await context.service.from('google_contact_sync_queue').update({ status: 'done', error_code: null, processing_lease_id: null, processing_lease_expires_at: null, updated_at: new Date().toISOString() }).eq('id', item.id).eq('processing_lease_id', leaseId)
  if (latestContact?.sync_preference === 'bidirectional' && Number(latestContact.version) > Number(contact.version)) {
    await enqueueContactOperation(context, item.contact_id, 'update', Number(latestContact.version))
  }
}

async function pushQueued(context: NonNullableContext) {
  if (!context.account.granted_scopes.includes(GOOGLE_CONTACTS_SCOPES.contacts)) return { processed: 0, failed: 0 }
  const leaseId = randomUUID()
  const { data: syncState, error: stateError } = await context.service.from('google_contact_sync_states').select('id,sync_token_encrypted')
    .eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('source', 'contacts').maybeSingle()
  if (stateError || !syncState) throw new ContactsGoogleError('sync_state_unavailable', 503)
  const now = new Date().toISOString()
  const { data: lease, error: leaseError } = await context.service.from('google_contact_sync_states').update({
    status: 'syncing', lease_id: leaseId, lease_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(), updated_at: now,
  }).eq('id', syncState.id).eq('company_id', context.tenant.companyId)
    .or(`lease_id.is.null,lease_expires_at.lt.${now}`).select('id').maybeSingle()
  if (leaseError || !lease) throw new ContactsGoogleError('sync_already_running', 409)
  try {
    const { count: activeImports, error: importError } = await context.service.from('google_contact_import_sessions')
      .select('id', { count: 'exact', head: true }).eq('company_id', context.tenant.companyId)
      .eq('google_account_id', context.account.id).in('status', ['queued', 'running', 'paused', 'awaiting_selection'])
    if (importError) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
    if ((activeImports ?? 0) > 0) throw new ContactsGoogleError('contact_import_in_progress', 409)
    return await pushQueuedWithLease(context, leaseId)
  } finally {
    await context.service.from('google_contact_sync_states').update({
      status: syncState.sync_token_encrypted ? 'ready' : 'pending', lease_id: null, lease_expires_at: null, updated_at: new Date().toISOString(),
    }).eq('id', syncState.id).eq('company_id', context.tenant.companyId).eq('lease_id', leaseId)
  }
}

async function pushQueuedWithLease(context: NonNullableContext, leaseId: string) {
  const { data: items, error } = await context.session.rpc('claim_google_contacts_sync_queue', { p_google_account_id: context.account.id, p_lease_id: leaseId, p_limit: 20 })
  if (error) throw new ContactsGoogleError('queue_claim_failed', 503)
  if (!items?.length) return { processed: 0, failed: 0 }
  const run = await context.service.from('google_contact_sync_runs').insert({ company_id: context.tenant.companyId, google_account_id: context.account.id, actor_id: context.tenant.userId, source: null, operation: 'push', status: 'running' }).select('id').single()
  if (run.error || !run.data) throw new ContactsGoogleError('sync_history_unavailable', 503)
  let failed = 0
  for (const item of (items ?? []) as any[]) {
    try { await processQueueItem(context, item, leaseId) }
    catch (error) {
      const code = error instanceof ContactsGoogleError ? error.code : 'sync_operation_failed'
      const retryAfter = error instanceof ContactsGoogleError ? (error as any).retryAfter : null
      const retryable = error instanceof ContactsGoogleError && ['quota_limited', 'temporary_failure', 'write_result_ambiguous', 'google_network_failure'].includes(code)
      const attemptsExhausted = retryable && Number(item.attempts ?? 0) >= 8
      await context.service.from('google_contact_sync_queue').update({
        status: attemptsExhausted ? 'failed' : retryable ? (code === 'write_result_ambiguous' ? 'reconcile' : 'failed') : code === 'etag_conflict' ? 'conflict' : 'failed',
        error_code: code.slice(0, 80), next_attempt_at: attemptsExhausted ? '9999-12-31T23:59:59.999Z' : new Date(Date.now() + retryDelayMs({ attempt: item.attempts ?? 0, retryAfter, maxDelayMs: 60_000 })).toISOString(),
        processing_lease_id: null, processing_lease_expires_at: null, updated_at: new Date().toISOString(),
      }).eq('id', item.id).eq('processing_lease_id', leaseId)
      if (item.contact_id) {
        if (code === 'etag_conflict') {
          const { data: mapping } = await context.service.from('google_contact_mappings').select('remote_etag').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', item.contact_id).eq('source', 'contacts').maybeSingle()
          const { data: contact } = await context.service.from('crm_contacts').select('version').eq('id', item.contact_id).eq('company_id', context.tenant.companyId).maybeSingle()
          const { data: existing } = await context.service.from('google_contact_conflicts').select('id').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', item.contact_id).eq('status', 'open').maybeSingle()
          if (!existing && contact) await context.service.from('google_contact_conflicts').insert({ company_id: context.tenant.companyId, google_account_id: context.account.id, contact_id: item.contact_id, changed_fields: ['etag_changed'], local_version: contact.version, remote_etag: mapping?.remote_etag ?? null, status: 'open' })
        }
        await context.service.from('crm_contacts').update({ sync_status: code === 'etag_conflict' ? 'conflict' : 'error' }).eq('id', item.contact_id).eq('company_id', context.tenant.companyId)
      }
    }
  }
  const itemIds = (items as any[]).map(item => item.id)
  const { data: finalItems, error: finalItemsError } = await context.service.from('google_contact_sync_queue').select('id,operation,status').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).in('id', itemIds)
  if (finalItemsError) throw new ContactsGoogleError('sync_history_unavailable', 503)
  const completed = finalItems ?? []
  const created = completed.filter((item: any) => item.operation === 'create' && item.status === 'done').length
  const updated = completed.filter((item: any) => item.operation === 'update' && item.status === 'done').length
  const removed = completed.filter((item: any) => item.operation === 'delete' && item.status === 'done').length
  failed += completed.filter((item: any) => item.status !== 'done').length
  await context.service.from('google_contact_sync_runs').update({ status: failed ? 'partial' : 'ready', created_count: created, updated_count: updated, removed_count: removed, finished_at: new Date().toISOString() }).eq('id', run.data.id).eq('company_id', context.tenant.companyId)
  return { processed: (items ?? []).length, failed }
}

export async function runGoogleContactsSync(sources: Array<'contacts' | 'other_contacts'> = ['contacts']) {
  requireContactsSyncEnabled()
  if (!sources.length || sources.some(source => source !== 'contacts')) throw new ContactsGoogleError('contacts_main_source_only', 400)
  const context = await getContactsGoogleContext()
  if (!context.account) throw new ContactsGoogleError('google_contacts_not_connected', 409)
  if (context.account.status === 'reauthorization_required') throw new ContactsGoogleError('reauthorization_required', 401)
  const { count: activeImports, error: importCheckError } = await context.service.from('google_contact_import_sessions')
    .select('id', { count: 'exact', head: true }).eq('company_id', context.tenant.companyId)
    .eq('google_account_id', context.account.id).in('status', ['queued', 'running', 'paused', 'awaiting_selection'])
  if (importCheckError) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  if ((activeImports ?? 0) > 0) throw new ContactsGoogleError('contact_import_in_progress', 409)
  const writes = await pushQueued(context as NonNullableContext)
  const results = []
  for (const source of [...new Set(sources)]) results.push(await runPull(context as NonNullableContext, source))
  return { writes, sources: results }
}

export async function reprocessFailedGoogleContactOperations() {
  requireContactsSyncEnabled()
  const context = await getContactsGoogleContext()
  if (!context.account) throw new ContactsGoogleError('google_contacts_not_connected', 409)
  const now = new Date().toISOString()
  const ambiguousCodes = ['write_result_ambiguous', 'create_result_ambiguous_needs_review']
  const { data: ambiguous, error: ambiguousError } = await context.service.from('google_contact_sync_queue').update({ status: 'reconcile', attempts: 0, next_attempt_at: now, processing_lease_id: null, processing_lease_expires_at: null, updated_at: now })
    .eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).in('status', ['failed', 'reconcile']).in('error_code', ambiguousCodes).select('id')
  if (ambiguousError) throw new ContactsGoogleError('queue_reprocess_failed', 503)
  const { data, error } = await context.service.from('google_contact_sync_queue').update({ status: 'pending', attempts: 0, next_attempt_at: now, error_code: null, processing_lease_id: null, processing_lease_expires_at: null, updated_at: now })
    .eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).in('status', ['failed', 'reconcile'])
    .or('error_code.is.null,error_code.not.in.(write_result_ambiguous,create_result_ambiguous_needs_review)').select('id')
  if (error) throw new ContactsGoogleError('queue_reprocess_failed', 503)
  return { requeued: (data?.length ?? 0) + (ambiguous?.length ?? 0), heldForReconciliation: ambiguous?.length ?? 0 }
}

export async function disconnectGoogleContacts() {
  const context = await getContactsGoogleContext()
  if (!context.account) return { disconnected: false }
  const { data: maps } = await context.service.from('google_contact_mappings').select('contact_id').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).not('contact_id', 'is', null)
  const contactIds = [...new Set((maps ?? []).map(row => row.contact_id).filter(Boolean))]
  if (contactIds.length) {
    await context.service.from('crm_contacts').update({ sync_preference: 'local_only', sync_status: 'local_only' }).eq('company_id', context.tenant.companyId).in('id', contactIds)
    await context.service.from('crm_contact_methods').update({ is_google_managed: false }).eq('company_id', context.tenant.companyId).in('contact_id', contactIds)
  }
  tokenCoordinator.invalidate(accountTokenKey(context.account))
  const { error } = await context.service.from('google_contacts_accounts').delete().eq('id', context.account.id).eq('company_id', context.tenant.companyId).eq('connected_by', context.tenant.userId)
  if (error) throw new ContactsGoogleError('contacts_disconnect_failed', 503)
  return { disconnected: true }
}

export async function resolveGoogleContactConflict(conflictId: string, resolution: 'keep_crm' | 'keep_google' | 'keep_separate' | 'merge', mergeValues?: Record<string, unknown>) {
  const context = await getContactsGoogleContext()
  if (!context.account) throw new ContactsGoogleError('google_contacts_not_connected', 409)
  const { data: conflict, error } = await context.service.from('google_contact_conflicts').select('*').eq('id', conflictId).eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('status', 'open').maybeSingle()
  if (error || !conflict) throw new ContactsGoogleError('conflict_not_found', 404)
  const { data: contactVersion, error: versionError } = await context.service.from('crm_contacts').select('version').eq('id', conflict.contact_id).eq('company_id', context.tenant.companyId).maybeSingle()
  if (versionError || !contactVersion) throw new ContactsGoogleError('conflict_not_found', 404)
  if (Number(contactVersion.version) !== Number(conflict.local_version)) throw new ContactsGoogleError('conflict_contact_changed', 409)
  const { data: mapping } = await context.service.from('google_contact_mappings').select('*').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', conflict.contact_id).eq('source', 'contacts').maybeSingle()
  if (resolution === 'keep_separate' || conflict.changed_fields.includes('google_contact_removed')) {
    await context.service.from('google_contact_mappings').update({ contact_id: null, sync_enabled: false, suppressed: true, updated_at: new Date().toISOString() }).eq('id', mapping?.id ?? '').eq('company_id', context.tenant.companyId)
    await context.service.from('crm_contacts').update({ sync_preference: 'local_only', sync_status: 'local_only' }).eq('id', conflict.contact_id).eq('company_id', context.tenant.companyId)
  } else if (resolution === 'keep_crm') {
    if (!mapping) throw new ContactsGoogleError('contact_mapping_missing', 409)
    const url = googlePersonUrl(mapping.resource_name)
    url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
    const remote = await peopleRequest(context as NonNullableContext, url)
    const normalized = normalizeGooglePerson(remote)
    if (!normalized || normalized.removed) throw new ContactsGoogleError('remote_contact_missing', 409)
    await context.service.from('google_contact_mappings').update({ remote_etag: normalized.etag, base_snapshot: projectManagedContact(normalized), remote_update_time: normalized.source_updated_at, updated_at: new Date().toISOString() }).eq('id', mapping.id).eq('company_id', context.tenant.companyId)
    await enqueueContactOperation(context as NonNullableContext, conflict.contact_id, 'update', Number(conflict.local_version))
    await context.service.from('crm_contacts').update({ sync_status: 'pending' }).eq('id', conflict.contact_id).eq('company_id', context.tenant.companyId)
  } else if (resolution === 'keep_google' || resolution === 'merge') {
    if (!mapping) throw new ContactsGoogleError('contact_mapping_missing', 409)
    const url = googlePersonUrl(mapping.resource_name)
    url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
    const remote = await peopleRequest(context as NonNullableContext, url)
    const normalized = normalizeGooglePerson(remote)
    if (!normalized || normalized.removed) throw new ContactsGoogleError('remote_contact_missing', 409)
    const allowed = ['display_name', 'organization_name', 'responsible_name', 'job_title', 'department']
    const cleanMerge: Record<string, any> = Object.fromEntries(Object.entries(mergeValues ?? {}).filter(([key, value]) => allowed.includes(key) && typeof value === 'string').map(([key, value]) => [key, String(value).trim().slice(0, key === 'job_title' || key === 'department' ? 120 : 180)]))
    if (Array.isArray(mergeValues?.emails)) cleanMerge.emails = [...new Set(mergeValues.emails.filter((value): value is string => typeof value === 'string').map(normalizeGoogleContactEmail).filter(value => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)).slice(0, 40))]
    if (Array.isArray(mergeValues?.phones)) cleanMerge.phones = [...new Set(mergeValues.phones.filter((value): value is string => typeof value === 'string').map(normalizeGoogleContactPhone).filter(value => value.length >= 7 && value.length <= 15).slice(0, 40))]
    const update = resolution === 'keep_google' ? projectManagedContact(normalized) : { ...projectManagedContact(normalized), ...cleanMerge }
    const nextVersion = Number(conflict.local_version) + 1
    await context.service.from('crm_contacts').update({ display_name: update.display_name, organization_name: update.organization_name || null, responsible_name: update.responsible_name || null, job_title: update.job_title || null, department: update.department || null, sync_status: resolution === 'merge' ? 'pending' : 'synced', version: nextVersion, updated_at: new Date().toISOString() }).eq('id', conflict.contact_id).eq('company_id', context.tenant.companyId)
    const { data: currentMethods } = await context.service.from('crm_contact_methods').select('kind,value,is_google_managed').eq('contact_id', conflict.contact_id).eq('company_id', context.tenant.companyId)
    for (const kind of ['email', 'phone'] as const) {
      if (resolution === 'merge' && !Object.hasOwn(cleanMerge, kind === 'email' ? 'emails' : 'phones')) continue
      await context.service.from('crm_contact_methods').delete().eq('contact_id', conflict.contact_id).eq('company_id', context.tenant.companyId).eq('kind', kind).eq('is_google_managed', true)
      const values = kind === 'email' ? update.emails : update.phones
      const unmanaged = (currentMethods ?? []).filter(row => row.kind === kind && !row.is_google_managed)
      const incoming = values.filter((value: string) => !unmanaged.some(row => kind === 'email' ? normalizeGoogleContactEmail((row as any).value) === normalizeGoogleContactEmail(value) : normalizeGoogleContactPhone((row as any).value) === normalizeGoogleContactPhone(value)))
      if (incoming.length) await context.service.from('crm_contact_methods').insert(incoming.map((value: string, position: number) => ({ company_id: context.tenant.companyId, contact_id: conflict.contact_id, kind, value, normalized_value: kind === 'email' ? normalizeGoogleContactEmail(value) : normalizeGoogleContactPhone(value), label: '', is_primary: unmanaged.length === 0 && position === 0, is_whatsapp: false, is_google_managed: true, position })))
    }
    await context.service.from('google_contact_mappings').update({ remote_etag: remote.etag, base_snapshot: projectManagedContact(normalized), last_synced_local_version: resolution === 'merge' ? Number(conflict.local_version) : nextVersion, updated_at: new Date().toISOString() }).eq('id', mapping.id).eq('company_id', context.tenant.companyId)
    if (resolution === 'merge') await enqueueContactOperation(context as NonNullableContext, conflict.contact_id, 'update', nextVersion)
  } else throw new ContactsGoogleError('invalid_conflict_resolution', 400)
  const status = resolution === 'keep_crm' ? 'resolved_local' : resolution === 'keep_google' ? 'resolved_google' : resolution === 'merge' ? 'merged' : 'dismissed'
  await context.service.from('google_contact_conflicts').update({ status, resolved_by: context.tenant.userId, resolved_at: new Date().toISOString() }).eq('id', conflictId).eq('company_id', context.tenant.companyId)
  return { resolved: true, status }
}

export async function getGoogleContactConflictDetails(conflictId: string) {
  requireContactsSyncEnabled()
  const context = await getContactsGoogleContext()
  if (!context.account) throw new ContactsGoogleError('google_contacts_not_connected', 409)
  const { data: conflict, error } = await context.service.from('google_contact_conflicts').select('id,contact_id,changed_fields').eq('id', conflictId).eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('status', 'open').maybeSingle()
  if (error || !conflict) throw new ContactsGoogleError('conflict_not_found', 404)
  const [{ data: contact, error: contactError }, { data: methods, error: methodsError }, { data: mapping, error: mappingError }] = await Promise.all([
    context.service.from('crm_contacts').select('id,display_name,organization_name,responsible_name,job_title,department').eq('id', conflict.contact_id).eq('company_id', context.tenant.companyId).maybeSingle(),
    context.service.from('crm_contact_methods').select('kind,value,is_google_managed').eq('contact_id', conflict.contact_id).eq('company_id', context.tenant.companyId),
    context.service.from('google_contact_mappings').select('resource_name').eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('contact_id', conflict.contact_id).eq('source', 'contacts').maybeSingle(),
  ])
  if (contactError || methodsError || mappingError || !contact) throw new ContactsGoogleError('conflict_details_unavailable', 503)
  let remote: Record<string, any> | null = null
  if (mapping) {
    const url = googlePersonUrl(mapping.resource_name)
    url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
    const response = await peopleRequest(context as NonNullableContext, url)
    const normalized = normalizeGooglePerson(response)
    if (normalized && !normalized.removed) remote = projectManagedContact(normalized)
  }
  const local = projectManagedContact({
    ...contact,
    emails: (methods ?? []).filter(row => row.kind === 'email').map(row => row.value),
    phones: (methods ?? []).filter(row => row.kind === 'phone').map(row => row.value),
  })
  return { conflict: { id: conflict.id, changedFields: conflict.changed_fields }, local, remote }
}
