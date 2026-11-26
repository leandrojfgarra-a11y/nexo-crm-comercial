import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyCommercialReadScope,
  assertAdministrativeOperation,
  assertCanChangeResponsible,
  assertCommercialOwnership,
  assertCompanyScope,
  CommercialAuthorizationError,
  resolveAssignedSellerId,
  resolveCommercialActor,
} from '../lib/tenant/commercial-authorization.ts'

const companyId = 'company-a'
const sellerId = 'seller-row-a'
const makeActor = (role, options = {}) => resolveCommercialActor({
  userId: options.userId ?? 'user-a',
  crmAdminClaim: role !== 'seller',
  companyId,
  companyActive: true,
  memberships: [{ userId: options.userId ?? 'user-a', companyId, role, active: true }],
  sellerLinks: options.links ?? [{ id: sellerId, userId: options.userId ?? 'user-a', companyId, active: true }],
})
const seller = makeActor('seller')
const admin = makeActor('admin')
const denied = code => error => error instanceof CommercialAuthorizationError && error.code === code

function queryRecorder() {
  return { calls: [], eq(column, value) { this.calls.push([column, value]); return this } }
}

test('admin leads and opportunities are scoped to own company; foreign company is denied', () => {
  const query = queryRecorder()
  applyCommercialReadScope(query, admin)
  assert.deepEqual(query.calls, [['company_id', companyId]])
  assert.doesNotThrow(() => assertCommercialOwnership(admin, { companyId, sellerId: 'seller-row-b' }))
  assert.throws(() => assertCompanyScope(admin, 'company-b'), denied('company_mismatch'))
})

test('seller reads own leads/opportunities only, excluding another seller and unassigned records', () => {
  for (const recordSellerId of [sellerId, 'seller-row-b', null]) {
    const allowed = recordSellerId === sellerId
    if (allowed) assert.doesNotThrow(() => assertCommercialOwnership(seller, { companyId, sellerId: recordSellerId }))
    else assert.throws(() => assertCommercialOwnership(seller, { companyId, sellerId: recordSellerId }), denied('seller_scope_denied'))
  }
  const query = queryRecorder()
  applyCommercialReadScope(query, seller)
  assert.deepEqual(query.calls, [['company_id', companyId], ['seller_id', sellerId]])
})

test('seller creation ignores an empty assignee and rejects a manipulated seller_id', () => {
  assert.equal(resolveAssignedSellerId(seller, null), sellerId)
  assert.equal(resolveAssignedSellerId(seller, sellerId), sellerId)
  assert.throws(() => resolveAssignedSellerId(seller, 'seller-row-b'), denied('seller_scope_denied'))
  assert.equal(resolveAssignedSellerId(admin, 'seller-row-b'), 'seller-row-b')
})

test('seller cannot transfer leads/opportunities and cannot convert an unauthorized lead', () => {
  assert.throws(() => assertCanChangeResponsible(seller, 'seller-row-b', sellerId), denied('seller_scope_denied'))
  assert.throws(() => assertCanChangeResponsible(seller, sellerId, 'seller-row-b'), denied('seller_scope_denied'))
  assert.throws(() => assertCommercialOwnership(seller, { companyId, sellerId: 'seller-row-b' }), denied('seller_scope_denied'))
})

test('seller cannot move or close another seller opportunity; owner/admin retain management access', () => {
  assert.throws(() => assertCommercialOwnership(seller, { companyId, sellerId: 'seller-row-b' }), denied('seller_scope_denied'))
  assert.doesNotThrow(() => assertCommercialOwnership(seller, { companyId, sellerId }))
  assert.doesNotThrow(() => assertCommercialOwnership(admin, { companyId, sellerId: 'seller-row-b' }))
  assert.doesNotThrow(() => assertAdministrativeOperation(admin))
  assert.throws(() => assertAdministrativeOperation(seller), denied('administrative_required'))
})

test('lead/opportunity reads and seller RPC writes use commercial scope while imports stay admin-gated', () => {
  const leadActions = readFileSync(new URL('../app/leads/actions.ts', import.meta.url), 'utf8')
  const leadsPage = readFileSync(new URL('../app/leads/page.tsx', import.meta.url), 'utf8')
  const leadDetail = readFileSync(new URL('../app/leads/[id]/page.tsx', import.meta.url), 'utf8')
  const opportunityActions = readFileSync(new URL('../app/oportunidades/actions.ts', import.meta.url), 'utf8')
  const funnelPage = readFileSync(new URL('../app/funil/page.tsx', import.meta.url), 'utf8')
  for (const source of [leadsPage, leadDetail, opportunityActions, funnelPage]) assert.match(source, /resolveCommercialModuleActor/)
  assert.match(leadActions, /resolveAdministrativeCommercialActor/)
  assert.match(leadActions, /assertAdministrativeOperation\(actor\)/)
  assert.match(leadActions, /commercial_seller_save_lead/)
  assert.match(leadActions, /commercial_seller_convert_lead/)
  assert.match(opportunityActions, /commercial_seller_start_negotiation/)
  const importRoute = readFileSync(new URL('../app/api/leads/import/route.ts', import.meta.url), 'utf8')
  assert.match(importRoute, /resolveTenantContext/)
  assert.match(importRoute, /app_metadata\?\.crm_admin !== true/)
})

test('there is no permanent lead/opportunity delete action', () => {
  const leads = readFileSync(new URL('../app/leads/actions.ts', import.meta.url), 'utf8')
  const opportunities = readFileSync(new URL('../app/oportunidades/actions.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(leads, /from\('leads'\)\.delete\(/)
  assert.doesNotMatch(opportunities, /from\('opportunities'\)\.delete\(/)
  assert.doesNotMatch(leads, /export async function deleteLead\b/)
  assert.doesNotMatch(opportunities, /export async function deleteOpportunity\b/)
})
