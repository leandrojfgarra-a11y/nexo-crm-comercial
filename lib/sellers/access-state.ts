export type SellerAccessState = 'unlinked' | 'active' | 'revoked' | 'incomplete' | 'conflict' | 'blocked_inactive_seller' | 'unknown'

export type SellerAccessMembership = { companyId: string; role: string; active: boolean } | null

export function resolveSellerAccessState(input: {
  sellerCompanyId: string
  sellerActive: boolean
  userId: string | null
  membership: SellerAccessMembership
  lookupAvailable?: boolean
}): SellerAccessState {
  if (!input.lookupAvailable) return 'unknown'
  if (!input.userId) return 'unlinked'
  if (!input.sellerActive) return 'blocked_inactive_seller'
  if (!input.membership) return 'incomplete'
  if (input.membership.companyId !== input.sellerCompanyId || input.membership.role !== 'seller') return 'conflict'
  return input.membership.active ? 'active' : 'revoked'
}
