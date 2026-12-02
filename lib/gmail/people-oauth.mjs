import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

function signature(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function createPeopleOAuthState({ userId, companyId, connectionId, secret, nonce = randomBytes(32).toString('base64url'), now = Date.now() }) {
  const payload = Buffer.from(JSON.stringify({ nonce, userId, companyId, connectionId, issuedAt: now })).toString('base64url')
  return { state: nonce, cookie: `${payload}.${signature(payload, secret)}` }
}

export function verifyPeopleOAuthState({ cookie, state, secret, userId, companyId, connectionId, now = Date.now(), maxAgeMs = 10 * 60_000 }) {
  if (!cookie || !state || typeof secret !== 'string' || secret.length < 16) return false
  const [payload, suppliedSignature, extra] = cookie.split('.')
  if (!payload || !suppliedSignature || extra) return false
  const expected = signature(payload, secret)
  const supplied = Buffer.from(suppliedSignature)
  const expectedBytes = Buffer.from(expected)
  if (supplied.length !== expectedBytes.length || !timingSafeEqual(supplied, expectedBytes)) return false
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return data.nonce === state && data.userId === userId && data.companyId === companyId && data.connectionId === connectionId && Number.isFinite(data.issuedAt) && data.issuedAt <= now && now - data.issuedAt <= maxAgeMs
  } catch { return false }
}
