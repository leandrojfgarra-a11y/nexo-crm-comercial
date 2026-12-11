import 'server-only'

import { randomUUID } from 'node:crypto'
import { decryptGmailToken, encryptGmailToken } from '@/lib/gmail/server'
import { getContactsGoogleContext, peopleRequest, ContactsGoogleError } from './google-integration.server'
import { GOOGLE_CONTACTS_SCOPES, GOOGLE_PERSON_FIELDS, classifyGoogleContactPhoneEligibility, normalizeGooglePerson, retryDelayMs } from './google-people.mjs'

const API_ROOT = 'https://people.googleapis.com/v1'
const RESOURCE_RE = /^people\/[A-Za-z0-9_-]{1,200}$/
const BATCH_SIZES = [25, 50, 100] as const
const SESSION_LEASE_SECONDS = 45
const PEOPLE_CALL_TIMEOUT_MS = 12_000

type ImportSource = 'contacts'
type ImportFilter = { query?: string; hasPhone?: boolean; hasEmail?: boolean; noName?: boolean; situation?: 'new' | 'linked' | 'possible_duplicate' | 'ignored' }
type GoogleImportPerson = {
  resource_name: string
  display_name: string
  emails: string[]
  phones: string[]
  [key: string]: unknown
}
type ImportContext = Awaited<ReturnType<typeof getContactsGoogleContext>> & {
  account: NonNullable<Awaited<ReturnType<typeof getContactsGoogleContext>>['account']>
}
type ImportSession = {
  id: string
  company_id: string
  google_account_id: string
  actor_id: string
  source: ImportSource
  status: string
  phase: 'snapshot' | 'selection' | 'import'
  page_token_encrypted: string | null
  batch_size: 25 | 50 | 100
  scanned_count: number
  google_total_count: number | null
  eligible_count: number
  no_phone_count: number
  invalid_phone_count: number
  selected_count: number
  imported_count: number
  linked_count: number
  ignored_count: number
  conflict_count: number
  pending_count: number
  error_count: number
  attempt_count: number
  next_attempt_at: string
  error_code: string | null
  created_at: string
  updated_at: string
  finished_at: string | null
}

function assertEnabled() {
  if (process.env.CONTACTS_GOOGLE_SYNC_ENABLED !== 'true') throw new ContactsGoogleError('contacts_sync_not_homologated', 423)
}

function contextWithAccount(context: Awaited<ReturnType<typeof getContactsGoogleContext>>): ImportContext {
  if (!context.account || !['connected', 'partial'].includes(context.account.status)) throw new ContactsGoogleError('google_contacts_not_connected', 409)
  return context as ImportContext
}

function assertSourcePermission(context: ImportContext, source: ImportSource) {
  if (source !== 'contacts') throw new ContactsGoogleError('contacts_main_source_only', 400)
  const scope = GOOGLE_CONTACTS_SCOPES.contacts
  if (!context.account.granted_scopes.includes(scope)) throw new ContactsGoogleError('contacts_permission_missing', 403)
}

function normalizeImportPerson(person: unknown): GoogleImportPerson | null {
  const normalized = normalizeGooglePerson(person) as GoogleImportPerson | null
  if (!normalized) return null
  return normalized
}

async function readSession(context: ImportContext, id: string) {
  const { data, error } = await context.service.from('google_contact_import_sessions').select(
    'id,company_id,google_account_id,actor_id,source,status,phase,selection_filter,page_token_encrypted,batch_size,scanned_count,google_total_count,eligible_count,no_phone_count,invalid_phone_count,selected_count,imported_count,linked_count,ignored_count,conflict_count,pending_count,error_count,attempt_count,next_attempt_at,error_code,created_at,updated_at,finished_at',
  ).eq('id', id).eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id)
    .eq('actor_id', context.tenant.userId).maybeSingle()
  if (error) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  if (!data) throw new ContactsGoogleError('import_session_not_found', 404)
  return data as ImportSession
}

function publicSession(session: ImportSession) {
  return {
    id: session.id, source: session.source, status: session.status, phase: session.phase,
    scanned: session.scanned_count, selected: session.selected_count, imported: session.imported_count,
    totalFound: session.google_total_count, eligible: session.eligible_count, noPhone: session.no_phone_count,
    invalidPhone: session.invalid_phone_count,
    linked: session.linked_count, ignored: session.ignored_count, conflicts: session.conflict_count,
    pending: session.pending_count, errors: session.error_count, batchSize: session.batch_size,
    attempts: session.attempt_count, retryAt: session.next_attempt_at, errorCode: session.error_code,
    createdAt: session.created_at, updatedAt: session.updated_at, finishedAt: session.finished_at,
    durationMs: session.finished_at ? Math.max(0, Date.parse(session.finished_at) - Date.parse(session.created_at)) : null,
  }
}

export async function startGoogleContactsImportPreview(batchSize = 25) {
  assertEnabled()
  if (!BATCH_SIZES.includes(batchSize as 25 | 50 | 100)) throw new ContactsGoogleError('invalid_import_batch_size', 400)
  const context = contextWithAccount(await getContactsGoogleContext())
  assertSourcePermission(context, 'contacts')
  const { data, error } = await context.service.from('google_contact_import_sessions').insert({
    company_id: context.tenant.companyId, google_account_id: context.account.id, actor_id: context.tenant.userId,
    source: 'contacts', status: 'queued', phase: 'snapshot',
    batch_size: batchSize, next_attempt_at: new Date().toISOString(),
  }).select('id').single()
  if (error) {
    if (error.code === '23505') {
      const { data: existing, error: existingError } = await context.service.from('google_contact_import_sessions').select(
        'id,company_id,google_account_id,actor_id,source,status,phase,selection_filter,page_token_encrypted,batch_size,scanned_count,google_total_count,eligible_count,no_phone_count,invalid_phone_count,selected_count,imported_count,linked_count,ignored_count,conflict_count,pending_count,error_count,attempt_count,next_attempt_at,error_code,created_at,updated_at,finished_at',
      ).eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('actor_id', context.tenant.userId)
        .in('status', ['queued', 'running', 'paused', 'awaiting_selection']).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!existingError && existing) return { session: publicSession(existing as ImportSession), reused: true }
      throw new ContactsGoogleError('import_session_already_active', 409)
    }
    throw new ContactsGoogleError('import_session_create_failed', 503)
  }
  return { session: publicSession(await readSession(context, data.id)), reused: false }
}

export async function getGoogleContactsImportSession(id: string) {
  const context = contextWithAccount(await getContactsGoogleContext())
  return { session: publicSession(await readSession(context, id)) }
}

export async function listGoogleContactsImportSessions(limit = 20) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ContactsGoogleError('invalid_import_history_limit', 400)
  const context = contextWithAccount(await getContactsGoogleContext())
  const { data, error } = await context.service.from('google_contact_import_sessions').select(
    'id,company_id,google_account_id,actor_id,source,status,phase,selection_filter,page_token_encrypted,batch_size,scanned_count,google_total_count,eligible_count,no_phone_count,invalid_phone_count,selected_count,imported_count,linked_count,ignored_count,conflict_count,pending_count,error_count,attempt_count,next_attempt_at,error_code,created_at,updated_at,finished_at',
  ).eq('company_id', context.tenant.companyId).eq('google_account_id', context.account.id).eq('actor_id', context.tenant.userId)
    .order('created_at', { ascending: false }).limit(limit)
  if (error) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  return { sessions: (data ?? []).map(row => publicSession(row as ImportSession)) }
}

async function rpc(context: ImportContext, name: string, args: Record<string, unknown>) {
  const { data, error } = await context.service.rpc(name, args)
  if (error) throw new ContactsGoogleError('contacts_storage_unavailable', 503)
  return data as Record<string, unknown>
}

function sanitizedGoogleError(error: unknown) {
  const code = error instanceof ContactsGoogleError ? error.code : 'google_network_failure'
  if (code === 'quota_limited' || code === 'google_rate_deferred') {
    const retryAfter = error instanceof ContactsGoogleError ? (error as ContactsGoogleError & { retryAfter?: string | null }).retryAfter : null
    const retryAfterMs = error instanceof ContactsGoogleError ? (error as ContactsGoogleError & { retryAfterMs?: number | null }).retryAfterMs : null
    return { code: 'google_quota_limited', retrySeconds: Math.ceil(Math.max(Number(retryAfterMs ?? 0), retryDelayMs({ attempt: 0, retryAfter: retryAfter ?? undefined, maxDelayMs: 900_000 })) / 1000), permanent: false }
  }
  if (code === 'temporary_failure' || code === 'google_network_failure') return { code: 'google_temporary_failure', retrySeconds: 15, permanent: false }
  if (code === 'contacts_storage_unavailable' || code === 'contacts_import_batch_failed') return { code: 'google_temporary_failure', retrySeconds: 15, permanent: false }
  if (code === 'sync_token_expired') return { code: 'google_page_expired', retrySeconds: 0, permanent: false }
  if (code === 'reauthorization_required') return { code: 'reauthorization_required', retrySeconds: 900, permanent: true }
  if (code === 'permission_required' || code === 'contacts_permission_missing') return { code: 'google_permission_required', retrySeconds: 900, permanent: true }
  return { code: 'google_snapshot_failed', retrySeconds: 60, permanent: true }
}

async function releaseAfterGoogleError(context: ImportContext, session: ImportSession, leaseId: string, error: unknown) {
  const failure = sanitizedGoogleError(error)
  if (failure.code === 'google_page_expired') {
    await rpc(context, 'reset_google_contacts_import_snapshot', {
      p_session_id: session.id, p_company_id: session.company_id, p_actor_id: session.actor_id, p_lease_id: leaseId,
    })
    return { resetSnapshot: true }
  }
  const result = await rpc(context, 'record_google_contacts_import_failure', {
    p_session_id: session.id, p_company_id: session.company_id, p_actor_id: session.actor_id,
    p_lease_id: leaseId, p_code: failure.code, p_retry_seconds: failure.retrySeconds, p_permanent: failure.permanent,
  })
  return { resetSnapshot: false, failure: result }
}

export async function processNextGoogleContactsImportBatch(id: string) {
  assertEnabled()
  const context = contextWithAccount(await getContactsGoogleContext())
  let session = await readSession(context, id)
  assertSourcePermission(context, session.source)
  const leaseId = randomUUID()
  const claim = await rpc(context, 'claim_google_contacts_import_session', {
    p_session_id: session.id, p_company_id: session.company_id, p_actor_id: session.actor_id,
    p_lease_id: leaseId, p_lease_seconds: SESSION_LEASE_SECONDS,
  })
  if (!claim.claimed) return { worked: false, reason: claim.reason, session: publicSession(await readSession(context, id)) }
  session = await readSession(context, id)

  if (session.phase === 'snapshot') {
    try {
      const url = new URL(`${API_ROOT}/people/me/connections`)
      url.searchParams.set('personFields', GOOGLE_PERSON_FIELDS)
      url.searchParams.set('pageSize', '500')
      url.searchParams.set('sources', 'READ_SOURCE_TYPE_CONTACT')
      if (session.page_token_encrypted) url.searchParams.set('pageToken', decryptGmailToken(session.page_token_encrypted))
      url.searchParams.set('requestSyncToken', 'true')
      const page = await peopleRequest(context, url, { signal: AbortSignal.timeout(PEOPLE_CALL_TIMEOUT_MS) }, 'read', { maxAttempts: 1, maxRateWaitMs: 1000 })
      const remote: unknown[] = Array.isArray(page.connections) ? page.connections as unknown[] : []
      const people: GoogleImportPerson[] = []
      let noPhoneCount = 0
      let invalidPhoneCount = 0
      for (const rawPerson of remote) {
        const phoneEligibility = classifyGoogleContactPhoneEligibility(rawPerson)
        const person = normalizeImportPerson(rawPerson)
        if (phoneEligibility.eligible && person) {
          person.phones = phoneEligibility.phones
          people.push(person)
        } else if (phoneEligibility.reason === 'invalid') invalidPhoneCount += 1
        else noPhoneCount += 1
      }
      const done = !page.nextPageToken
      const checkpoint = await rpc(context, 'checkpoint_google_contacts_import_page', {
        p_session_id: session.id, p_company_id: session.company_id, p_actor_id: session.actor_id,
        p_lease_id: leaseId, p_people: people,
        p_next_page_token_encrypted: done ? null : encryptGmailToken(String(page.nextPageToken)),
        p_next_sync_token_encrypted: done && typeof page.nextSyncToken === 'string' ? encryptGmailToken(page.nextSyncToken) : null,
        p_done: done, p_found_count: remote.length, p_no_phone_count: noPhoneCount, p_invalid_phone_count: invalidPhoneCount,
        p_total_found_count: typeof page.totalItems === 'number' && Number.isInteger(page.totalItems) ? page.totalItems : null,
      })
      return { worked: true, phase: 'snapshot', ...checkpoint, session: publicSession(await readSession(context, id)) }
    } catch (error) {
      await releaseAfterGoogleError(context, session, leaseId, error)
      throw error instanceof ContactsGoogleError ? error : new ContactsGoogleError('google_snapshot_failed', 502)
    }
  }

  try {
    const { data: category, error } = await context.service.from('crm_contact_categories').select('id')
      .eq('company_id', context.tenant.companyId).eq('normalized_name', 'outros').eq('is_active', true).maybeSingle()
    if (error || !category) throw new ContactsGoogleError('contact_category_unavailable', 503)
    const result = await rpc(context, 'process_google_contacts_import_batch', {
      p_session_id: session.id, p_company_id: session.company_id, p_actor_id: session.actor_id,
      p_lease_id: leaseId, p_category_id: category.id, p_limit: session.batch_size,
    })
    return { worked: true, phase: 'import', ...result, session: publicSession(await readSession(context, id)) }
  } catch (error) {
    await releaseAfterGoogleError(context, session, leaseId, error)
    throw error instanceof ContactsGoogleError ? error : new ContactsGoogleError('contacts_import_batch_failed', 503)
  }
}

export async function controlGoogleContactsImportSession(id: string, action: 'pause' | 'resume' | 'cancel' | 'retry_failures') {
  assertEnabled()
  const context = contextWithAccount(await getContactsGoogleContext())
  const session = await readSession(context, id)
  const result = await rpc(context, 'control_google_contacts_import_session', {
    p_session_id: session.id, p_company_id: session.company_id, p_actor_id: context.tenant.userId, p_action: action,
  })
  if (!result.ok) throw new ContactsGoogleError(result.reason === 'not_found' ? 'import_session_not_found' : 'invalid_import_transition', result.reason === 'not_found' ? 404 : 409)
  return { result, session: publicSession(await readSession(context, id)) }
}

export async function setGoogleContactsImportSelection(input: {
  sessionId: string
  operation: 'page' | 'filtered' | 'all' | 'clear'
  resourceNames?: string[]
  selected?: boolean
  filter?: ImportFilter
}) {
  assertEnabled()
  const context = contextWithAccount(await getContactsGoogleContext())
  const session = await readSession(context, input.sessionId)
  if (session.source !== 'contacts' || session.phase !== 'selection') throw new ContactsGoogleError('import_selection_closed', 409)
  const names = input.resourceNames ?? []
  if (input.operation === 'page' && (names.length < 1 || names.length > 100 || names.some(name => !RESOURCE_RE.test(name)))) {
    throw new ContactsGoogleError('invalid_import_selection', 400)
  }
  const filter: ImportFilter & { selected?: boolean } = {
    ...(input.filter ?? {}),
    ...(input.operation === 'page' ? { selected: input.selected === true } : {}),
  }
  const result = await rpc(context, 'set_google_contacts_import_selection', {
    p_session_id: session.id, p_company_id: context.tenant.companyId, p_actor_id: context.tenant.userId,
    p_operation: input.operation, p_resource_names: input.operation === 'page' ? names : null, p_filter: filter,
  })
  return { selected: result.selected, session: publicSession(await readSession(context, session.id)) }
}

export async function confirmGoogleContactsImportSession(id: string) {
  assertEnabled()
  const context = contextWithAccount(await getContactsGoogleContext())
  const session = await readSession(context, id)
  const result = await rpc(context, 'confirm_google_contacts_import_session', {
    p_session_id: session.id, p_company_id: context.tenant.companyId, p_actor_id: context.tenant.userId,
  })
  return { result, session: publicSession(await readSession(context, id)) }
}

export async function previewGoogleContactsImportPage(input: {
  sessionId: string
  source: ImportSource
  offset?: number
  pageSize?: number
  filter?: ImportFilter
}) {
  assertEnabled()
  const pageSize = input.pageSize ?? 50
  if (!BATCH_SIZES.includes(pageSize as 25 | 50 | 100)) throw new ContactsGoogleError('invalid_preview_page_size', 400)
  if (!Number.isSafeInteger(input.offset ?? 0) || (input.offset ?? 0) < 0 || (input.offset ?? 0) > 10_000_000) throw new ContactsGoogleError('invalid_preview_offset', 400)
  if (input.source !== 'contacts') throw new ContactsGoogleError('contacts_main_source_only', 400)
  const context = contextWithAccount(await getContactsGoogleContext())
  assertSourcePermission(context, input.source)
  const session = await readSession(context, input.sessionId)
  if (session.source !== 'contacts') throw new ContactsGoogleError('contacts_main_source_only', 400)
  return await rpc(context, 'list_google_contacts_import_preview', {
    p_session_id: session.id, p_company_id: context.tenant.companyId, p_actor_id: context.tenant.userId,
    p_filter: input.filter ?? {}, p_limit: pageSize, p_offset: input.offset ?? 0,
  })
}
