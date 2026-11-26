import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertAdministrativeOperation,
  assertCanAssignResponsible,
  assertCommercialGate,
  assertCanChangeResponsible,
  assertCommercialOwnership,
  assertCompanyScope,
  CommercialAuthorizationError,
  isCommercialAdministrator,
  resolveCommercialActor,
} from '../lib/tenant/commercial-authorization.ts'

const companyId = 'company-a'
const sellerId = 'seller-record-1'
const base = {
  userId: 'user-1', crmAdminClaim: false, companyId, companyActive: true,
  memberships: [{ userId: 'user-1', companyId, role: 'seller', active: true }],
  sellerLinks: [{ id: sellerId, userId: 'user-1', companyId, active: true }],
}
const actor = overrides => resolveCommercialActor({ ...base, ...overrides })
const errorCode = code => error => error instanceof CommercialAuthorizationError && error.code === code

test('owner and admin receive company scope; admin precedence survives seller linkage', () => {
  for (const role of ['owner', 'admin']) {
    const resolved = actor({ crmAdminClaim: true, memberships: [{ ...base.memberships[0], role }] })
    assert.equal(resolved.role, role)
    assert.equal(resolved.isAdministrator, true)
    assert.deepEqual(resolved.scope, { kind: 'company' })
    assert.equal(isCommercialAdministrator(resolved), true)
  }
  const adminWithSeller = actor({
    crmAdminClaim: true,
    memberships: [{ ...base.memberships[0], role: 'admin' }],
    sellerLinks: [{ ...base.sellerLinks[0], active: false }],
  })
  assert.equal(adminWithSeller.sellerId, null)
})

test('seller resolves only through one active seller link in the same company', () => {
  const resolved = actor()
  assert.equal(resolved.sellerId, sellerId)
  assert.equal(resolved.isAdministrator, false)
  assert.deepEqual(resolved.scope, { kind: 'seller', sellerId })
})

test('rejects missing, inactive, foreign, ambiguous, or unknown membership identities', () => {
  assert.throws(() => actor({ sellerLinks: [] }), errorCode('seller_link_missing'))
  assert.throws(() => actor({ sellerLinks: [{ ...base.sellerLinks[0], active: false }] }), errorCode('seller_link_inactive'))
  assert.throws(() => actor({ sellerLinks: [{ ...base.sellerLinks[0], companyId: 'company-b' }] }), errorCode('seller_link_company_mismatch'))
  assert.throws(() => actor({ sellerLinks: [...base.sellerLinks, { ...base.sellerLinks[0], id: 'seller-record-2' }] }), errorCode('seller_link_ambiguous'))
  assert.throws(() => actor({ memberships: [] }), errorCode('membership_missing'))
  assert.throws(() => actor({ memberships: [{ ...base.memberships[0], role: 'unknown' }] }), errorCode('unknown_role'))
  assert.throws(() => actor({ memberships: [...base.memberships, { ...base.memberships[0], companyId: 'company-b' }] }), errorCode('membership_ambiguous'))
  assert.throws(() => actor({ memberships: [{ ...base.memberships[0], role: 'admin' }] }), errorCode('unauthorized'))
  assert.throws(() => actor({ userId: null }), errorCode('unauthenticated'))
  assert.throws(() => actor({ companyActive: false }), errorCode('company_inactive'))
  assert.throws(() => actor({ memberships: [{ ...base.memberships[0], companyId: 'company-b' }] }), errorCode('company_mismatch'))
})

test('rejects cross-company and other-seller records', () => {
  const seller = actor()
  assert.throws(() => assertCompanyScope(seller, 'company-b'), errorCode('company_mismatch'))
  assert.throws(() => assertCommercialOwnership(seller, { companyId, sellerId: 'seller-record-2' }), errorCode('seller_scope_denied'))
  assert.doesNotThrow(() => assertCommercialOwnership(seller, { companyId, sellerId }))
})

test('seller cannot reassign records or assign another responsible seller', () => {
  const seller = actor()
  assert.throws(() => assertCanChangeResponsible(seller, sellerId, 'seller-record-2'), errorCode('seller_scope_denied'))
  assert.throws(() => assertCanChangeResponsible(seller, 'seller-record-2', sellerId), errorCode('seller_scope_denied'))
  assert.throws(() => assertCanAssignResponsible(seller, 'seller-record-2'), errorCode('seller_scope_denied'))
  assert.doesNotThrow(() => assertCanChangeResponsible(seller, sellerId, sellerId))
})

test('seller cannot run administrative operations; admin can manage assignments', () => {
  assert.throws(() => assertAdministrativeOperation(actor()), errorCode('administrative_required'))
  const admin = actor({ crmAdminClaim: true, memberships: [{ ...base.memberships[0], role: 'owner' }] })
  assert.doesNotThrow(() => assertAdministrativeOperation(admin))
  assert.doesNotThrow(() => assertCanAssignResponsible(admin, 'seller-record-2'))
  assert.doesNotThrow(() => assertCanChangeResponsible(admin, 'seller-record-1', 'seller-record-2'))
})

test('seller module gate denies seller while preserving owner and admin access', () => {
  assert.throws(() => assertCommercialGate(actor(), false), errorCode('seller_gate_disabled'))
  assert.doesNotThrow(() => assertCommercialGate(actor(), true))
  for (const role of ['owner', 'admin']) {
    const administrator = actor({ crmAdminClaim: true, memberships: [{ ...base.memberships[0], role }] })
    assert.doesNotThrow(() => assertCommercialGate(administrator, false))
  }
})
