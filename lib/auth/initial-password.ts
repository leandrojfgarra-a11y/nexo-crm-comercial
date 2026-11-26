export type InitialPasswordValidation =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'weak' | 'mismatch' }

export function validateInitialPassword(password: unknown, confirmation: unknown): InitialPasswordValidation {
  if (typeof password !== 'string' || typeof confirmation !== 'string') return { ok: false, reason: 'missing' }
  if (password.length < 12 || password.length > 128 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, reason: 'weak' }
  }
  if (password !== confirmation) return { ok: false, reason: 'mismatch' }
  return { ok: true }
}
