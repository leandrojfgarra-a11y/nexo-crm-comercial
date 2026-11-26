import 'server-only'

const PRODUCTION_ORIGIN = 'https://nexo-crm-comercial.vercel.app'

/** Returns one fixed callback path on a trusted, server-configured origin. */
export function getAuthCallbackUrl() {
  const defaultOrigin = process.env.NODE_ENV === 'production' ? PRODUCTION_ORIGIN : 'http://localhost:3000'
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim() || defaultOrigin
  let origin: URL
  try {
    origin = new URL(configured)
  } catch {
    throw new Error('NEXT_PUBLIC_SITE_URL precisa ser uma URL válida.')
  }

  const localHttp = process.env.NODE_ENV !== 'production' &&
    (origin.hostname === 'localhost' || origin.hostname === '127.0.0.1') && origin.protocol === 'http:'
  if (origin.protocol !== 'https:' && !localHttp) {
    throw new Error('A URL de callback precisa utilizar HTTPS, exceto em localhost durante desenvolvimento.')
  }
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('NEXT_PUBLIC_SITE_URL deve conter somente a origem do site.')
  }

  return new URL('/auth/callback', origin.origin).toString()
}
