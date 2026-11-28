import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  assertAdministrativeOperation,
  assertCompanyScope,
  assertCustomerCommercialAccess,
  assertProposalCommercialAccess,
  CommercialAuthorizationError,
  resolveCommercialActor,
} from '../lib/tenant/commercial-authorization.ts'

const companyId = 'company-a'
const sellerId = 'seller-row-a'
const customer = { companyId, sellerId, status: 'active' }
const makeActor = (role = 'seller', id = sellerId) => resolveCommercialActor({
  userId: 'user-a', crmAdminClaim: role !== 'seller', companyId, companyActive: true,
  memberships: [{ userId: 'user-a', companyId, role, active: true }],
  sellerLinks: [{ id, userId: 'user-a', companyId, active: true }],
})
const seller = makeActor()
const admin = makeActor('admin')
const denied = code => error => error instanceof CommercialAuthorizationError && error.code === code

test('admin reads customers in its company and cannot cross company boundaries', () => {
  assert.doesNotThrow(() => assertCustomerCommercialAccess(admin, customer))
  assert.throws(() => assertCustomerCommercialAccess(admin, { ...customer, companyId: 'company-b' }), denied('company_mismatch'))
  assert.throws(() => assertCompanyScope(admin, 'company-b'), denied('company_mismatch'))
})

test('seller customer access requires active direct assignment or its own open opportunity', () => {
  assert.doesNotThrow(() => assertCustomerCommercialAccess(seller, customer))
  assert.doesNotThrow(() => assertCustomerCommercialAccess(seller, { ...customer, sellerId: null }, [sellerId]))
  assert.throws(() => assertCustomerCommercialAccess(seller, { ...customer, sellerId: 'seller-row-b' }), denied('seller_scope_denied'))
  assert.throws(() => assertCustomerCommercialAccess(seller, { ...customer, sellerId: null }), denied('seller_scope_denied'))
  assert.throws(() => assertCustomerCommercialAccess(seller, { ...customer, status: 'inactive' }), denied('seller_scope_denied'))
})

test('a shared customer does not authorize another seller’s opportunity proposals', () => {
  assert.doesNotThrow(() => assertCustomerCommercialAccess(seller, { ...customer, sellerId: 'seller-row-b' }, [sellerId]))
  assert.doesNotThrow(() => assertProposalCommercialAccess(seller, { companyId, opportunityId: 'opp-own' }, sellerId, { ...customer, sellerId: 'seller-row-b' }, [sellerId]))
  assert.throws(() => assertProposalCommercialAccess(seller, { companyId, opportunityId: 'opp-other' }, 'seller-row-b', customer, [sellerId]), denied('seller_scope_denied'))
})

test('proposal access requires a proved owned opportunity and an authorized customer', () => {
  assert.doesNotThrow(() => assertProposalCommercialAccess(seller, { companyId, opportunityId: 'opp-own' }, sellerId, customer))
  assert.throws(() => assertProposalCommercialAccess(seller, { companyId, opportunityId: null }, null, customer), denied('seller_scope_denied'))
  assert.throws(() => assertProposalCommercialAccess(seller, { companyId, opportunityId: 'opp-own' }, sellerId, { ...customer, sellerId: null }), denied('seller_scope_denied'))
  assert.throws(() => assertProposalCommercialAccess(seller, { companyId: 'company-b', opportunityId: 'opp-own' }, sellerId, customer), denied('company_mismatch'))
})

test('administrators keep company-wide proposal access and seller cannot confirm acceptance administratively', () => {
  assert.doesNotThrow(() => assertProposalCommercialAccess(admin, { companyId, opportunityId: null }, null, { ...customer, sellerId: null }))
  assert.doesNotThrow(() => assertAdministrativeOperation(admin))
  assert.throws(() => assertAdministrativeOperation(seller), denied('administrative_required'))
})

test('seller-readable customer/proposal views use commercial auth; writes and private file routes stay admin-gated', () => {
  const readable = [
    '../app/clientes/page.tsx', '../app/clientes/[id]/page.tsx', '../app/propostas/page.tsx',
    '../app/propostas/[id]/page.tsx', '../app/propostas/[id]/imprimir/page.tsx',
  ]
  for (const path of readable) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    assert.match(source, /resolveCommercialModuleActor|resolveCustomerPageActor/, path)
  }
  const administrative = [
    '../app/clientes/actions.ts', '../app/clientes/[id]/editar/page.tsx', '../app/clientes/importar/actions.ts',
    '../app/clientes/importar/page.tsx', '../app/clientes/novo/page.tsx', '../app/propostas/actions.ts',
    '../app/propostas/novo/page.tsx', '../app/api/customer-files/route.ts', '../app/api/customer-files/[id]/route.ts',
  ]
  for (const path of administrative) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    assert.match(source, /resolveAdministrativeCommercialActor|createTenantClient/, path)
    assert.match(source, /assertAdministrativeOperation/, path)
  }
})

test('lead conversion assigns only a newly created customer to an active in-company seller', () => {
  const source = readFileSync(new URL('../app/leads/actions.ts', import.meta.url), 'utf8')
  assert.match(source, /hasCompleteCustomerSchema\(supabase\)/)
  assert.match(source, /from\('sellers'\).*eq\('company_id', companyId\).*eq\('active', true\)/s)
  assert.match(source, /if \(!customerId\)[\s\S]*customers'\)\.insert\([\s\S]*seller_id: assignedSellerId/)
  assert.match(source, /resolveAdministrativeCommercialActor/)
})

test('public proposal token and acceptance functions remain unauthenticated by the admin gate', () => {
  const publicRoute = readFileSync(new URL('../app/p/[token]/page.tsx', import.meta.url), 'utf8')
  const publicActions = readFileSync(new URL('../app/p/[token]/actions.ts', import.meta.url), 'utf8')
  assert.match(publicRoute, /get_public_proposal/)
  assert.match(publicActions, /submit_public_proposal_acceptance/)
  assert.doesNotMatch(publicRoute + publicActions, /resolveAdministrativeCommercialActor|assertAdministrativeOperation/)
})

test('proposal ownership policy does not use version created_by as a commercial owner', () => {
  const policy = readFileSync(new URL('../lib/tenant/commercial-authorization.ts', import.meta.url), 'utf8')
  assert.match(policy, /assertProposalCommercialAccess/)
  assert.match(policy, /opportunitySellerId !== actor\.sellerId/)
  assert.doesNotMatch(policy, /created_by/)
})
