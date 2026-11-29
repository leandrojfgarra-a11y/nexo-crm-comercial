import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseCustomerPageSize, getCustomerPagination, getCustomerPageNumbers, customerPageHref } from '../lib/customer-pagination.ts'

test('paginação de Clientes valida page_size, limita o range e preserva URL/filtros', () => {
  assert.equal(parseCustomerPageSize('10'), 10)
  assert.equal(parseCustomerPageSize('50'), 50)
  assert.equal(parseCustomerPageSize('100'), 100)
  assert.equal(parseCustomerPageSize('999'), 25)
  assert.deepEqual(getCustomerPagination(2, 851, 50), { page: 2, pageSize: 50, totalCount: 851, totalPages: 18, from: 50, to: 99, firstRecord: 51, lastRecord: 100 })
  assert.deepEqual(getCustomerPageNumbers(18, 35), [1, 'ellipsis', 16, 17, 18, 19, 20, 'ellipsis', 35])
  assert.equal(customerPageHref(3, { term: '48.622', status: 'active', productCode: 'servico', pageSize: 50 }), '/clientes?q=48.622&status=active&product=servico&page_size=50&page=3')
})

test('mudanças de pesquisa e filtros reiniciam paginação e mantêm page_size', async () => {
  const nav = await readFile(new URL('../lib/customer-filter-navigation.ts', import.meta.url), 'utf8')
  const filters = await readFile(new URL('../components/customer-filters.tsx', import.meta.url), 'utf8')
  assert.match(nav, /filters\.pageSize.*page_size/)
  assert.doesNotMatch(nav, /params\.set\('page',/)
  assert.match(filters, /pageSize: initialPageSize/)
  assert.match(filters, /router\.replace\(href, \{ scroll: false \}\)/)
})

test('exclusão em lote valida empresa, itens inativos e usa apenas a RPC segura', async () => {
  const action = await readFile(new URL('../app/produtos/actions.ts', import.meta.url), 'utf8')
  const catalog = await readFile(new URL('../components/product-catalog.tsx', import.meta.url), 'utf8')
  assert.match(action, /export async function deleteInactiveProducts/)
  assert.match(action, /\.eq\('company_id', context\.companyId\)\.eq\('active', false\)\.in\('id', ids\)/)
  assert.match(action, /rpc\('delete_product_if_unlinked'/)
  assert.doesNotMatch(action, /\.from\('products'\)\.delete\(/)
  assert.match(catalog, /window\.confirm\(/)
  assert.match(catalog, /Excluir selecionados/)
  assert.match(catalog, /Resultado individual da exclusão segura/)
  assert.match(catalog, /Selecione até 200 itens/)
})

test('tema escuro tem estilos localizados para Clientes, Leads, Funil e Propostas', async () => {
  const files = [
    '../app/clientes/customers.module.css',
    '../components/customer-form.module.css',
    '../app/leads/leads.module.css',
    '../components/funnel-board.module.css',
    '../components/proposal-editor.module.css',
  ]
  const contents = await Promise.all(files.map(file => readFile(new URL(file, import.meta.url), 'utf8')))
  assert.ok(contents.every(source => source.includes('.dark-theme')))
})

test('valores da importação histórica não são reclassificados como campos atuais sem schema próprio', async () => {
  const source = await readFile(new URL('../supabase/migrations/202611080001_customer_legacy_products.sql', import.meta.url), 'utf8')
  const form = await readFile(new URL('../components/customer-form.tsx', import.meta.url), 'utf8')
  assert.match(source, /customers\.monthly_fee is 'Mensalidade total de referência do cliente/)
  assert.match(source, /billing_day smallint/)
  assert.match(source, /customers_billing_day_check/)
  assert.match(source, /billing_day is null or billing_day between 1 and 31/)
  assert.doesNotMatch(form, /name="(?:monthly_fee|billing_day)"/)
})
