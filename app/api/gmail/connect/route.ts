import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getGmailContext, getGmailOAuthConfig, GMAIL_SCOPES } from '@/lib/gmail/server'
import { TenantContextError } from '@/lib/tenant/context'

export async function GET(request: Request) {
  const config = getGmailOAuthConfig()
  if (!config.configured) return NextResponse.redirect(new URL('/email?gmail=missing-config', request.url))
  try {
    await getGmailContext()
  } catch (error) {
    if (error instanceof TenantContextError && error.code === 'unauthenticated') {
      return NextResponse.redirect(new URL('/login?reason=session', request.url))
    }
    if (error instanceof TenantContextError && error.code === 'unauthorized') {
      return NextResponse.redirect(new URL('/login?reason=denied', request.url))
    }
    return NextResponse.redirect(new URL('/email?gmail=connection-error', request.url))
  }

  const state = randomBytes(32).toString('base64url')
  const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authorization.search = new URLSearchParams({
    client_id: config.clientId!, redirect_uri: config.redirectUri!, response_type: 'code',
    scope: GMAIL_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  }).toString()
  const response = NextResponse.redirect(authorization)
  response.cookies.set('nexo_gmail_oauth_state', state, {
    httpOnly: true, secure: new URL(request.url).protocol === 'https:', sameSite: 'lax', path: '/api/gmail/callback', maxAge: 600,
  })
  return response
}
