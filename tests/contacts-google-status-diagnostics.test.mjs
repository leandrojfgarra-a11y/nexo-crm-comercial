import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createContactsGoogleStatusDiagnostics } from '../lib/contacts/google-status-diagnostics.mjs'
import { contactsErrorMessage, googleIntegrationState } from '../lib/contacts/diagnostics.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

const queryStages = [
  ['storage_probe', 'google_contacts_accounts'],
  ['account_lookup', 'google_contacts_accounts'],
  ['mapping_counts', 'google_contact_mappings'],
  ['mapped_contact_counts', 'google_contact_mappings'],
  ['pending_queue', 'google_contact_sync_queue'],
  ['failed_queue', 'google_contact_sync_queue'],
  ['conflict_counts', 'google_contact_conflicts'],
  ['conflict_rows', 'google_contact_conflicts'],
  ['sync_states', 'google_contact_sync_states'],
  ['sync_history', 'google_contact_sync_runs'],
]

test('records each Google status storage failure with its fixed stage and table only', () => {
  for (const [stage, expectedTable] of queryStages) {
    const events = []
    const logger = {
      info: (event, data) => events.push({ level: 'info', event, data }),
      error: (event, data) => events.push({ level: 'error', event, data }),
    }
    const diagnostics = createContactsGoogleStatusDiagnostics({
      correlationId: '08f96096-8f93-4d71-8100-0c3e35fb01d7',
      activationEnabled: true,
      configurationAvailable: false,
      logger,
    })
    const originalError = {
      code: 'PGRST116',
      status: 503,
      message: 'Private contact owner@example.invalid',
      details: 'token=should-never-be-logged',
      hint: 'company-id=private-company',
    }

    diagnostics.record(stage, originalError)

    assert.equal(events.length, 1)
    assert.equal(events[0].level, 'error')
    assert.equal(events[0].event, 'contacts.google-status.diagnostic')
    assert.deepEqual(events[0].data, {
      correlationId: '08f96096-8f93-4d71-8100-0c3e35fb01d7',
      stage,
      table: expectedTable,
      code: 'PGRST116',
      httpStatus: 503,
      result: 'error',
      activationEnabled: true,
      configurationAvailable: false,
    })
    const serialized = JSON.stringify(events)
    assert.doesNotMatch(serialized, /owner@example|should-never|private-company|message|details|hint/)
  }
})

test('sanitizes malformed database codes and only accepts a valid HTTP status', () => {
  const events = []
  const diagnostics = createContactsGoogleStatusDiagnostics({
    correlationId: 'correlation',
    activationEnabled: false,
    configurationAvailable: true,
    logger: { info: (_event, data) => events.push(data), error: (_event, data) => events.push(data) },
  })

  diagnostics.record('service_client_init', { code: 'TOKEN-SECRET-DO-NOT-LOG', status: 700, message: 'private' })
  diagnostics.record('not-a-known-stage', { code: '42501', status: 403 })

  assert.equal(events.length, 1)
  assert.equal(events[0].code, null)
  assert.equal(events[0].httpStatus, null)
  assert.equal(events[0].activationEnabled, false)
  assert.equal(events[0].configurationAvailable, true)
  assert.doesNotMatch(JSON.stringify(events), /TOKEN-SECRET|private|42501/)
})

test('status flow instruments session-scoped probe, account and every connected-account query', async () => {
  const service = await read('../lib/contacts/google-integration.server.ts')
  const route = await read('../app/api/contatos/google/status/route.ts')
  const page = await read('../app/contatos/page.tsx')
  const component = await read('../components/contacts-google-sync.tsx')
  for (const [stage] of queryStages) {
    assert.ok(service.includes(`diagnostics?.record('${stage}'`) || service.includes(`diagnostics.record('${stage}'`))
  }
  for (const stage of ['session_tenant_context', 'status_gate', 'request_failure']) {
    assert.match(service + route, new RegExp(`record\\('${stage}'`))
  }
  const statusFlow = service.slice(service.indexOf('export async function getContactsGoogleStatus'), service.indexOf('function googlePersonUrl'))
  assert.match(statusFlow, /session\.from\('google_contacts_accounts'\)/)
  assert.match(statusFlow, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(statusFlow, /\.eq\('connected_by', tenant\.userId\)/)
  assert.match(statusFlow, /select\('id,company_id,connected_by,google_email,status,is_active,granted_scopes,authorized_at'\)/)
  assert.doesNotMatch(statusFlow, /getContactsGoogleContext|createContactsServiceClient|select\('\*'\)/)
  for (const table of ['google_contact_mappings', 'google_contact_sync_queue', 'google_contact_conflicts', 'google_contact_sync_states', 'google_contact_sync_runs']) {
    assert.match(statusFlow, new RegExp(`session\\.from\\('${table}'\\)`))
  }
  assert.match(route, /'X-Contacts-Diagnostic-Id': correlationId/)
  assert.match(route, /Cache-Control': 'private, no-store, max-age=0'/)
  assert.doesNotMatch(route, /diagnosticCode\s*\}/)
  assert.match(page, /export const dynamic = 'force-dynamic'/)
  assert.match(component, /fetch\(url, \{ \.\.\.init, cache: 'no-store'/)
})

test('status reads use only existing authenticated column grants and owner RLS', async () => {
  const migration = await read('../supabase/migrations/202611300002_contacts_module.sql')
  const service = await read('../lib/contacts/google-integration.server.ts')
  const statusFlow = service.slice(service.indexOf('export async function getContactsGoogleStatus'), service.indexOf('function googlePersonUrl'))
  for (const table of ['google_contacts_accounts', 'google_contact_mappings', 'google_contact_sync_states', 'google_contact_sync_queue', 'google_contact_conflicts', 'google_contact_sync_runs']) {
    assert.match(migration, new RegExp(`grant select\\([\\s\\S]*?\\)\\s+on public\\.${table} to authenticated`, 'i'))
  }
  assert.match(migration, /google_contact_accounts_owner[\s\S]*?connected_by=auth\.uid\(\)/)
  assert.match(migration, /google_contact_mappings_owner[\s\S]*?connected_by=auth\.uid\(\)/)
  assert.match(migration, /google_contact_queue_owner[\s\S]*?created_by=auth\.uid\(\)/)
  assert.match(migration, /google_contact_sync_runs_owner[\s\S]*?actor_id=auth\.uid\(\)/)
  assert.match(statusFlow, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(statusFlow, /\.eq\('connected_by', tenant\.userId\)/)
  assert.match(statusFlow, /\.eq\('google_account_id', account\.id\)/)
  assert.doesNotMatch(statusFlow, /createContactsServiceClient|\.select\('\*'\)/)
})

test('disabled flag exits before private storage; failed status is never labeled disabled', async () => {
  const service = await read('../lib/contacts/google-integration.server.ts')
  const statusFlow = service.slice(service.indexOf('export async function getContactsGoogleStatus'), service.indexOf('function googlePersonUrl'))
  assert.ok(statusFlow.indexOf('if (!activationReady) return') < statusFlow.indexOf("session.from('google_contacts_accounts')"))
  assert.equal(googleIntegrationState({ status: { connected: false, activationReady: false, configurationReady: true } }), 'disabled')
  assert.equal(googleIntegrationState({ status: { connected: false, activationReady: true, configurationReady: false } }), 'oauth_incomplete')
  assert.equal(googleIntegrationState({ status: { connected: false, activationReady: true, configurationReady: true } }), 'awaiting_authorization')
  assert.equal(googleIntegrationState({ failed: true }), 'communication_failed')
  assert.match(contactsErrorMessage('contacts_storage_unavailable'), /armazenamento da integração Google/i)

  const component = await read('../components/contacts-google-sync.tsx')
  const workspace = await read('../components/contacts-workspace.tsx')
  assert.match(workspace, /<ContactsGoogleSync moduleReady=\{setupReady\}/)
  assert.match(component, /statusUnavailable \? <span[^>]*>Status indisponível<\/span>/)
  assert.match(component, /failed: statusFailed/)
  assert.match(component, /if \(!moduleReady\).*return/s)
  assert.doesNotMatch(component, /function ContactsGoogleSync\(\{ enabled \}/)
})
