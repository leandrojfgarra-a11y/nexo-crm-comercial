import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('customer list reuses the default total count and starts the first page with counts', async () => {
  const page = await read('../app/clientes/page.tsx')
  assert.match(page, /reuseDefaultTotal \? Promise\.resolve\(null\) : customerMetricQuery\(\)/)
  assert.match(page, /const \[countResult, initialPageResult, customerMetrics\] = await Promise\.all/)
  assert.match(page, /reuseDefaultTotal \? countResult : separateTotalMetric \?\? countResult/)
  assert.match(page, /buildCustomerQuery\(\)\.range\(0, 24\)/)
  assert.match(page, /initialPageResult && pagination\.page === 1/)
  assert.match(page, /\.eq\('company_id', companyId\)/)
})

test('customer detail loads only the data groups needed by the selected tab', async () => {
  const page = await read('../app/clientes/[id]/page.tsx')
  assert.match(page, /needsAccountant = tab === 'accountant' && actor\.isAdministrator/)
  assert.match(page, /needsContracts = tab === 'contracts' && actor\.isAdministrator/)
  assert.match(page, /needsOverview \? hasCustomerProductSchema\(supabase\) : Promise\.resolve\(false\)/)
  assert.match(page, /tab === 'documents' && actor\.isAdministrator/)
  assert.match(page, /customerProductsPromise,/)
  assert.match(page, /customerProductSchemaReady && actor\.isAdministrator\s*\? supabase\.from/)
  assert.match(page, /const \[customerProductResult, activityResult, opportunityResult, proposalResult/)
  assert.match(page, /\] = await Promise\.all\(/)
  assert.match(page, /\.eq\('company_id', companyId\)/)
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
