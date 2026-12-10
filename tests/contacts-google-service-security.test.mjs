import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('privileged Contacts client is server-only and independent from the session bearer', async () => {
  const source = await read('../lib/contacts/google-integration.server.ts')
  const factory = source.slice(source.indexOf('export function createContactsServiceClient'), source.indexOf('type ContactsResolvedContext'))
  const context = source.slice(source.indexOf('export async function getContactsGoogleContext'), source.indexOf('function accountTokenKey'))
  assert.match(source, /^import 'server-only'/)
  assert.match(factory, /process\.env\.SUPABASE_SECRET_KEY\s*\|\|\s*process\.env\.SUPABASE_SERVICE_ROLE_KEY/)
  assert.match(factory, /createSupabaseClient\(url, key, \{ auth: \{ autoRefreshToken: false, persistSession: false \} \}\)/)
  assert.doesNotMatch(factory, /Authorization|cookies\(|createClient\(\)/i)
  assert.ok(context.indexOf('resolveTenantContext(session)') < context.indexOf('createContactsServiceClient()'))
  assert.match(context, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(context, /\.eq\('connected_by', tenant\.userId\)/)
})

test('privileged Contacts operations use only the tenant-owned account context and do not expose token fields in API results', async () => {
  const source = await read('../lib/contacts/google-integration.server.ts')
  const status = source.slice(source.indexOf('export async function getContactsGoogleStatus'), source.indexOf('function googlePersonUrl'))
  assert.doesNotMatch(status, /access_token_encrypted|refresh_token_encrypted|sync_token_encrypted/)
  assert.match(status, /session\.from\('google_contacts_accounts'\)/)
  assert.match(status, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(status, /\.eq\('connected_by', tenant\.userId\)/)
  const callback = await read('../lib/contacts/google-oauth-callback.mjs')
  assert.match(source, /verifyState: \(\{ cookie, state, userId, companyId, secret \}:/)
  assert.match(source, /verifyPeopleOAuthState\(\{ cookie, state, secret, userId, companyId, connectionId: STATE_BINDING \}\)/)
  assert.match(callback, /dependencies\.verifyState\(\{ cookie, state, userId: tenant\.userId, companyId: tenant\.companyId, secret: config\.clientSecret \}\)/)
  assert.match(source, /\.eq\('company_id', context\.tenant\.companyId\)/)
  assert.match(source, /\.eq\('connected_by', context\.tenant\.userId\)/)
  assert.match(source, /\.eq\('google_account_id', context\.account\.id\)/)
})
