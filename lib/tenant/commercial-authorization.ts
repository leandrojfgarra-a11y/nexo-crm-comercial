export type CommercialRole = 'owner' | 'admin' | 'seller'

export type CommercialMembership = {
  userId: string
  companyId: string
  role: string
  active: boolean
}

export type CommercialSellerLink = {
  id: string
  userId: string
  companyId: string
  active: boolean
}

export type CommercialActor = {
  userId: string
  companyId: string
  role: CommercialRole
  sellerId: string | null
  isAdministrator: boolean
  scope: { kind: 'company' } | { kind: 'seller'; sellerId: string }
}

export type CommercialActorErrorCode =
  | 'unauthenticated'
  | 'unauthorized'
  | 'membership_missing'
  | 'membership_ambiguous'
  | 'membership_inactive'
  | 'membership_identity_mismatch'
  | 'company_mismatch'
  | 'unknown_role'
  | 'seller_link_missing'
  | 'seller_link_inactive'
  | 'seller_link_ambiguous'
  | 'seller_link_company_mismatch'
  | 'company_inactive'
  | 'company_lookup_failed'
  | 'seller_scope_denied'
  | 'seller_gate_disabled'
  | 'seller_context_mismatch'
  | 'administrative_required'

export class CommercialAuthorizationError extends Error {
  readonly code: CommercialActorErrorCode

  constructor(code: CommercialActorErrorCode) {
    super(code)
    this.name = 'CommercialAuthorizationError'
    this.code = code
  }
}

/** Resolve the authenticated member into a company-wide admin or seller actor. */
export function resolveCommercialActor(input: {
  userId: string | null
  crmAdminClaim: boolean
  companyId: string
  companyActive: boolean
  memberships: CommercialMembership[]
  sellerLinks: CommercialSellerLink[]
}): CommercialActor {
  if (!input.userId) throw new CommercialAuthorizationError('unauthenticated')
  if (!input.companyActive) throw new CommercialAuthorizationError('company_inactive')

  const memberships = input.memberships.filter(row => row.userId === input.userId)
  if (memberships.length === 0) throw new CommercialAuthorizationError('membership_missing')
  if (memberships.length !== 1) throw new CommercialAuthorizationError('membership_ambiguous')

  const membership = memberships[0]
  if (!membership.active) throw new CommercialAuthorizationError('membership_inactive')
  if (membership.companyId !== input.companyId) throw new CommercialAuthorizationError('company_mismatch')
  if (membership.role !== 'owner' && membership.role !== 'admin' && membership.role !== 'seller') {
    throw new CommercialAuthorizationError('unknown_role')
  }

  // Company administrators retain precedence even if they also have a seller record.
  if (membership.role === 'owner' || membership.role === 'admin') {
    if (!input.crmAdminClaim) throw new CommercialAuthorizationError('unauthorized')
    return {
      userId: input.userId,
      companyId: input.companyId,
      role: membership.role,
      sellerId: null,
      isAdministrator: true,
      scope: { kind: 'company' },
    }
  }

  const links = input.sellerLinks.filter(row => row.userId === input.userId)
  if (links.length === 0) throw new CommercialAuthorizationError('seller_link_missing')
  if (links.length !== 1) throw new CommercialAuthorizationError('seller_link_ambiguous')
  const link = links[0]
  if (link.companyId !== input.companyId) throw new CommercialAuthorizationError('seller_link_company_mismatch')
  if (!link.active) throw new CommercialAuthorizationError('seller_link_inactive')

  return {
    userId: input.userId,
    companyId: input.companyId,
    role: 'seller',
    sellerId: link.id,
    isAdministrator: false,
    scope: { kind: 'seller', sellerId: link.id },
  }
}

export function isCommercialAdministrator(actor: CommercialActor) {
  return actor.isAdministrator && (actor.role === 'owner' || actor.role === 'admin')
}

/** Seller-facing routes and actions require the DB feature gate to be enabled. */
export function assertCommercialGate(actor: CommercialActor, sellerAccessEnabled: boolean) {
  if (!isCommercialAdministrator(actor) && !sellerAccessEnabled) {
    throw new CommercialAuthorizationError('seller_gate_disabled')
  }
}

export function assertCompanyScope(actor: CommercialActor, recordCompanyId: string) {
  if (recordCompanyId !== actor.companyId) throw new CommercialAuthorizationError('company_mismatch')
}

export function assertCommercialOwnership(actor: CommercialActor, record: { companyId: string; sellerId: string | null }) {
  assertCompanyScope(actor, record.companyId)
  if (!isCommercialAdministrator(actor) && record.sellerId !== actor.sellerId) {
    throw new CommercialAuthorizationError('seller_scope_denied')
  }
}

/** Future catalog reads may expose active company products to sellers, never inactive entries. */
export function assertCanReadCommercialProduct(actor: CommercialActor, product: { companyId: string; active: boolean }) {
  assertCompanyScope(actor, product.companyId)
  if (!isCommercialAdministrator(actor) && !product.active) {
    throw new CommercialAuthorizationError('seller_scope_denied')
  }
}

/** A customer is seller-visible only through a current direct assignment or an open owned opportunity. */
export function assertCustomerCommercialAccess(
  actor: CommercialActor,
  customer: { companyId: string; sellerId: string | null; status: string },
  openOpportunitySellerIds: string[] = [],
) {
  assertCompanyScope(actor, customer.companyId)
  if (isCommercialAdministrator(actor)) return
  if (customer.status !== 'active') throw new CommercialAuthorizationError('seller_scope_denied')
  const directlyAssigned = customer.sellerId === actor.sellerId
  const hasOwnedOpenOpportunity = openOpportunitySellerIds.includes(actor.sellerId!)
  if (!directlyAssigned && !hasOwnedOpenOpportunity) throw new CommercialAuthorizationError('seller_scope_denied')
}

/** Proposal seller access comes only from an owned opportunity and an authorized customer relationship. */
export function assertProposalCommercialAccess(
  actor: CommercialActor,
  proposal: { companyId: string; opportunityId: string | null },
  opportunitySellerId: string | null,
  customer: { companyId: string; sellerId: string | null; status: string },
  openOpportunitySellerIds: string[] = [],
) {
  assertCompanyScope(actor, proposal.companyId)
  if (isCommercialAdministrator(actor)) return
  if (!proposal.opportunityId || opportunitySellerId !== actor.sellerId) {
    throw new CommercialAuthorizationError('seller_scope_denied')
  }
  assertCustomerCommercialAccess(actor, customer, openOpportunitySellerIds)
}

export function assertCanChangeResponsible(actor: CommercialActor, currentSellerId: string | null, nextSellerId: string | null) {
  if (isCommercialAdministrator(actor)) return
  if (currentSellerId !== actor.sellerId || nextSellerId !== actor.sellerId) {
    throw new CommercialAuthorizationError('seller_scope_denied')
  }
}

export function assertCanAssignResponsible(actor: CommercialActor, nextSellerId: string | null) {
  if (isCommercialAdministrator(actor)) return
  if (nextSellerId !== actor.sellerId) throw new CommercialAuthorizationError('seller_scope_denied')
}

/** Ignores browser-assigned IDs for sellers and always binds their own records to themselves. */
export function resolveAssignedSellerId(actor: CommercialActor, requestedSellerId: string | null) {
  if (isCommercialAdministrator(actor)) return requestedSellerId
  if (requestedSellerId && requestedSellerId !== actor.sellerId) {
    throw new CommercialAuthorizationError('seller_scope_denied')
  }
  return actor.sellerId
}

type CommercialQuery = { eq(column: string, value: string): CommercialQuery }

/** Applies company scope to every read and seller scope to seller actors. */
export function applyCommercialReadScope<Query>(query: Query, actor: CommercialActor, sellerColumn = 'seller_id', sellerValue = actor.sellerId): Query {
  const scoped = query as unknown as CommercialQuery
  let result = scoped.eq('company_id', actor.companyId)
  if (!isCommercialAdministrator(actor)) result = result.eq(sellerColumn, sellerValue!)
  return result as unknown as Query
}

/** Applies a seller predicate to a tenant-scoped view that has no company_id column. */
export function applyCommercialSellerScope<Query>(query: Query, actor: CommercialActor, sellerColumn = 'seller_id'): Query {
  if (isCommercialAdministrator(actor)) return query
  const scoped = query as unknown as CommercialQuery
  return scoped.eq(sellerColumn, actor.sellerId!) as unknown as Query
}

/** Admin filters may narrow results; seller filters are always replaced by the resolved identity. */
export function resolveCommercialSellerFilter(actor: CommercialActor, requestedSellerId: string | null | undefined) {
  return isCommercialAdministrator(actor) ? requestedSellerId || null : actor.sellerId
}

export function assertAdministrativeOperation(actor: CommercialActor) {
  if (!isCommercialAdministrator(actor)) throw new CommercialAuthorizationError('administrative_required')
}
