import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { CUSTOMER_PRODUCT_OPTIONS, isCustomerProductId, matchCustomerProduct, normalizeCustomerProduct, resolveCustomerProductOptions } from '../lib/customer-products.ts'

test('mantém os dez produtos contratados esperados e normaliza seus cabeçalhos', () => {
  assert.deepEqual(CUSTOMER_PRODUCT_OPTIONS.map(item => item.label), [
    'CT-E', 'APP PEDIDOS', 'NFP-E', 'BOLETO', 'NFSE', 'MDF-E', 'BACKUP', 'LIMITADOR NOTA', 'GARRAX', 'NFCE',
  ])
  assert.equal(normalizeCustomerProduct('Limitador de Notas'), 'LIMITADORDENOTAS')
})

test('associa cada código ao produto único existente no catálogo', () => {
  const catalog = CUSTOMER_PRODUCT_OPTIONS.map((item, index) => ({ id: `product-${index}`, name: item.label, internal_code: item.code, active: true }))
  assert.deepEqual(CUSTOMER_PRODUCT_OPTIONS.map(item => matchCustomerProduct(item.code, catalog)?.id), catalog.map(item => item.id))
  const resolved = resolveCustomerProductOptions(catalog)
  assert.deepEqual(resolved.map(item => item.label), catalog.map(item => item.name).sort((left, right) => left.localeCompare(right, 'pt-BR', { sensitivity: 'base' })))
  assert.deepEqual(resolved.map(item => item.code).sort(), catalog.map(item => item.id).sort())
  assert.deepEqual(resolved.map(item => item.product.id).sort(), catalog.map(item => item.id).sort())
})

test('opções do filtro vêm do catálogo ativo, incluem produtos novos e são ordenadas pelo nome', () => {
  const catalog = [
    { id: 'os-service', name: 'Ordem de Serviço ( OS )', internal_code: null, active: true },
    { id: 'zeta', name: 'Zeta', active: true },
    { id: 'old', name: 'Produto histórico', active: false },
  ]
  const options = resolveCustomerProductOptions(catalog)
  assert.deepEqual(options.map(item => item.label), ['Ordem de Serviço ( OS )', 'Zeta'])
  assert.equal(options[0].code, 'os-service')
  assert.equal(options.some(item => item.code === 'old'), false)
  assert.deepEqual(resolveCustomerProductOptions(catalog, true).map(item => item.code).sort(), ['old', 'os-service', 'zeta'])
})

test('aceita somente identificadores UUID no filtro exportado de produto', () => {
  assert.equal(isCustomerProductId('64ce4c73-3a72-4ca7-857a-e5f7d6673835'), true)
  assert.equal(isCustomerProductId('APP'), false)
  assert.equal(isCustomerProductId(''), false)
})

test('prioriza o código APP exato sobre uma coincidência de nome', () => {
  const catalog = [
    { id: 'app-canonico', name: 'APP PEDIDOS', internal_code: 'APP', active: true },
    { id: 'app-nome', name: 'APP', internal_code: 'OUTRO', active: true },
  ]
  assert.equal(matchCustomerProduct('APP', catalog)?.id, 'app-canonico')
})

test('desempata códigos internos duplicados usando un único nome canônico', () => {
  const catalog = [
    { id: 'app-codigo', name: 'Aplicativo Garra', internal_code: 'APP', active: true },
    { id: 'app-canonico', name: 'APP PEDIDOS', internal_code: 'APP', active: true },
  ]
  assert.equal(matchCustomerProduct('APP', catalog)?.id, 'app-canonico')
  assert.equal(matchCustomerProduct('APP', catalog.map(item => ({ ...item, name: 'Aplicativo' }))), undefined)
})

test('mantém a coluna histórica APP e associa o internal_code APP ao rótulo APP PEDIDOS', () => {
  const option = CUSTOMER_PRODUCT_OPTIONS.find(item => item.code === 'APP')
  assert.equal(option?.label, 'APP PEDIDOS')
  assert.equal(option?.headers.includes('APP'), true)
  const catalog = [{ id: 'app-pedidos', name: 'APP PEDIDOS', internal_code: 'APP', active: true }]
  assert.equal(matchCustomerProduct('APP', catalog)?.id, 'app-pedidos')
})

test('usa o nome APP quando não há código correspondente e ignora produtos inativos', () => {
  const catalog = [
    { id: 'app-inativo', name: 'APP', internal_code: 'APP', active: false },
    { id: 'app-ativo', name: 'APP', internal_code: null, active: true },
  ]
  assert.equal(matchCustomerProduct('APP', catalog)?.id, 'app-ativo')
  assert.equal(matchCustomerProduct('APP', [catalog[0]]), undefined)
})

test('permite resolver produtos inativos quando existem vínculos que precisam ser filtrados', () => {
  const catalog = [{ id: 'app-inativo', name: 'Aplicativo Garra', internal_code: 'APP', active: false }]
  assert.equal(matchCustomerProduct('APP', catalog), undefined)
  assert.equal(matchCustomerProduct('APP', catalog, true)?.id, 'app-inativo')
  assert.equal(resolveCustomerProductOptions(catalog, true).find(option => option.code === 'app-inativo')?.product.id, 'app-inativo')
})

test('não escolhe um produto automaticamente quando o catálogo tem correspondência ambígua', () => {
  const matches = [
    { id: 'ct-e-1', name: 'CT-E', active: true },
    { id: 'ct-e-2', name: 'CT-E', active: true },
  ]
  assert.equal(matchCustomerProduct('CT-E', matches), undefined)
})

test('filtro de Clientes e exportação usam IDs do catálogo ativo com escopo da empresa', async () => {
  const page = await readFile(new URL('../app/clientes/page.tsx', import.meta.url), 'utf8')
  const exportData = await readFile(new URL('../lib/customer-export-data.ts', import.meta.url), 'utf8')
  const form = await readFile(new URL('../components/customer-form.tsx', import.meta.url), 'utf8')
  const sellerView = await readFile(new URL('../supabase/migrations/202611240002_commercial_rls_preparation_disabled.sql', import.meta.url), 'utf8')

  assert.match(page, /from\('products'\)[\s\S]*?\.eq\('company_id', companyId\)[\s\S]*?\.eq\('active', true\)[\s\S]*?\.order\('name'\)/)
  assert.match(page, /from\('seller_active_products'\)[\s\S]*?\.order\('name'\)/)
  assert.match(sellerView, /p\.company_id=public\.commercial_current_company_id\(\)[\s\S]*?and p\.active/)
  assert.match(page, /resolveCustomerProductOptions\(products\)/)
  assert.match(page, /option\.code === requestedProductCode/)
  assert.match(page, /const productCode = selectedProduct\?\.id \? selectedProduct\.id : ''/)
  assert.match(exportData, /\.eq\('company_id', companyId\)[\s\S]*?\.eq\('active', true\)[\s\S]*?\.order\('name'\)/)
  assert.match(exportData, /product\.id === inputFilters\.productCode && product\.active/)
  assert.match(form, /products\.filter\(product => product\.active\)\.map\(product =>/)
  assert.match(form, /selectedProducts\.some\(link => !products\.some\(product => product\.id === link\.productId && product\.active\)\)/)
  assert.doesNotMatch(page, /CUSTOMER_PRODUCT_OPTIONS/)
  assert.doesNotMatch(exportData, /CUSTOMER_PRODUCT_OPTIONS|matchCustomerProduct/)
})
