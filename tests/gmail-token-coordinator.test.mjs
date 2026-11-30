import test from 'node:test'
import assert from 'node:assert/strict'
import { createGmailTokenCoordinator } from '../lib/gmail/token-coordinator.mjs'

test('Gmail token coordinator shares one renewal across concurrent requests', async () => {
  let renewals = 0
  const coordinator = createGmailTokenCoordinator({ now: () => 1_000, skewMs: 10 })
  const args = {
    key: 'company:user:connection:fingerprint', expiresAt: 0,
    readCurrentToken: async () => 'old-token',
    renew: async () => { renewals += 1; await new Promise(resolve => setTimeout(resolve, 10)); return { token: 'new-token', encryptedToken: 'encrypted-new-token', expiresAt: 100_000 } },
  }
  const results = await Promise.all(Array.from({ length: 12 }, () => coordinator.get(args)))
  assert.equal(renewals, 1)
  assert.ok(results.every(result => result.token === 'new-token'))
})

test('Gmail token coordinator reuses a renewed token and honors invalidation', async () => {
  let renewals = 0
  let now = 1_000
  const coordinator = createGmailTokenCoordinator({ now: () => now, skewMs: 10 })
  const args = { key: 'tenant-user-account', expiresAt: 0, readCurrentToken: async () => 'old', renew: async () => ({ token: `renewed-${++renewals}`, expiresAt: now + 10_000 }) }
  assert.equal((await coordinator.get(args)).token, 'renewed-1')
  assert.equal((await coordinator.get(args)).token, 'renewed-1')
  coordinator.invalidate(args.key)
  assert.equal((await coordinator.get(args)).token, 'renewed-2')
  now += 20_000
  assert.equal((await coordinator.get(args)).token, 'renewed-3')
})

test('Gmail token coordinator never shares a token across different tenant or connection keys', async () => {
  const coordinator = createGmailTokenCoordinator({ now: () => 1_000, skewMs: 10 })
  const renewals = []
  const createArgs = (key, token) => ({ key, expiresAt: 0, readCurrentToken: async () => 'old', renew: async () => { renewals.push(key); return { token, expiresAt: 100_000 } } })
  const first = await coordinator.get(createArgs('company-a:user-a:connection-a:refresh-a', 'token-a'))
  const second = await coordinator.get(createArgs('company-b:user-a:connection-a:refresh-a', 'token-b'))
  assert.equal(first.token, 'token-a')
  assert.equal(second.token, 'token-b')
  assert.deepEqual(renewals, ['company-a:user-a:connection-a:refresh-a', 'company-b:user-a:connection-a:refresh-a'])
})

test('Gmail token renewal failures are not cached', async () => {
  const coordinator = createGmailTokenCoordinator({ now: () => 1_000, skewMs: 10 })
  let attempts = 0
  const args = { key: 'account', expiresAt: 0, readCurrentToken: async () => 'old', renew: async () => { attempts += 1; throw new Error('renewal failed') } }
  await assert.rejects(coordinator.get(args), /renewal failed/)
  await assert.rejects(coordinator.get(args), /renewal failed/)
  assert.equal(attempts, 2)
})

test('Gmail token invalidation prevents an older in-flight renewal from repopulating the cache', async () => {
  const coordinator = createGmailTokenCoordinator({ now: () => 1_000, skewMs: 10 })
  const pending = []
  let renewals = 0
  const args = {
    key: 'company-user-connection', expiresAt: 0,
    readCurrentToken: async () => 'old',
    renew: () => new Promise(resolve => { renewals += 1; pending.push(resolve) }),
  }
  const staleRenewal = coordinator.get(args)
  await Promise.resolve()
  coordinator.invalidate(args.key)
  const currentRenewal = coordinator.get(args)
  await Promise.resolve()
  assert.equal(renewals, 2)
  pending[0]({ token: 'stale-renewed-token', expiresAt: 100_000 })
  pending[1]({ token: 'current-renewed-token', expiresAt: 100_000 })
  assert.equal((await staleRenewal).token, 'stale-renewed-token')
  assert.equal((await currentRenewal).token, 'current-renewed-token')
  assert.equal((await coordinator.get(args)).token, 'current-renewed-token')
})
