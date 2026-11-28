import 'server-only'

import type { SupabaseClient, User } from '@supabase/supabase-js'

export type CommercialAuthorizationTiming = (name: string, durationMs: number) => void
import {
  CommercialAuthorizationError,
  resolveCommercialActor,
  type CommercialMembership,
  type CommercialSellerLink,
} from '@/lib/tenant/commercial-authorization'

/** Resolve a verified Auth user against their active company and seller identity. */
export async function resolveCommercialAuthorizationForVerifiedUser(sessionClient: SupabaseClient, user: User, timing?: CommercialAuthorizationTiming) {
  const membershipStarted = performance.now()
  const { data: membership, error: membershipError } = await sessionClient
    .from('crm_company_members')
    .select('user_id,company_id,role,active')
    .eq('user_id', user.id)
    .eq('active', true)
    .maybeSingle()
  timing?.('authorization.membership', performance.now() - membershipStarted)
  if (membershipError) throw new CommercialAuthorizationError('membership_ambiguous')
  if (!membership) throw new CommercialAuthorizationError('membership_missing')

  const companyStarted = performance.now()
  const { data: company, error: companyError } = await sessionClient
    .from('crm_companies').select('id,name,active').eq('id', membership.company_id).maybeSingle()
  timing?.('authorization.company', performance.now() - companyStarted)
  if (companyError || !company) throw new CommercialAuthorizationError('company_lookup_failed')

  const memberships: CommercialMembership[] = [{
    userId: membership.user_id,
    companyId: membership.company_id,
    role: membership.role,
    active: membership.active,
  }]
  let sellerLinks: CommercialSellerLink[] = []
  let sellerGateEnabled = true
  if (membership.role === 'seller') {
    if (user.app_metadata?.crm_admin === true) throw new CommercialAuthorizationError('unauthorized')
    const sellerContextStarted = performance.now()
    const [companyIdResult, roleResult, sellerIdResult, gateResult] = await Promise.all([
      sessionClient.rpc('commercial_current_company_id'),
      sessionClient.rpc('commercial_current_role'),
      sessionClient.rpc('commercial_current_seller_id'),
      sessionClient.rpc('commercial_seller_access_enabled'),
    ])
    timing?.('authorization.seller_context_parallel_rpcs', performance.now() - sellerContextStarted)
    if (companyIdResult.error || roleResult.error || sellerIdResult.error || gateResult.error) {
      throw new CommercialAuthorizationError('seller_context_mismatch')
    }
    if (companyIdResult.data !== membership.company_id || roleResult.data !== 'seller' || !sellerIdResult.data) {
      throw new CommercialAuthorizationError('seller_context_mismatch')
    }
    sellerLinks = [{ id: sellerIdResult.data, userId: user.id, companyId: membership.company_id, active: true }]
    sellerGateEnabled = gateResult.data === true
  }

  const actor = resolveCommercialActor({
    userId: user.id,
    crmAdminClaim: user.app_metadata?.crm_admin === true,
    companyId: membership.company_id,
    companyActive: company.active === true,
    memberships,
    sellerLinks,
  })
  return {
    actor,
    sellerGateEnabled,
    tenant: {
      userId: user.id,
      companyId: company.id,
      companyName: company.name,
      role: actor.role,
    },
  }
}
