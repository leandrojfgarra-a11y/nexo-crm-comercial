import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyCommercialReadScope,
  applyCommercialSellerScope,
  assertAdministrativeOperation,
  assertCanReadCommercialProduct,
  assertCommercialOwnership,
  CommercialAuthorizationError,
  resolveCommercialActor,
  resolveCommercialSellerFilter,
} from '../lib/tenant/commercial-authorization.ts'

const companyId = 'company-a'
const ownSellerId = 'seller-row-a'
const otherSellerId = 'seller-row-b'
const actorFor = (role, sellerId = ownSellerId) => resolveCommercialActor({
  userId: 'user-a', crmAdminClaim: role !== 'seller', companyId, companyActive: true,
  memberships: [{ userId: 'user-a', companyId, role, active: true }],
  sellerLinks: [{ id: sellerId, userId: 'user-a', companyId, active: true }],
})
const seller = actorFor('seller')
const admin = actorFor('admin')
const denied = code => error => error instanceof CommercialAuthorizationError && error.code === code
const recorder = () => ({ calls: [], eq(column, value) { this.calls.push(['eq', column, value]); return this } })

test('dashboard scopes company tables before paging and fixes seller filters to the server identity', () => {
  const query = recorder()
  applyCommercialReadScope(query, seller)
  assert.deepEqual(query.calls, [['eq', 'company_id', companyId], ['eq', 'seller_id', ownSellerId]])
  assert.equal(resolveCommercialSellerFilter(seller, otherSellerId), ownSellerId)
  assert.equal(resolveCommercialSellerFilter(seller, null), ownSellerId)
  assert.equal(resolveCommercialSellerFilter(admin, otherSellerId), otherSellerId)
  assert.equal(resolveCommercialSellerFilter(admin, null), null)
  assert.throws(() => assertCommercialOwnership(seller, { companyId: 'company-b', sellerId: ownSellerId }), denied('company_mismatch'))
})

test('dashboard aggregation receives only seller-scoped rows', () => {
  const query = recorder()
  applyCommercialSellerScope(query, seller)
  const source = [
    { seller_id: ownSellerId, amount: 10 },
    { seller_id: otherSellerId, amount: 900 },
  ]
  const filtered = source.filter(row => query.calls.every(([, column, value]) => row[column] === value))
  assert.equal(filtered.reduce((total, row) => total + row.amount, 0), 10)
  const dashboard = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
  assert.match(dashboard, /applyCommercialReadScope\(supabase\.from\('opportunities'\)/)
  assert.match(dashboard, /applyCommercialSellerScope\(supabase\.from\('active_closed_sales'\)/)
  assert.match(dashboard, /resolveCommercialModuleActor\(supabase\)/)
  assert.match(dashboard, /: actor\.sellerId!/)
  assert.match(dashboard, /seller_active_products/)
})

test('seller product reads can be narrowed by company, owner policy, and active status', () => {
  const query = recorder()
  applyCommercialReadScope(query, seller).eq('active', true)
  assert.deepEqual(query.calls, [
    ['eq', 'company_id', companyId], ['eq', 'seller_id', ownSellerId], ['eq', 'active', true],
  ])
  assert.throws(() => assertCommercialOwnership(seller, { companyId, sellerId: otherSellerId }), denied('seller_scope_denied'))
  assert.doesNotThrow(() => assertCanReadCommercialProduct(seller, { companyId, active: true }))
  assert.throws(() => assertCanReadCommercialProduct(seller, { companyId, active: false }), denied('seller_scope_denied'))
  assert.throws(() => assertCanReadCommercialProduct(seller, { companyId: 'company-b', active: true }), denied('company_mismatch'))
})

test('seller catalog uses the safe projection while product mutations remain administrative', () => {
  const catalog = readFileSync(new URL('../app/produtos/page.tsx', import.meta.url), 'utf8')
  assert.match(catalog, /seller_active_products/)
  assert.match(catalog, /!actor\.isAdministrator/)
  for (const file of ['../app/produtos/novo/page.tsx', '../app/produtos/[id]/editar/page.tsx', '../app/produtos/actions.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.match(source, /resolveAdministrativeCommercialActor/, file)
    assert.match(source, /assertAdministrativeOperation/, file)
  }
  assert.doesNotThrow(() => assertAdministrativeOperation(admin))
  assert.throws(() => assertAdministrativeOperation(seller), denied('administrative_required'))
})

test('commission sales scope is applied to the source view and result filters cannot choose another seller', () => {
  const query = recorder()
  applyCommercialSellerScope(query, seller)
  assert.deepEqual(query.calls, [['eq', 'seller_id', ownSellerId]])
  assert.equal(resolveCommercialSellerFilter(seller, otherSellerId), ownSellerId)
  const commissions = readFileSync(new URL('../app/comissoes/page.tsx', import.meta.url), 'utf8')
  assert.match(commissions, /applyCommercialSellerScope\(supabase\.from\('active_closed_sales'\)/)
  assert.match(commissions, /seller_commercial_commission_rules/)
  assert.match(commissions, /resolveCommercialModuleActor\(supabase\)/)
})

test('commission rules, seller administration, goals, accountants, and user settings keep the admin gate', () => {
  const entries = [
    ['../app/vendedores/page.tsx', /createTenantClient/],
    ['../app/vendedores/actions.ts', /createTenantClient/],
    ['../app/metas/page.tsx', /resolveCommercialModuleActor/],
    ['../app/metas/actions.ts', /createTenantClient/],
    ['../app/contadores/page.tsx', /resolveTenantContext/],
    ['../app/contadores/actions.ts', /resolveTenantContext/],
    ['../app/usuarios/page.tsx', /crm_company_members/],
  ]
  for (const [file, gate] of entries) assert.match(readFileSync(new URL(file, import.meta.url), 'utf8'), gate, file)
  assert.throws(() => assertAdministrativeOperation(seller), denied('administrative_required'))
})
