import 'server-only'

import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { resolveTenantContext, type TenantContext } from '@/lib/tenant/context'
import { resolveCommercialAuthorizationForVerifiedUser, type CommercialAuthorizationTiming } from '@/lib/tenant/commercial-authorization.resolve'
import { CommercialAuthorizationError, assertCommercialGate, isCommercialAdministrator, resolveCommercialActor } from '@/lib/tenant/commercial-authorization'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Keeps existing commercial entry points behind the current crm_admin gate. */
export async function resolveAdministrativeCommercialActor(supabase: SupabaseClient) {
  const tenant = await resolveTenantContext(supabase)
  const actor = resolveCommercialActor({
    userId: tenant.userId,
    crmAdminClaim: true, // resolveTenantContext has already verified this trusted claim.
    companyId: tenant.companyId,
    companyActive: true, // resolveTenantContext already verified the active company.
    memberships: [{ userId: tenant.userId, companyId: tenant.companyId, role: tenant.role, active: true }],
    sellerLinks: [],
  })
  if (!isCommercialAdministrator(actor)) throw new CommercialAuthorizationError('administrative_required')
  return { tenant: tenant as TenantContext, actor }
}

/**
 * Resolves the authenticated company membership and, for sellers, the
 * database-derived seller identity and persistent feature gate. This does not
 * replace the existing administrative tenant resolver.
 */
const resolveCommercialAuthorizationForClient = cache(async (sessionClient: SupabaseClient, timing?: CommercialAuthorizationTiming) => {
  const authStarted = performance.now()
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  timing?.('auth.user', performance.now() - authStarted)
  if (authError || !user) throw new CommercialAuthorizationError('unauthenticated')

  return resolveCommercialAuthorizationForVerifiedUser(sessionClient, user, timing)
})

export async function resolveCommercialAuthorization(supabase?: SupabaseClient, timing?: CommercialAuthorizationTiming) {
  const sessionClient = supabase ?? await createClient()
  return resolveCommercialAuthorizationForClient(sessionClient, timing)
}

export { resolveCommercialAuthorizationForVerifiedUser } from '@/lib/tenant/commercial-authorization.resolve'

/** Commercial routes admit seller only after a valid DB identity and open DB gate. */
export async function resolveCommercialModuleActor(supabase?: SupabaseClient, timing?: CommercialAuthorizationTiming) {
  const context = await resolveCommercialAuthorization(supabase, timing)
  try {
    assertCommercialGate(context.actor, context.sellerGateEnabled)
  } catch (error) {
    if (error instanceof CommercialAuthorizationError && error.code === 'seller_gate_disabled') {
      redirect('/login?reason=access_pending')
    }
    throw error
  }
  return context
}
