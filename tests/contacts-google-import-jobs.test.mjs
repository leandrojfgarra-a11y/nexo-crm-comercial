import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { classifyContactsApiStatus, classifyGoogleContactPhoneEligibility, isValidGoogleContactPhone, normalizeGooglePerson, retryDelayMs } from '../lib/contacts/google-people.mjs'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('Google import phone eligibility excludes email-only, name-only and invalid phones while retaining valid numbers', () => {
  const anonymous = normalizeGooglePerson({ resourceName: 'people/no-name' })
  const emailOnly = normalizeGooglePerson({ resourceName: 'people/email', emailAddresses: [{ value: 'demo@example.invalid' }] })
  const phoneOnly = normalizeGooglePerson({ resourceName: 'people/phone', phoneNumbers: [{ value: '+1 555 0100' }] })
  const ordinary = normalizeGooglePerson({ resourceName: 'people/ordinary', names: [{ displayName: 'Synthetic Contact' }] })
  assert.equal(anonymous.display_name, 'Contato sem nome')
  assert.equal(anonymous.has_name, false)
  assert.equal(emailOnly.emails[0], 'demo@example.invalid')
  assert.equal(phoneOnly.phones[0], '+1 555 0100')
  assert.equal(ordinary.display_name, 'Synthetic Contact')
  assert.equal(classifyGoogleContactPhoneEligibility({ emailAddresses: [{ value: 'x@y.test' }] }).reason, 'no_phone')
  assert.equal(classifyGoogleContactPhoneEligibility({ names: [{ displayName: 'Synthetic' }] }).eligible, false)
  assert.equal(classifyGoogleContactPhoneEligibility({ phoneNumbers: [{ value: '123' }] }).reason, 'invalid')
  assert.deepEqual(classifyGoogleContactPhoneEligibility({ phoneNumbers: [{ value: '+1 202 555 0199' }] }).phones, ['+1 202 555 0199'])
  assert.deepEqual(classifyGoogleContactPhoneEligibility({ phoneNumbers: [{ value: '123' }, { value: '+44 20 7946 0958' }] }).phones, ['+44 20 7946 0958'])
  assert.equal(classifyGoogleContactPhoneEligibility({ phoneNumbers: [{ value: '+55 32 3333-4444' }] }).eligible, true)
  assert.equal(classifyGoogleContactPhoneEligibility({ phoneNumbers: [{ value: '+55 32 98888-7777' }] }).eligible, true)
  assert.equal(classifyGoogleContactPhoneEligibility({ phoneNumbers: [{ value: '+44 20 7946 0958' }] }).eligible, true)
  const combined = normalizeGooglePerson({ resourceName: 'people/combined', emailAddresses: [{ value: 'all@example.invalid' }], phoneNumbers: [{ value: '+55 32 3333-4444' }, { value: '+55 32 98888-7777' }] })
  assert.equal(combined.emails[0], 'all@example.invalid')
  assert.equal(combined.phones.length, 2)
  const multiple = normalizeGooglePerson({ resourceName: 'people/multiple', phoneNumbers: [{ value: '+55 32 3333-4444' }, { value: '+55 32 98888-7777' }] })
  assert.equal(multiple.phones.length, 2)
  assert.equal(isValidGoogleContactPhone('+81 3 1234 5678'), true)
  assert.equal(isValidGoogleContactPhone(''), false)
})

test('Google import API errors classify rate limit, service failure, expiry and authorization distinctly', () => {
  assert.equal(classifyContactsApiStatus(429), 'quota_limited')
  assert.equal(classifyContactsApiStatus(503), 'temporary_failure')
  assert.equal(classifyContactsApiStatus(410, 'EXPIRED_SYNC_TOKEN'), 'sync_token_expired')
  assert.equal(classifyContactsApiStatus(401), 'reauthorization_required')
  assert.equal(classifyContactsApiStatus(403), 'permission_required')
  assert.equal(retryDelayMs({ attempt: 1, retryAfter: '12', maxDelayMs: 900_000 }), 12_000)
})

test('import routes are authenticated through the server context and only return allowlisted session fields', async () => {
  const service = await read('lib/contacts/google-import-jobs.server.ts')
  const sessions = await read('app/api/contatos/google/import/sessions/route.ts')
  const process = await read('app/api/contatos/google/import/sessions/[id]/process/route.ts')
  assert.match(service, /^import 'server-only'/)
  assert.match(service, /getContactsGoogleContext\(\)/)
  assert.match(service, /\.eq\('actor_id', context\.tenant\.userId\)/)
  assert.match(service, /company_id: context\.tenant\.companyId/)
  assert.match(sessions, /startGoogleContactsImportPreview/)
  assert.match(process, /processNextGoogleContactsImportBatch/)
  assert.match(service, /function publicSession\(/)
  assert.match(service, /list_google_contacts_import_preview/)
  assert.match(service, /set_google_contacts_import_selection/)
  assert.match(service, /p_found_count: remote\.length/)
  assert.match(service, /classifyGoogleContactPhoneEligibility\(rawPerson\)/)
  assert.doesNotMatch(service.slice(service.indexOf('function publicSession'), service.indexOf('export async function startGoogleContactsImportPreview')), /email|token|snapshot|resource_name/i)
})

test('import processing is request-driven, bounded and does not alter Gmail routes or OAuth scopes', async () => {
  const service = await read('lib/contacts/google-import-jobs.server.ts')
  const process = await read('app/api/contatos/google/import/sessions/[id]/process/route.ts')
  const gmailConnect = await read('app/api/gmail/connect/route.ts')
  const migration = await read('supabase/migrations/20261211015259_contacts_google_import_jobs.sql')
  assert.match(service, /PEOPLE_CALL_TIMEOUT_MS = 12_000/)
  assert.match(process, /maxDuration = 30/)
  assert.match(service, /maxAttempts: 1, maxRateWaitMs: 1000/)
  assert.match(service, /record_google_contacts_import_failure/)
  assert.match(gmailConnect, /GMAIL_SCOPES\.join\(' '\)/)
  assert.match(migration, /last_synced_local_version,sync_enabled,suppressed,updated_at/)
  assert.match(migration, /v_item\.person_snapshot,now\(\),1,false,false,now\(\)/)
  assert.match(migration, /'local_only'/)
})

test('import and preview do not log personal data or expose a diagnostic endpoint', async () => {
  const service = await read('lib/contacts/google-import-jobs.server.ts')
  const routes = await Promise.all([
    read('app/api/contatos/google/import/sessions/route.ts'),
    read('app/api/contatos/google/import/sessions/[id]/route.ts'),
    read('app/api/contatos/google/import/sessions/[id]/process/route.ts'),
    read('app/api/contatos/google/import/sessions/[id]/[action]/route.ts'),
    read('app/api/contatos/google/import/preview/page/route.ts'),
  ])
  assert.doesNotMatch(service, /console\.(log|error|warn)/)
  for (const route of routes) assert.doesNotMatch(route, /console\.(log|error|warn)/)
})

test('Google Contacts preview is a persisted phone-eligible snapshot with server-side global filters and selection', async () => {
  const migration = await read('supabase/migrations/20261211015259_contacts_google_import_jobs.sql')
  const previewRoute = await read('app/api/contatos/google/import/preview/page/route.ts')
  const selectionRoute = await read('app/api/contatos/google/import/sessions/[id]/selection/route.ts')
  const manager = await read('components/contacts-google-import-manager.tsx')
  assert.match(migration, /source text not null check \(source = 'contacts'\)/)
  assert.match(migration, /eligible contacts require a valid phone/)
  assert.match(migration, /set_google_contacts_import_selection/)
  assert.match(migration, /list_google_contacts_import_preview/)
  assert.match(migration, /i\.search_text like '%'\|\|v_query\|\|'%'/)
  assert.match(migration, /i\.selected and i\.status in \('pending','retry'\)/)
  assert.match(previewRoute, /with_phone/)
  assert.match(selectionRoute, /setGoogleContactsImportSelection/)
  assert.match(manager, /debouncedQuery/)
  assert.match(manager, /Selecionar resultados filtrados/)
  assert.match(manager, /Selecionar todos os contatos/)
  assert.match(manager, /Somente contatos salvos no Google que possuem n[uú]mero de telefone/)
  assert.doesNotMatch(manager, /people\/\$\{/i)
})

test('Google sync accepts only the main contacts source and does not create new CRM contacts without valid phone', async () => {
  const syncRoute = await read('app/api/contatos/google/sync/route.ts')
  const integration = await read('lib/contacts/google-integration.server.ts')
  const gmail = await read('app/api/gmail/connect/route.ts')
  assert.match(syncRoute, /source !== 'contacts'/)
  assert.match(integration, /if \(source !== 'contacts'\) throw new ContactsGoogleError\('contacts_main_source_only'/)
  assert.match(integration, /if \(!mapping && !person\.phones\.some\(/)
  assert.match(integration, /baselineForMerge = person\.phones\.length \? baseline/)
  assert.match(integration, /url\.searchParams\.set\('sources', 'READ_SOURCE_TYPE_CONTACT'\)/)
  assert.match(integration, /async function pushQueuedWithLease/)
  assert.match(integration, /contact_import_in_progress/)
  assert.match(gmail, /GMAIL_SCOPES\.join\(' '\)/)
  assert.doesNotMatch(integration, /export async function (?:previewGoogleContactsImport|importGoogleContactsAfterConfirmation)/)
})
