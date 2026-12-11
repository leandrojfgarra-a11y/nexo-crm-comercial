export const GOOGLE_CONTACTS_SCOPES = Object.freeze({
  openid: 'openid',
  email: 'email',
  contacts: 'https://www.googleapis.com/auth/contacts',
  otherContacts: 'https://www.googleapis.com/auth/contacts.other.readonly',
})
export const CONTACTS_GOOGLE_SCOPES = Object.freeze([
  GOOGLE_CONTACTS_SCOPES.openid,
  GOOGLE_CONTACTS_SCOPES.email,
  GOOGLE_CONTACTS_SCOPES.contacts,
  GOOGLE_CONTACTS_SCOPES.otherContacts,
])
export const CONTACTS_GOOGLE_RECOGNIZED_SCOPES = Object.freeze([
  ...CONTACTS_GOOGLE_SCOPES,
  'https://www.googleapis.com/auth/contacts.readonly',
])
export const CONTACTS_GOOGLE_REQUIRED_SCOPES = Object.freeze([
  GOOGLE_CONTACTS_SCOPES.openid,
  GOOGLE_CONTACTS_SCOPES.email,
  GOOGLE_CONTACTS_SCOPES.contacts,
])

const GOOGLE_SCOPE_ALIASES = Object.freeze({
  openid: GOOGLE_CONTACTS_SCOPES.openid,
  email: GOOGLE_CONTACTS_SCOPES.email,
  'https://www.googleapis.com/auth/userinfo.email': GOOGLE_CONTACTS_SCOPES.email,
  contacts: GOOGLE_CONTACTS_SCOPES.contacts,
  'https://www.googleapis.com/auth/contacts': GOOGLE_CONTACTS_SCOPES.contacts,
  'https://www.google.com/m8/feeds/': GOOGLE_CONTACTS_SCOPES.contacts,
  'contacts.readonly': 'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/contacts.readonly': 'https://www.googleapis.com/auth/contacts.readonly',
  'contacts.other.readonly': GOOGLE_CONTACTS_SCOPES.otherContacts,
  'https://www.googleapis.com/auth/contacts.other.readonly': GOOGLE_CONTACTS_SCOPES.otherContacts,
})
const GOOGLE_SCOPE_LABELS = Object.freeze({
  openid: GOOGLE_CONTACTS_SCOPES.openid,
  email: GOOGLE_CONTACTS_SCOPES.email,
  contacts: GOOGLE_CONTACTS_SCOPES.contacts,
  contactsReadonly: 'https://www.googleapis.com/auth/contacts.readonly',
  otherContacts: GOOGLE_CONTACTS_SCOPES.otherContacts,
})

export function createContactsGoogleAuthorizationParams({ clientId, redirectUri, state }) {
  return new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: CONTACTS_GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  })
}

export function normalizeContactsGoogleScopes(value) {
  const scopes = Array.isArray(value) ? value : String(value ?? '').split(/\s+/)
  return [...new Set(scopes.map(scope => String(scope).trim()).filter(Boolean).map(scope => GOOGLE_SCOPE_ALIASES[scope] ?? scope))]
}

export function filterContactsGoogleScopes(value) {
  return normalizeContactsGoogleScopes(value).filter(scope => CONTACTS_GOOGLE_RECOGNIZED_SCOPES.includes(scope))
}

export async function resolveContactsGoogleScopes(tokens, lookupTokenInfo) {
  const scopeFieldPresent = typeof tokens?.scope === 'string' && tokens.scope.trim().length > 0
  let rawScopes = scopeFieldPresent ? tokens.scope : ''
  let scopeLookupHttpStatus = null
  if (!scopeFieldPresent) {
    const tokenInfo = await lookupTokenInfo(tokens?.access_token)
    scopeLookupHttpStatus = tokenInfo?.status ?? null
    rawScopes = tokenInfo?.ok === true && typeof tokenInfo.scope === 'string' ? tokenInfo.scope : ''
  }
  return { scopes: filterContactsGoogleScopes(rawScopes), scopeFieldPresent, scopeLookupHttpStatus }
}

export function diagnoseContactsGoogleScopes(grantedScopes, { scopeFieldPresent = false, scopeLookupHttpStatus = null } = {}) {
  const granted = new Set(normalizeContactsGoogleScopes(grantedScopes))
  const identityGranted = granted.has(GOOGLE_SCOPE_LABELS.openid) && granted.has(GOOGLE_SCOPE_LABELS.email)
  const contactsWriteGranted = granted.has(GOOGLE_SCOPE_LABELS.contacts)
  const contactsReadGranted = contactsWriteGranted || granted.has(GOOGLE_SCOPE_LABELS.contactsReadonly)
  const otherContactsGranted = granted.has(GOOGLE_SCOPE_LABELS.otherContacts)
  const missingRequiredScopes = []
  if (!granted.has(GOOGLE_SCOPE_LABELS.openid)) missingRequiredScopes.push('openid')
  if (!granted.has(GOOGLE_SCOPE_LABELS.email)) missingRequiredScopes.push('email')
  if (!contactsWriteGranted) missingRequiredScopes.push('contacts')
  const recognizedScopes = new Set([
    GOOGLE_SCOPE_LABELS.openid, GOOGLE_SCOPE_LABELS.email, GOOGLE_SCOPE_LABELS.contacts,
    GOOGLE_SCOPE_LABELS.contactsReadonly, GOOGLE_SCOPE_LABELS.otherContacts,
  ])
  const recognizedScopeCount = [...granted].filter(scope => recognizedScopes.has(scope)).length
  return {
    scopeFieldPresent: scopeFieldPresent === true,
    recognizedScopeCount,
    contactsReadGranted,
    contactsWriteGranted,
    otherContactsGranted,
    identityGranted,
    missingRequiredScopes,
    scopeLookupHttpStatus: Number.isInteger(scopeLookupHttpStatus) && scopeLookupHttpStatus >= 100 && scopeLookupHttpStatus <= 599
      ? scopeLookupHttpStatus : null,
  }
}

export function hasContactsGooglePermissions(grantedScopes) {
  const diagnostic = diagnoseContactsGoogleScopes(grantedScopes)
  return diagnostic.identityGranted && diagnostic.contactsWriteGranted
}

export function normalizeContactsGoogleIdentity(profile) {
  const sub = typeof profile?.sub === 'string' ? profile.sub.trim() : ''
  const email = typeof profile?.email === 'string' ? profile.email.trim().toLocaleLowerCase('en-US') : ''
  if (!sub || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || profile?.email_verified !== true) return null
  return { sub, email }
}
export const GOOGLE_PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,organizations,metadata,clientData,userDefined'
export const DEFAULT_GOOGLE_CATEGORY = 'outros'
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const MANAGED_FIELDS = ['display_name', 'organization_name', 'responsible_name', 'job_title', 'department', 'emails', 'phones']

export function normalizeGoogleContactEmail(value) {
  return typeof value === 'string' ? value.trim().toLocaleLowerCase('en-US') : ''
}

export function normalizeGoogleContactPhone(value) {
  return typeof value === 'string' ? value.replace(/\D/g, '') : ''
}

export function isValidGoogleContactPhone(value) {
  const normalized = normalizeGoogleContactPhone(value)
  return normalized.length >= 7 && normalized.length <= 15
}

export function classifyGoogleContactPhoneEligibility(person) {
  const entries = Array.isArray(person?.phoneNumbers) ? person.phoneNumbers : []
  const valid = entries.filter(item => isValidGoogleContactPhone(item?.value))
  if (valid.length) return { eligible: true, reason: 'valid', phones: [...new Set(valid.map(item => String(item.value).trim()).filter(Boolean))] }
  return { eligible: false, reason: entries.length ? 'invalid' : 'no_phone', phones: [] }
}

export function normalizeGooglePerson(person) {
  const resourceName = String(person?.resourceName ?? '').trim()
  if (!/^people\/[A-Za-z0-9_-]{1,200}$/.test(resourceName)) return null
  const names = Array.isArray(person.names) ? person.names : []
  const bestName = names.find(item => item?.metadata?.primary) ?? names[0] ?? {}
  const organizations = Array.isArray(person.organizations) ? person.organizations : []
  const organization = organizations.find(item => item?.metadata?.primary) ?? organizations[0] ?? {}
  const emails = [...new Map((person.emailAddresses ?? []).map(item => {
    const value = typeof item?.value === 'string' ? item.value.trim() : ''
    return [normalizeGoogleContactEmail(value), value]
  }).filter(([normalized, value]) => normalized && value.length <= 254 && EMAIL_RE.test(normalized)).map(([normalized, value]) => [normalized, value])).values()]
  const phones = [...new Map((person.phoneNumbers ?? []).map(item => {
    const value = typeof item?.value === 'string' ? item.value.trim().slice(0, 80) : ''
    return [normalizeGoogleContactPhone(value), value]
  }).filter(([normalized, value]) => normalized.length >= 7 && normalized.length <= 15 && value).map(([normalized, value]) => [normalized, value])).values()]
  const named = String(bestName.displayName ?? [bestName.givenName, bestName.familyName].filter(Boolean).join(' ') ?? '').trim().slice(0, 180)
  const displayName = named || emails[0] || 'Contato sem nome'
  const organizationName = String(organization.name ?? '').trim().slice(0, 180)
  const responsibleName = String((person.userDefined ?? []).find(item => item?.key === 'Nexo CRM Responsible')?.value ?? (organizationName ? displayName : '')).trim().slice(0, 180)
  const updatedAt = person.metadata?.sources?.find(source => source?.updateTime)?.updateTime ?? null
  return {
    resource_name: resourceName,
    etag: String(person.etag ?? '').slice(0, 256),
    display_name: displayName,
    has_name: Boolean(named),
    organization_name: organizationName,
    responsible_name: responsibleName,
    job_title: String(organization.title ?? '').trim().slice(0, 120),
    department: String(organization.department ?? '').trim().slice(0, 120),
    emails,
    phones,
    source_updated_at: updatedAt,
    removed: person.metadata?.deleted === true,
    marker: (person.clientData ?? []).find(item => item?.key === 'nexo_crm_contact_id')?.value ?? null,
  }
}

export function projectManagedContact(contact) {
  return {
    display_name: String(contact?.display_name ?? ''),
    organization_name: String(contact?.organization_name ?? ''),
    responsible_name: String(contact?.responsible_name ?? ''),
    job_title: String(contact?.job_title ?? ''),
    department: String(contact?.department ?? ''),
    emails: [...new Set((contact?.emails ?? []).map(normalizeGoogleContactEmail).filter(Boolean))].sort(),
    phones: [...new Set((contact?.phones ?? []).map(normalizeGoogleContactPhone).filter(Boolean))].sort(),
  }
}

export function reconcileManagedContact(baseValue, localValue, remoteValue) {
  const base = projectManagedContact(baseValue)
  const local = projectManagedContact(localValue)
  const remote = projectManagedContact(remoteValue)
  const localChanged = MANAGED_FIELDS.filter(field => JSON.stringify(local[field]) !== JSON.stringify(base[field]))
  const remoteChanged = MANAGED_FIELDS.filter(field => JSON.stringify(remote[field]) !== JSON.stringify(base[field]))
  const conflicts = localChanged.filter(field => remoteChanged.includes(field) && JSON.stringify(local[field]) !== JSON.stringify(remote[field]))
  const merged = { ...base }
  for (const field of MANAGED_FIELDS) merged[field] = localChanged.includes(field) ? local[field] : remote[field]
  return { merged, localChanged, remoteChanged, conflicts }
}

export function buildGoogleContactPayload(contact, contactId) {
  const words = String(contact.display_name ?? '').trim().split(/\s+/).filter(Boolean)
  const givenName = words.shift() ?? ''
  const person = {
    names: [{ givenName, familyName: words.join(' ') }],
    emailAddresses: (contact.emails ?? []).map(value => ({ value })),
    phoneNumbers: (contact.phones ?? []).map(value => ({ value })),
    organizations: contact.organization_name || contact.job_title || contact.department ? [{
      name: contact.organization_name || undefined,
      title: contact.job_title || undefined,
      department: contact.department || undefined,
    }] : [],
  }
  if (contact.responsible_name && contact.responsible_name !== contact.display_name) {
    person.userDefined = [{ key: 'Nexo CRM Responsible', value: contact.responsible_name }]
  }
  if (contactId) person.clientData = [{ key: 'nexo_crm_contact_id', value: contactId }]
  return person
}

export function mergeGoogleUserDefined(existing = [], desired = []) {
  const markerKey = 'Nexo CRM Responsible'
  const other = existing.filter(item => item?.key !== markerKey)
  const managed = desired.filter(item => item?.key === markerKey && item.value)
  return [...other, ...managed]
}

export async function collectGooglePeoplePages({ fetchPage, itemsFromPage, onItems }) {
  let pageToken = null
  let nextSyncToken = null
  let pageCount = 0
  do {
    const page = await fetchPage(pageToken)
    const items = itemsFromPage(page)
    if (onItems) await onItems(items)
    pageToken = typeof page?.nextPageToken === 'string' && page.nextPageToken ? page.nextPageToken : null
    if (!pageToken && typeof page?.nextSyncToken === 'string') nextSyncToken = page.nextSyncToken
    pageCount += 1
  } while (pageToken)
  if (!nextSyncToken) {
    const error = new Error('Google sync cursor missing')
    error.code = 'google_sync_cursor_missing'
    throw error
  }
  return { nextSyncToken, pageCount }
}

export function matchGoogleContactCandidates(person, candidates) {
  const emailSet = new Set(person.emails.map(normalizeGoogleContactEmail))
  const phoneSet = new Set(person.phones.map(normalizeGoogleContactPhone))
  const matched = (candidates ?? []).filter(candidate => {
    const candidateEmails = (candidate.emails ?? []).map(normalizeGoogleContactEmail)
    const candidatePhones = (candidate.phones ?? []).map(normalizeGoogleContactPhone)
    return candidateEmails.some(email => email && emailSet.has(email)) || candidatePhones.some(phone => phone.length >= 10 && phoneSet.has(phone))
  })
  return { matches: matched, automatic: false }
}

export function retryDelayMs({ attempt, retryAfter, now = Date.now(), maxDelayMs = 30_000 }) {
  let requested = 0
  if (typeof retryAfter === 'string' && retryAfter.trim()) {
    const seconds = Number(retryAfter)
    requested = Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.max(0, Date.parse(retryAfter) - now || 0)
  }
  const exponential = Math.min(maxDelayMs, 500 * (2 ** Math.max(0, attempt)))
  return Math.min(maxDelayMs, Math.max(exponential, requested))
}

export function resolveAmbiguousCreateRetry(previousErrorCode, markerFound) {
  if (markerFound) return 'adopt_remote'
  if (previousErrorCode === 'write_result_ambiguous' || previousErrorCode === 'create_result_ambiguous_needs_review') return 'hold_for_review'
  return 'create'
}

export function classifyContactsApiStatus(status, reason = '') {
  if (status === 401) return 'reauthorization_required'
  if (status === 403) return 'permission_required'
  if (status === 404 && reason === 'NOT_FOUND') return 'remote_contact_missing'
  if (status === 409 || status === 412) return 'etag_conflict'
  if (status === 410 || reason === 'EXPIRED_SYNC_TOKEN') return 'sync_token_expired'
  if (status === 429) return 'quota_limited'
  if (status >= 500 || status === 408) return 'temporary_failure'
  return 'request_failed'
}

export const GOOGLE_MANAGED_CONTACT_FIELDS = Object.freeze(MANAGED_FIELDS)
