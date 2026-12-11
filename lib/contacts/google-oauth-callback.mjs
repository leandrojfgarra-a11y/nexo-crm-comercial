import { randomUUID } from 'node:crypto'

const STAGES = new Set([
  'callback_received', 'configuration_validation', 'session_recovery', 'tenant_identification',
  'state_validation', 'service_client_creation', 'privileged_access_check', 'token_exchange',
  'scope_validation', 'refresh_token_check', 'google_identity_query', 'identity_validation',
  'token_encryption', 'existing_account_lookup', 'prior_account_deactivation',
  'account_persistence', 'sync_state_persistence', 'status_visibility_confirmation', 'persistence_confirmation', 'final_redirect',
])

const SAFE_APP_CODES = new Set([
  'session-expired', 'state-error', 'oauth-configuration-required', 'contacts-sync-disabled',
  'migration-required', 'authorization-unavailable', 'authorization-failed',
  'authorization-cancelled', 'identity-verification-failed', 'contacts-permission-denied',
  'offline-consent-required', 'contacts_storage_unavailable', 'contacts_server_storage_unavailable',
  'contacts_permission_denied', 'unexpected',
])
const SQL_CODE = /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/
const SAFE_MISSING_SCOPES = new Set(['openid', 'email', 'contacts'])

function safeSqlCode(error) {
  const code = typeof error?.code === 'string' ? error.code.toUpperCase() : ''
  return SQL_CODE.test(code) ? code : null
}

function safeScopeDiagnostics(value) {
  if (!value || typeof value !== 'object') return null
  const missingRequiredScopes = Array.isArray(value.missingRequiredScopes)
    ? [...new Set(value.missingRequiredScopes.filter(scope => SAFE_MISSING_SCOPES.has(scope)))]
    : []
  return {
    scopeFieldPresent: value.scopeFieldPresent === true,
    recognizedScopeCount: Number.isInteger(value.recognizedScopeCount) ? Math.max(0, Math.min(100, value.recognizedScopeCount)) : 0,
    contactsReadGranted: value.contactsReadGranted === true,
    contactsWriteGranted: value.contactsWriteGranted === true,
    otherContactsGranted: value.otherContactsGranted === true,
    identityGranted: value.identityGranted === true,
    missingRequiredScopes,
    scopeLookupHttpStatus: Number.isInteger(value.scopeLookupHttpStatus) && value.scopeLookupHttpStatus >= 100 && value.scopeLookupHttpStatus <= 599
      ? value.scopeLookupHttpStatus : null,
  }
}

export function createContactsGoogleOAuthDiagnostics({ correlationId = randomUUID(), logger = console, now = () => Date.now() } = {}) {
  return {
    correlationId,
    record(stage, result, { code = null, error = null, httpStatus = null, durationMs = 0, scopeDiagnostics = null } = {}) {
      if (!STAGES.has(stage)) return
      const safeCode = SAFE_APP_CODES.has(code) ? code : null
      const sqlState = safeSqlCode(error)
      const status = Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599
        ? httpStatus
        : Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599 ? error.status : null
      const record = {
        correlationId,
        stage,
        result: ['ok', 'denied', 'not_found'].includes(result) ? result : 'error',
        code: safeCode,
        sqlState,
        httpStatus: status,
        durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.min(300_000, Math.round(durationMs))) : 0,
      }
      const safeScopes = safeScopeDiagnostics(scopeDiagnostics)
      if (safeScopes) record.scopeDiagnostics = safeScopes
      const write = record.result === 'error' ? logger.error : logger.info
      write.call(logger, 'contacts.google-oauth.callback', record)
    },
    timed(stage, operation, onErrorCode = null) {
      const startedAt = now()
      return Promise.resolve().then(operation).then(
        value => {
          this.record(stage, 'ok', { durationMs: now() - startedAt })
          return value
        },
        error => {
          const code = typeof onErrorCode === 'function' ? onErrorCode(error) : onErrorCode
          if (error && typeof error === 'object' && SAFE_APP_CODES.has(code) && !error.publicCode) {
            Object.defineProperty(error, 'publicCode', { value: code, configurable: true })
          }
          this.record(stage, 'error', { error, code, durationMs: now() - startedAt })
          throw error
        },
      )
    },
  }
}

function redirect(requestUrl, result, correlationId) {
  const url = new URL('/contatos', requestUrl)
  url.searchParams.set('google', result)
  url.searchParams.set('google_diagnostic_id', correlationId)
  return new Response(null, { status: 302, headers: { Location: url.toString() } })
}

function clearStateCookie(response, stateCookieName, secure) {
  response.headers.append('Set-Cookie', `${stateCookieName}=; Path=/api/contatos/google/callback; Max-Age=0; HttpOnly;${secure ? ' Secure;' : ''} SameSite=Lax`)
  return response
}

function publicErrorCode(error) {
  if (error?.publicCode && SAFE_APP_CODES.has(error.publicCode)) return error.publicCode
  if (error?.code === 'unauthenticated') return 'session-expired'
  if (error?.code === 'migration_required') return 'migration-required'
  if (error?.code === 'contacts_server_storage_unavailable') return 'contacts_server_storage_unavailable'
  if (error?.code === 'contacts_permission_denied' || error?.code === '42501') return 'contacts_permission_denied'
  if (error?.code === 'contacts_storage_unavailable') return 'contacts_storage_unavailable'
  return 'unexpected'
}

function storageErrorCode(error) {
  if (SAFE_APP_CODES.has(error?.publicCode)) return error.publicCode
  if (SAFE_APP_CODES.has(error?.code)) return error.code
  if (error?.code === '42501') return 'contacts_permission_denied'
  if (['PGRST301', 'PGRST302', '28000', '28P01'].includes(String(error?.code ?? '').toUpperCase())) return 'contacts_server_storage_unavailable'
  if (['42P01', 'PGRST205', 'PGRST204'].includes(String(error?.code ?? '').toUpperCase())) return 'migration-required'
  return 'contacts_storage_unavailable'
}

function oauthError(code) {
  const error = new Error('OAuth callback failed')
  error.publicCode = code
  return error
}

export async function runContactsGoogleOAuthCallback(request, dependencies) {
  const correlationId = dependencies.correlationId ?? randomUUID()
  const diagnostics = createContactsGoogleOAuthDiagnostics({ correlationId, logger: dependencies.logger ?? console })
  const requestUrl = new URL(request.url)
  const params = requestUrl.searchParams
  const stateCookieName = dependencies.stateCookieName
  diagnostics.record('callback_received', 'ok')

  const configurationStartedAt = Date.now()
  const config = dependencies.getConfig()
  const enabled = dependencies.isEnabled()
  if (!enabled) {
    diagnostics.record('configuration_validation', 'denied', { code: 'contacts-sync-disabled', durationMs: Date.now() - configurationStartedAt })
    return redirect(request.url, 'contacts-sync-disabled', correlationId)
  }
  if (!config.configured || config.redirectUri !== `${requestUrl.origin}/api/contatos/google/callback`) {
    diagnostics.record('configuration_validation', 'error', { code: 'oauth-configuration-required', durationMs: Date.now() - configurationStartedAt })
    return redirect(request.url, 'oauth-configuration-required', correlationId)
  }
  diagnostics.record('configuration_validation', 'ok', { durationMs: Date.now() - configurationStartedAt })

  const googleError = params.get('error')
  if (googleError) {
    const result = googleError === 'access_denied' ? 'authorization-cancelled' : 'authorization-failed'
    diagnostics.record('final_redirect', 'denied', { code: result })
    return clearStateCookie(redirect(request.url, result, correlationId), stateCookieName, requestUrl.protocol === 'https:')
  }
  const code = params.get('code')
  const state = params.get('state') ?? ''
  if (!code) {
    diagnostics.record('token_exchange', 'error', { code: 'authorization-failed' })
    return clearStateCookie(redirect(request.url, 'authorization-failed', correlationId), stateCookieName, requestUrl.protocol === 'https:')
  }

  let session
  let tenant
  let service
  try {
    session = await diagnostics.timed('session_recovery', dependencies.createSession, 'session-expired')
    tenant = await diagnostics.timed('tenant_identification', () => dependencies.resolveTenant(session), 'authorization-failed')
    service = await diagnostics.timed('service_client_creation', dependencies.createServiceClient, 'contacts_server_storage_unavailable')
    await diagnostics.timed('privileged_access_check', () => dependencies.checkPrivilegedAccess(service), error => dependencies.classifyStorageError?.(error) ?? storageErrorCode(error))

    const stateStartedAt = Date.now()
    let stateValid = false
    try {
      const cookie = dependencies.readStateCookie(request.headers.get('cookie'))
      stateValid = await dependencies.verifyState({ cookie, state, userId: tenant.userId, companyId: tenant.companyId, secret: config.clientSecret })
    } catch (error) {
      diagnostics.record('state_validation', 'error', { code: 'state-error', error, durationMs: Date.now() - stateStartedAt })
      throw oauthError('state-error')
    }
    diagnostics.record('state_validation', stateValid ? 'ok' : 'denied', { code: stateValid ? null : 'state-error', durationMs: Date.now() - stateStartedAt })
    if (!stateValid) throw oauthError('state-error')

    const tokenResponse = await diagnostics.timed('token_exchange', async () => {
      const response = await dependencies.exchangeCode({ code, config })
      if (!response?.ok || !response.tokens?.access_token) throw Object.assign(new Error('Google token exchange failed'), { status: response?.status, publicCode: 'authorization-failed' })
      return response
    }, 'authorization-failed')
    const tokens = tokenResponse.tokens

    const scopeStartedAt = Date.now()
    let granted
    let scopeDiagnostics = null
    const tokenScopeFieldPresent = typeof tokens.scope === 'string' && tokens.scope.trim().length > 0
    try {
      const scopeResult = await dependencies.getGrantedScopes(tokens)
      granted = Array.isArray(scopeResult) ? scopeResult : Array.isArray(scopeResult?.scopes) ? scopeResult.scopes : []
      scopeDiagnostics = dependencies.diagnoseScopes?.(granted, {
        scopeFieldPresent: Array.isArray(scopeResult) ? false : scopeResult?.scopeFieldPresent === true,
        scopeLookupHttpStatus: Array.isArray(scopeResult) ? null : scopeResult?.scopeLookupHttpStatus,
      }) ?? null
    } catch (error) {
      scopeDiagnostics = dependencies.diagnoseScopes?.([], {
        scopeFieldPresent: tokenScopeFieldPresent,
        scopeLookupHttpStatus: error?.status,
      }) ?? null
      diagnostics.record('scope_validation', 'error', { code: 'unexpected', error, durationMs: Date.now() - scopeStartedAt, scopeDiagnostics })
      throw Object.assign(error instanceof Error ? error : new Error('Scope validation failed'), { publicCode: 'unexpected' })
    }
    const scopesValid = dependencies.hasRequiredScopes(granted)
    diagnostics.record('scope_validation', scopesValid ? 'ok' : 'denied', {
      code: scopesValid ? null : 'contacts-permission-denied', durationMs: Date.now() - scopeStartedAt, scopeDiagnostics,
    })
    if (!scopesValid) throw oauthError('contacts-permission-denied')

    const profileResponse = await diagnostics.timed('google_identity_query', () => dependencies.fetchIdentity(tokens.access_token), 'identity-verification-failed')
    const identity = dependencies.normalizeIdentity(profileResponse?.profile)
    const identityValid = Boolean(profileResponse?.ok && identity)
    diagnostics.record('identity_validation', identityValid ? 'ok' : 'denied', { code: identityValid ? null : 'identity-verification-failed', httpStatus: profileResponse?.status })
    if (!identityValid) throw oauthError('identity-verification-failed')

    const existingLookupStartedAt = Date.now()
    let prior
    try {
      prior = await dependencies.findExisting({ service, tenant, subject: identity.sub })
    } catch (error) {
      diagnostics.record('existing_account_lookup', 'error', { code: 'contacts_storage_unavailable', error, durationMs: Date.now() - existingLookupStartedAt })
      throw Object.assign(error instanceof Error ? error : new Error('Storage query failed'), { publicCode: 'contacts_storage_unavailable' })
    }
    if (prior?.error) {
      const code = dependencies.classifyStorageError?.(prior.error) ?? 'contacts_storage_unavailable'
      diagnostics.record('existing_account_lookup', 'error', { code, error: prior.error, durationMs: Date.now() - existingLookupStartedAt })
      throw Object.assign(new Error('Storage query failed'), prior.error, { publicCode: code })
    }
    diagnostics.record('existing_account_lookup', prior?.data ? 'ok' : 'not_found', { durationMs: Date.now() - existingLookupStartedAt })
    const refreshCheckStartedAt = Date.now()
    const hasRefreshToken = Boolean(tokens.refresh_token || prior?.data?.refresh_token_encrypted)
    diagnostics.record('refresh_token_check', hasRefreshToken ? 'ok' : 'denied', {
      code: hasRefreshToken ? null : 'offline-consent-required', durationMs: Date.now() - refreshCheckStartedAt,
    })
    const refreshToken = tokens.refresh_token ? await diagnostics.timed('token_encryption', () => dependencies.encryptToken(tokens.refresh_token), 'unexpected') : prior?.data?.refresh_token_encrypted
    if (!refreshToken) {
      throw oauthError('offline-consent-required')
    }
    const encryptedAccessToken = await diagnostics.timed('token_encryption', () => dependencies.encryptToken(tokens.access_token), 'unexpected')
    const grantEncryptedRefresh = tokens.refresh_token ? refreshToken : prior.data.refresh_token_encrypted

    await diagnostics.timed('prior_account_deactivation', () => dependencies.deactivatePrior({ service, tenant }), error => dependencies.classifyStorageError?.(error) ?? storageErrorCode(error))
    const saved = await diagnostics.timed('account_persistence', () => dependencies.saveAccount({
      service,
      tenant,
      identity,
      granted,
      accessTokenEncrypted: encryptedAccessToken,
      refreshTokenEncrypted: grantEncryptedRefresh,
      expiresAt: Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000,
    }), error => dependencies.classifyStorageError?.(error) ?? storageErrorCode(error))
    if (!saved?.id) throw oauthError('contacts_storage_unavailable')
    const visibleAccount = await diagnostics.timed('status_visibility_confirmation', () => dependencies.confirmStatusVisibility({ session, tenant, accountId: saved.id }), error => dependencies.classifyStorageError?.(error) ?? storageErrorCode(error))
    if (!visibleAccount?.id || visibleAccount.status !== 'connected' || visibleAccount.is_active !== true) {
      diagnostics.record('status_visibility_confirmation', 'not_found', { code: 'contacts_storage_unavailable' })
      throw oauthError('contacts_storage_unavailable')
    }
    await diagnostics.timed('sync_state_persistence', () => dependencies.saveSyncStates({ service, tenant, accountId: saved.id, granted }), error => dependencies.classifyStorageError?.(error) ?? storageErrorCode(error))
    diagnostics.record('persistence_confirmation', 'ok')

    diagnostics.record('final_redirect', 'ok', { durationMs: 0 })
    return clearStateCookie(redirect(request.url, 'connected', correlationId), stateCookieName, requestUrl.protocol === 'https:')
  } catch (error) {
    const result = publicErrorCode(error)
    diagnostics.record('final_redirect', 'error', { code: result, error })
    return clearStateCookie(redirect(request.url, result, correlationId), stateCookieName, requestUrl.protocol === 'https:')
  }
}
