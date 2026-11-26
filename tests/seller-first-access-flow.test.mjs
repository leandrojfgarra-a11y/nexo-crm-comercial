import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { validateInitialPassword } from '../lib/auth/initial-password.ts'

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8')

test('commercial resolver validates membership, active company, seller identity and gate for the authenticated user', async () => {
  const [resolver, proxy] = await Promise.all([
    read('lib/tenant/commercial-authorization.resolve.ts'), read('lib/supabase/proxy.ts'),
  ])
  assert.match(resolver, /\.eq\('user_id', user\.id\)/)
  assert.match(resolver, /\.eq\('active', true\)/)
  assert.match(resolver, /commercial_current_company_id/)
  assert.match(resolver, /commercial_current_role/)
  assert.match(resolver, /commercial_current_seller_id/)
  assert.match(resolver, /commercial_seller_access_enabled/)
  assert.match(resolver, /companyActive: company\.active === true/)
  assert.match(proxy, /resolveCommercialAuthorizationForVerifiedUser\(supabase, user\)/)
  assert.match(proxy, /isFirstAccess[\s\S]*sellerGateEnabled/)
})

test('owner and admin retain claim precedence; seller admission is gated and never receives admin claim', async () => {
  const [core, login, page] = await Promise.all([
    read('lib/tenant/commercial-authorization.ts'), read('app/login/actions.ts'), read('app/login/page.tsx'),
  ])
  assert.match(core, /membership\.role === 'owner' \|\| membership\.role === 'admin'/)
  assert.match(core, /if \(!input\.crmAdminClaim\) throw/)
  assert.match(login, /resolveCommercialAuthorizationForVerifiedUser\(supabase, user\)/)
  assert.match(login, /role === 'seller' && !authorization\.sellerGateEnabled/)
  assert.match(login, /signOut\(\{ scope: 'local' \}\)/)
  assert.match(page, /access_pending/)
})

test('callback validates the invite token fragment without sending credentials in query parameters or accepting redirects', async () => {
  const [callback, verifyRoute, proxy, rootProxy] = await Promise.all([
    read('app/auth/callback/page.tsx'), read('app/auth/callback/verify/route.ts'), read('lib/supabase/proxy.ts'), read('proxy.ts'),
  ])
  assert.match(callback, /fragmentType !== 'invite'/)
  assert.match(callback, /fetch\('\/auth\/callback\/verify'/)
  assert.match(callback, /token_hash: tokenHash/)
  assert.match(callback, /replaceState\(\{\}, document\.title, '\/auth\/callback'\)/)
  assert.match(callback, /router\.replace\('\/primeiro-acesso'\)/)
  assert.match(callback, /searchParams\.has\('token_hash'\)[\s\S]*searchParams\.has\('code'\)/)
  assert.match(verifyRoute, /auth\.verifyOtp\(\{ token_hash: tokenHash, type: 'invite' \}\)/)
  assert.match(verifyRoute, /issueInviteProof\(data\.user\.id\)/)
  assert.match(verifyRoute, /headers\.get\('origin'\)/)
  assert.doesNotMatch(callback, /searchParams\.get\(['"]next['"]\)|window\.location\s*=/)
  assert.match(rootProxy, /pathname === '\/auth\/callback'/)
  assert.match(proxy, /pathname === '\/auth\/callback'/)
  assert.match(proxy, /same-origin Route Handler/)
})

test('first access page and action validate the signed-in business identity before setting a password', async () => {
  const [page, form, action, callbackUrl, proof] = await Promise.all([
    read('app/primeiro-acesso/page.tsx'), read('app/primeiro-acesso/first-access-form.tsx'),
    read('app/primeiro-acesso/actions.ts'), read('lib/auth/callback-url.ts'), read('lib/auth/invite-proof.server.ts'),
  ])
  assert.match(page, /hasValidInviteProof\(user\.id\)/)
  assert.match(page, /resolveCommercialAuthorizationForVerifiedUser\(supabase, user\)/)
  assert.match(page, /Bem-vindo ao Nexo CRM/)
  assert.match(page, /sellerPending/)
  assert.match(form, /Nova senha/)
  assert.match(form, /Confirmar senha/)
  assert.match(form, /Definir senha/)
  assert.match(action, /hasValidInviteProof\(user\.id\)/)
  assert.match(action, /resolveCommercialAuthorizationForVerifiedUser\(supabase, user\)/)
  assert.match(action, /hasValidInviteProof[\s\S]*updateUser/)
  assert.match(proof, /createHmac\('sha256'/)
  assert.match(proof, /process\.env\.INVITE_PROOF_SECRET \|\| null/)
  assert.doesNotMatch(proof, /SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY/)
  assert.match(proof, /timingSafeEqual/)
  assert.match(proof, /httpOnly: true/)
  assert.match(proof, /maxAge: PROOF_TTL_SECONDS/)
  assert.match(proof, /parts\[0\] !== userId/)
  assert.match(action, /auth\.updateUser\(\{ password: password as string \}\)/)
  assert.match(action, /validateInitialPassword\(password, formData\.get\('password_confirmation'\)\)/)
  assert.match(action, /sellerGateEnabled/)
  assert.match(action, /signOut\(\{ scope: 'local' \}\)/)
  assert.match(callbackUrl, /https:\/\/nexo-crm-comercial\.vercel\.app/)
  assert.match(callbackUrl, /new URL\('\/auth\/callback'/)
  assert.match(callbackUrl, /NEXT_PUBLIC_SITE_URL/)
})

test('seller and administrative invitations use the fixed internal callback while preserving admin claim logic', async () => {
  const [seller, admin, helper] = await Promise.all([
    read('app/vendedores/actions.ts'), read('app/usuarios/actions.ts'), read('lib/auth/callback-url.ts'),
  ])
  assert.match(seller, /inviteUserByEmail\(email,[\s\S]*redirectTo/)
  assert.match(admin, /inviteUserByEmail\(email,[\s\S]*redirectTo/)
  assert.match(admin, /crm_admin: true/)
  assert.match(seller, /commercial_admin_provision_seller_access/)
  assert.match(helper, /origin\.username \|\| origin\.password \|\| origin\.pathname !== '\/' \|\| origin\.search \|\| origin\.hash/)
})

test('initial password validation rejects missing, weak, mismatched and oversized values', () => {
  assert.deepEqual(validateInitialPassword(null, ''), { ok: false, reason: 'missing' })
  assert.deepEqual(validateInitialPassword('short', 'short'), { ok: false, reason: 'weak' })
  assert.deepEqual(validateInitialPassword('ValidPassword123', 'OtherPassword123'), { ok: false, reason: 'mismatch' })
  assert.deepEqual(validateInitialPassword(`A1${'b'.repeat(127)}`, `A1${'b'.repeat(127)}`), { ok: false, reason: 'weak' })
  assert.deepEqual(validateInitialPassword('NexoSecurePass123', 'NexoSecurePass123'), { ok: true })
})

test('public proposal links remain public and private paths reject invalid or disabled seller contexts without redirect loops', async () => {
  const [rootProxy, proxy, moduleResolver] = await Promise.all([
    read('proxy.ts'), read('lib/supabase/proxy.ts'), read('lib/tenant/commercial-authorization.server.ts'),
  ])
  assert.ok(rootProxy.includes('A-Za-z0-9_-]{43}'))
  assert.match(proxy, /!user \|\| error[\s\S]*reason=session/)
  assert.match(proxy, /if \(!actor\) return redirectWithCookies\('\/login\?reason=denied'\)/)
  assert.match(proxy, /!isAdmin && !isSellerEnabled[\s\S]*access_pending/)
  assert.match(moduleResolver, /redirect\('\/login\?reason=access_pending'\)/)
  assert.doesNotMatch(proxy, /redirectWithCookies\('\/primeiro-acesso/)
})

test('login and invite completion screens render without the authenticated CRM shell', async () => {
  const shell = await read('components/app-shell.tsx')
  assert.match(shell, /pathname === '\/auth\/callback'[\s\S]*pathname === '\/primeiro-acesso'\) return children/)
  assert.match(shell, /\['\/login', '\/cadastro-empresa', '\/auth\/callback', '\/primeiro-acesso'\]\.includes\(pathname\)/)
})
