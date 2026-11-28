import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  CUSTOMER_FILTER_DEBOUNCE_MS,
  CustomerFilterDebouncer,
  customerFilterStateKey,
  customerFiltersHref,
  normalizeCustomerFilterUrlTerm,
} from '../lib/customer-filter-navigation.ts'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

test('normaliza filtros da URL preservando curingas para tratamento seguro no servidor', () => {
  assert.equal(normalizeCustomerFilterUrlTerm('  48.622.657/0001-17  '), '48.622.657/0001-17')
  assert.equal(normalizeCustomerFilterUrlTerm(' A\nB '), 'A B')
  assert.equal(normalizeCustomerFilterUrlTerm('%_*'), '%_*')
})

test('alterar pesquisa ou filtros volta à primeira página mantendo os filtros restantes', () => {
  assert.equal(customerFiltersHref({ searchTerm: '', status: 'active', productCode: 'APP' }), '/clientes?status=active&product=APP')
  assert.equal(customerFiltersHref({ searchTerm: 'CNPJ 001/02', status: 'inactive', productCode: '' }), '/clientes?q=CNPJ+001%2F02&status=inactive')
  assert.equal(customerFiltersHref({ searchTerm: '', status: 'all', productCode: '' }), '/clientes')
  assert.equal(customerFilterStateKey({ searchTerm: ' A  B ', status: 'all', productCode: '' }), customerFilterStateKey({ searchTerm: 'A B', status: 'all', productCode: '' }))
})

test('digitação e exclusão progressivas representam cada termo e limpar texto preserva os outros filtros', () => {
  const progressive = ['4', '48', '486', '48', '4', ''].map(searchTerm => customerFiltersHref({ searchTerm, status: 'active', productCode: 'APP' }))
  assert.deepEqual(progressive, [
    '/clientes?q=4&status=active&product=APP',
    '/clientes?q=48&status=active&product=APP',
    '/clientes?q=486&status=active&product=APP',
    '/clientes?q=48&status=active&product=APP',
    '/clientes?q=4&status=active&product=APP',
    '/clientes?status=active&product=APP',
  ])
  assert.ok(progressive.every(href => !href.includes('page=')))
})

test('debounce usa 350 ms, substitui a digitação anterior e permite pesquisa imediata', async () => {
  assert.equal(CUSTOMER_FILTER_DEBOUNCE_MS, 350)
  const issued = []
  const debouncer = new CustomerFilterDebouncer(href => issued.push(href), 35)
  debouncer.schedule('/clientes?q=jo')
  await wait(15)
  debouncer.schedule('/clientes?q=joa')
  await wait(25)
  assert.deepEqual(issued, [])
  await wait(20)
  assert.deepEqual(issued, ['/clientes?q=joa'])
  debouncer.schedule('/clientes?q=joao')
  debouncer.flush('/clientes?q=joao')
  await wait(45)
  assert.deepEqual(issued, ['/clientes?q=joa', '/clientes?q=joao'])
  debouncer.cancel()
})

test('cancelamento impede consulta pendente e navegação duplicada é ignorada', async () => {
  const issued = []
  const debouncer = new CustomerFilterDebouncer(href => issued.push(href), 20)
  debouncer.schedule('/clientes?q=pendente')
  debouncer.cancel()
  await wait(30)
  debouncer.flush('/clientes?q=final')
  debouncer.flush('/clientes?q=final')
  assert.deepEqual(issued, ['/clientes?q=final'])
  assert.equal(debouncer.acknowledge('/clientes?q=final'), true)
  assert.equal(debouncer.acknowledge('/clientes?q=final'), false)
})

test('reconhece navegações próprias fora de ordem para permitir reaplicar o filtro mais recente', () => {
  const issued = []
  const debouncer = new CustomerFilterDebouncer(href => issued.push(href), 20)
  debouncer.flush('/clientes?q=antigo')
  debouncer.flush('/clientes?q=atual')
  assert.equal(debouncer.acknowledge('/clientes?q=antigo'), true)
  assert.equal(debouncer.acknowledge('/clientes?q=atual'), true)
  assert.deepEqual(issued, ['/clientes?q=antigo', '/clientes?q=atual'])
})

test('componente preserva input controlado, foco e usa replace sem scroll', async () => {
  const source = await readFile(new URL('../components/customer-filters.tsx', import.meta.url), 'utf8')
  assert.match(source, /useRouter\(\)/)
  assert.match(source, /useSearchParams\(\)/)
  assert.match(source, /useTransition\(\)/)
  assert.match(source, /router\.replace\(href, \{ scroll: false \}\)/)
  assert.match(source, /onChange=\{event => setSearchTerm\(event\.target\.value\)\}/)
  assert.match(source, /onChange=\{event => setStatus\(/)
  assert.match(source, /onChange=\{event => setProductCode\(/)
  assert.match(source, /debouncer\.schedule\(href\)/)
  assert.match(source, /if \(!normalizeCustomerSearchInput\(searchTerm\)\) debouncer\.flush\(href\)/)
  assert.match(source, /debouncer\.flush\(customerFiltersHref\(currentState\)\)/)
  assert.match(source, /setSearchTerm\(event\.target\.value\)/)
  assert.doesNotMatch(source, /key=\{searchTerm\}/)
  assert.match(source, /onClick=\{clearAll\}/)
  assert.match(source, /aria-live="polite"/)
})
