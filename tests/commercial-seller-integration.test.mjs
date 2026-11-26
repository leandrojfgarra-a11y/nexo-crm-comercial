import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('commercial module resolver checks the database gate and rejects incomplete seller context', async () => {
  const [code, identity] = await Promise.all([
    source('lib/tenant/commercial-authorization.server.ts'), source('lib/tenant/commercial-authorization.resolve.ts'),
  ])
  assert.match(identity, /commercial_current_company_id/)
  assert.match(identity, /commercial_current_role/)
  assert.match(identity, /commercial_current_seller_id/)
  assert.match(identity, /commercial_seller_access_enabled/)
  assert.match(code, /assertCommercialGate\(context\.actor, context\.sellerGateEnabled\)/)
  assert.match(identity, /seller_context_mismatch/)
})

test('seller navigation includes own commissions and commerce context is not cached', async () => {
  const [shell, route] = await Promise.all([source('components/app-shell.tsx'), source('app/api/commercial-context/route.ts')])
  assert.match(shell, /commercialAccess\.role === 'seller'/)
  assert.match(shell, /sellerAllowedPaths/)
  assert.match(shell, /sellerAllowedPaths[^\n]*\/comissoes/)
  assert.match(route, /Cache-Control': 'no-store'/)
  assert.match(route, /resolveCommercialAuthorization\(\)/)
})
test('seller reads use the safe product projection and own goal/sale scopes', async () => {
  const [catalog, funnel, goals, dashboard] = await Promise.all([
    source('app/produtos/page.tsx'), source('app/funil/page.tsx'), source('app/metas/page.tsx'), source('app/page.tsx'),
  ])
  assert.match(catalog, /seller_active_products/)
  assert.match(funnel, /seller_active_products/)
  assert.match(goals, /eq\('seller_id',actor\.sellerId!\)/)
  assert.match(goals, /eq\('seller_id',actor\.sellerId!\).*gte/s)
  assert.match(dashboard, /: actor\.sellerId!/)
  assert.match(dashboard, /seller_active_products/)
})

test('seller operations use transactional database RPCs and sensitive admin actions stay blocked', async () => {
  const [leadActions, oppActions, commissions, goalsActions, proposalActions] = await Promise.all([
    source('app/leads/actions.ts'), source('app/oportunidades/actions.ts'), source('app/comissoes/page.tsx'),
    source('app/metas/actions.ts'), source('app/propostas/actions.ts'),
  ])
  assert.match(leadActions, /commercial_seller_save_lead/)
  assert.match(leadActions, /commercial_seller_convert_lead/)
  assert.match(oppActions, /commercial_seller_start_negotiation/)
  assert.match(commissions, /seller_commercial_commission_rules/)
  assert.match(goalsActions, /createTenantClient/)
  assert.match(proposalActions, /resolveAdministrativeCommercialActor/)
  assert.match(proposalActions, /assertAdministrativeOperation/)
  assert.match(proposalActions, /commercial_seller_save_proposal/)
})
test('agenda remains read-only for sellers and its mutations recheck the server actor', async () => {
  const [context, page, actions] = await Promise.all([
    source('lib/agenda-context.ts'), source('app/agenda/page.tsx'), source('app/agenda/actions.ts'),
  ])
  assert.match(context, /resolveCommercialModuleActor/)
  assert.match(page, /isAdminOrOwner/)
  assert.equal((actions.match(/if \(!isAgendaAdministrator\(actor\)\)/g) ?? []).length, 3)
})

test('administrative product and client writes keep their existing central gate', async () => {
  const [products, clients, customerFiles] = await Promise.all([
    source('app/produtos/actions.ts'), source('app/clientes/actions.ts'), source('app/api/customer-files/route.ts'),
  ])
  assert.match(products, /assertAdministrativeOperation\(context\.actor\)/)
  assert.match(clients, /assertAdministrativeOperation\(actor\)/)
  assert.match(customerFiles, /assertAdministrativeOperation\(actor\)/)
})
