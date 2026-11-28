import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { isCommercialAdministrator } from '@/lib/tenant/commercial-authorization'
import { resolveCommercialAuthorizationForVerifiedUser } from '@/lib/tenant/commercial-authorization.resolve'

export async function updateSession(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('Configure as variáveis do Supabase antes de iniciar o CRM.')

  let response = NextResponse.next({ request })
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  // Valida a sessão no Auth; não confia em dados de cookie sem verificação.
  const { data: { user }, error } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname
  const isCustomerPage = pathname === '/clientes' || /^\/clientes\/[0-9a-f-]{36}\/?$/i.test(pathname)
  const isLogin = pathname === '/login'
  const isCompanySignup = pathname === '/cadastro-empresa'
  const isFirstAccess = pathname === '/primeiro-acesso'
  const isAuthEntry = isLogin || isCompanySignup

  // Invite verification runs in the same-origin Route Handler; the callback
  // path must remain public until the one-time Auth token has been validated.
  if (pathname === '/auth/callback' || pathname === '/auth/callback/verify') return response

  let authorization: Awaited<ReturnType<typeof resolveCommercialAuthorizationForVerifiedUser>> | null = null
  if (user && !error && !isCustomerPage) {
    try {
      authorization = await resolveCommercialAuthorizationForVerifiedUser(supabase, user)
    } catch {
      authorization = null
    }
  }
  const actor = authorization?.actor
  const isAdmin = actor ? isCommercialAdministrator(actor) : false
  const isSellerEnabled = actor?.role === 'seller' && authorization?.sellerGateEnabled === true
  const canUseCrm = isAdmin || isSellerEnabled

  const redirectWithCookies = (path: string) => {
    const redirect = NextResponse.redirect(new URL(path, request.url))
    response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie))
    return redirect
  }

  if (isAuthEntry) {
    if (!user || error) return response
    if (canUseCrm) return redirectWithCookies('/')
    if (isLogin && actor?.role === 'seller' && authorization?.sellerGateEnabled === false) return response
    if (isCompanySignup) return redirectWithCookies('/login?reason=denied')
    return response
  }

  if (!user || error) return redirectWithCookies('/login?reason=session')

  // These pages authenticate and resolve the active commercial actor before
  // querying data. Avoid repeating membership/company lookups in Proxy.
  if (isCustomerPage) return response

  if (isFirstAccess) {
    // The server page/action require the signed, short-lived invite proof;
    // the route may be reached before admin provisioning finishes.
    return response
  }

  if (!actor) return redirectWithCookies('/login?reason=denied')
  if (!isAdmin && !isSellerEnabled) return redirectWithCookies('/login?reason=access_pending')
  return response
}
