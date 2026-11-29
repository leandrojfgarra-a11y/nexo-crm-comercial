import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('customer list reuses the default total count and starts the first page with counts', async () => {
  const page = await read('../app/clientes/page.tsx')
  assert.match(page, /reuseDefaultTotal \? Promise\.resolve\(null\) : customerMetricQuery\(\)/)
  assert.match(page, /reuseDefaultTotal \? countResult : separateTotalMetric \?\? countResult/)
  assert.match(page, /const \[catalogResult, customerMetrics, unfilteredReadResults\] = await Promise\.all/)
  assert.match(page, /const unfilteredReads = requestedProductCode \? null : createCustomerReads\(null, false\)/)
  assert.match(page, /buildCustomerQuery\(\)\.range\(0, pageSize - 1\)/)
  assert.match(page, /initialPageResult && pagination\.page === 1/)
  assert.match(page, /\.eq\('company_id', companyId\)/)
})

test('customer detail loads only the data groups needed by the selected tab', async () => {
  const page = await read('../app/clientes/[id]/page.tsx')
  assert.match(page, /needsAccountant = tab === 'accountant' && actor\.isAdministrator/)
  assert.match(page, /needsContracts = tab === 'contracts' && actor\.isAdministrator/)
  assert.match(page, /needsOverview\s*\? trace\.measure\('schema\.customer_overview', \(\) => getCustomerOverviewSchema\(supabase\)\)/)
  assert.match(page, /const \{ historicalImportReady, customerProductSchemaReady \} = overviewSchema/)
  assert.match(page, /tab === 'documents' && actor\.isAdministrator/)
  assert.match(page, /customerProductsPromise,/)
  assert.match(page, /customerProductSchemaReady && actor\.isAdministrator\s*\? trace\.measure\('customer_products'/)
  assert.match(page, /const \[customerProductResult, activityResult, opportunityResult, proposalResult/)
  assert.match(page, /\] = await Promise\.all\(/)
  assert.match(page, /\.eq\('company_id', companyId\)/)
})

test('customer route timing is opt-in and records no identifiers or row contents', async () => {
  const trace = await read('../lib/customer-performance.server.ts')
  assert.match(trace, /process\.env\.CRM_CUSTOMER_PERF === '1'/)
  assert.match(trace, /durationMs/)
  assert.doesNotMatch(trace, /console\.(log|info).*customerId|console\.(log|info).*companyId|console\.(log|info).*term/i)
  const detail = await read('../app/clientes/[id]/page.tsx')
  assert.match(detail, /trace\.measure\('customer_row_and_person'/)
  assert.match(detail, /trace\.measure\('activities'/)
  assert.match(detail, /trace\.record\('server_render_preparation'/)
})

test('customer detail schema probe batches overview capabilities and preserves partial-schema fallback', async () => {
  const schema = await read('../lib/customer-schema.ts')
  assert.match(schema, /getCustomerOverviewSchema/)
  assert.match(schema, /monthly_fee,billing_day,legacy_code,legacy_contract_status,people!inner\(/)
  assert.match(schema, /customer_products\(customer_id,product_id\)/)
  assert.match(schema, /if \(!error\) return \{ historicalImportReady: true, customerProductSchemaReady: true \}/)
  assert.match(schema, /Promise\.all\(\[\s*hasHistoricalCustomerImportSchema\(supabase\),\s*hasCustomerProductSchema\(supabase\)/)
})

test('customer-only internal routes do not prefetch expensive server pages speculatively', async () => {
  const detail = await read('../app/clientes/[id]/page.tsx')
  const list = await read('../app/clientes/page.tsx')
  assert.match(detail, /visibleTabs\.map\(\(\[key, title\]\) => <Link[^>]+prefetch=\{false\}/)
  assert.match(detail, /href="\/clientes" prefetch=\{false\}/)
  assert.match(list, /href=\{`\/clientes\/\$\{customer\.id\}`\} prefetch=\{false\}/)
  assert.match(list, /customerPageHref\(pagination\.page \+ 1,[\s\S]*?prefetch=\{false\}/)
})

test('customer list and detail keep route authorization when Proxy skips duplicate commercial context reads', async () => {
  const proxy = await read('../lib/supabase/proxy.ts')
  assert.match(proxy, /const isCustomerPage = pathname === .*test\(pathname\)/)
  assert.match(proxy, /if \(user && !error && !isCustomerPage\)/)
  assert.match(proxy, /if \(isCustomerPage\) return response/)
  const list = await read('../app/clientes/page.tsx')
  const detail = await read('../app/clientes/[id]/page.tsx')
  assert.match(list, /resolveCustomerPageActor\(supabase/)
  assert.match(detail, /resolveCustomerPageActor\(supabase/)
  const routeAuth = await read('../lib/customer-page-authorization.server.ts')
  assert.match(routeAuth, /resolveCommercialModuleActor\(supabase, timing\)/)
  assert.match(routeAuth, /CommercialAuthorizationError\) redirect\('\/login\?reason=denied'\)/)
  const actions = await read('../app/clientes/actions.ts')
  assert.match(actions, /resolveAdministrativeCommercialActor\(supabase\)/)
  assert.match(actions, /resolveCommercialModuleActor\(session\)/)
  const exportRoute = await read('../app/api/clientes/export/route.ts')
  assert.match(exportRoute, /resolveTenantContext\(supabase\)/)
})

test('accountants page uses a lean relationship summary and a 50-row server page', async () => {
  const page = await read('../app/contadores/page.tsx')
  assert.match(page, /\.select\(relationshipReady \? 'relationship_type' : 'id'\)/)
  assert.match(page, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(page, /\.range\(from, from \+ 49\)/)
  assert.match(page, /const \[summaryResult, firstPageResult, editingResult\] = await Promise\.all/)
  assert.match(page, /summarizeAccountantRelationships\(/)
  assert.match(page, /\.range\(from, from \+ 999\)/)
  assert.doesNotMatch(page, /\.select\(columns\)\.eq\('company_id', tenant\.companyId\)\.order\('name'\)\s*$/m)
})
