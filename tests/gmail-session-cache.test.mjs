import test from 'node:test'
import assert from 'node:assert/strict'
import { createGmailSessionCache, gmailMessageCacheKey, gmailPageCacheKey } from '../lib/gmail/session-cache.mjs'

test('Gmail session cache expires entries, caps growth, and isolates keys', () => {
  let now = 100
  const cache = createGmailSessionCache({ now: () => now, maxEntries: 2 })
  cache.set('company-a/account-a', 'private-a', 50)
  cache.set('company-b/account-b', 'private-b', 50)
  assert.equal(cache.get('company-a/account-a'), 'private-a')
  cache.set('company-c/account-c', 'private-c', 50)
  assert.equal(cache.get('company-b/account-b'), null)
  now += 51
  assert.equal(cache.get('company-a/account-a'), null)
})

test('Gmail cache keys vary by tenant, account, folder, category, search, and page token', () => {
  const options = { folder: 'inbox', category: 'primary', query: 'invoice', field: 'all', period: '30d', after: '', before: '', pageSize: 25, pageToken: 'token-1' }
  const base = gmailPageCacheKey('company-user-account-a', options)
  assert.notEqual(base, gmailPageCacheKey('company-user-account-b', options))
  assert.notEqual(base, gmailPageCacheKey('company-user-account-a', { ...options, folder: 'sent' }))
  assert.notEqual(base, gmailPageCacheKey('company-user-account-a', { ...options, category: 'all' }))
  assert.notEqual(base, gmailPageCacheKey('company-user-account-a', { ...options, query: 'other' }))
  assert.notEqual(base, gmailPageCacheKey('company-user-account-a', { ...options, pageToken: 'token-2' }))
  assert.notEqual(gmailMessageCacheKey('tenant-a-account-a', 'message-1'), gmailMessageCacheKey('tenant-b-account-a', 'message-1'))
})
