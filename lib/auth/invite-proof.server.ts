import 'server-only'

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'

export const INVITE_PROOF_COOKIE = 'nexo_invite_verified'
const PROOF_TTL_SECONDS = 10 * 60

function signingKey() {
  return process.env.INVITE_PROOF_SECRET || null
}

function signature(payload: string, key: string) {
  return createHmac('sha256', key).update(payload).digest('base64url')
}

export async function issueInviteProof(userId: string) {
  const key = signingKey()
  if (!key) throw new Error('Invite proof signing key is not configured.')
  const expiresAt = Math.floor(Date.now() / 1000) + PROOF_TTL_SECONDS
  const payload = `${userId}.${expiresAt}.${randomBytes(16).toString('base64url')}`
  const value = `${payload}.${signature(payload, key)}`
  const cookieStore = await cookies()
  cookieStore.set(INVITE_PROOF_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: PROOF_TTL_SECONDS,
  })
}

export async function hasValidInviteProof(userId: string) {
  const key = signingKey()
  if (!key || !userId) return false
  const cookieStore = await cookies()
  const value = cookieStore.get(INVITE_PROOF_COOKIE)?.value
  if (!value) return false
  const parts = value.split('.')
  if (parts.length !== 4 || parts[0] !== userId || !/^\d+$/.test(parts[1])) return false
  const expiresAt = Number(parts[1])
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false
  const payload = parts.slice(0, 3).join('.')
  const expected = Buffer.from(signature(payload, key))
  const actual = Buffer.from(parts[3])
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export async function clearInviteProof() {
  const cookieStore = await cookies()
  cookieStore.delete(INVITE_PROOF_COOKIE)
}
