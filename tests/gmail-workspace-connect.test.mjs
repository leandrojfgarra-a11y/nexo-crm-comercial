import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { getGmailConnectState } from '../lib/gmail/connect-state.mjs'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('valid config and an empty company-scoped connection enable the OAuth action', () => {
  assert.deepEqual(getGmailConnectState({ email: null, configured: true, lookupState: 'ready' }), { kind: 'available' })
})

test('an existing company connection is represented as connected, not as another connect action', () => {
  assert.deepEqual(getGmailConnectState({ email: 'connected@example.test', configured: true, lookupState: 'ready' }), { kind: 'connected' })
})

test('missing configuration leaves a visible, explained disabled action', () => {
  const state = getGmailConnectState({ email: null, configured: false, lookupState: 'ready' })
  assert.equal(state.kind, 'blocked')
  assert.match(state.reason, /OAuth Gmail.*incompleta/i)
})

test('schema unavailable, status lookup failure, and unauthorized tenant all fail closed with a reason', () => {
  for (const lookupState of ['schema-unavailable', 'lookup-failed', 'unauthorized']) {
    const state = getGmailConnectState({ email: null, configured: true, lookupState })
    assert.equal(state.kind, 'blocked', lookupState)
    assert.ok(state.reason.length > 0, lookupState)
  }
})

test('the server resolves a full authorized tenant and scopes the Gmail lookup to that company', async () => {
  const page = await read('app/email/page.tsx')
  const context = await read('lib/gmail/server.ts')
  assert.match(page, /getGmailContext\(\)/)
  assert.match(page, /\.select\('id,email'\)[\s\S]*?\.eq\('company_id', context\.companyId\)/)
  assert.doesNotMatch(page, /createAdminClient/)
  assert.doesNotMatch(page, /access_token_encrypted|refresh_token_encrypted/)
  assert.match(context, /resolveTenantContext\(supabase\)/)
})

test('available connect action starts the protected Gmail OAuth route and exposes disabled reasons accessibly', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const connectRoute = await read('app/api/gmail/connect/route.ts')
  assert.match(component, /href="\/api\/gmail\/connect"/)
  assert.match(component, /onClick=\{beginGoogleConnect\}/)
  assert.match(component, /disabled aria-describedby="gmail-connect-reason"/)
  assert.match(component, /id="gmail-connect-reason"[\s\S]*?connectState\.reason/)
  assert.match(connectRoute, /if \(!config\.configured\)/)
  assert.match(connectRoute, /await getGmailContext\(\)/)
  assert.match(connectRoute, /error\.code === 'unauthenticated'/)
  assert.match(connectRoute, /error\.code === 'unauthorized'/)
  assert.match(connectRoute, /https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/)
  assert.match(connectRoute, /nexo_gmail_oauth_state/)
})

test('connect action has a high-contrast blue treatment and clear interaction states', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const css = await read('components/gmail-workspace.module.css')
  assert.match(component, /styles\.connectButton/)
  assert.match(css, /\.connectButton\s*\{[^}]*background:\s*#1d4ed8;[^}]*color:\s*#fff;/s)
  assert.match(css, /:global\(\.dark-theme\) \.connectButton\s*\{\s*color:\s*#fff;/)
  assert.match(css, /\.connectButton:hover:not\(:disabled\)/)
  assert.match(css, /\.connectButton:focus-visible/)
  assert.match(css, /\.connectDisabled[\s\S]*?cursor:\s*not-allowed/)
  assert.match(component, /aria-busy=\{connectPending\}/)
})
