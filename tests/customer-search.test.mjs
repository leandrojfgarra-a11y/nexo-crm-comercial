import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildCustomerSearchFilter, normalizeCustomerSearchInput } from '../lib/customer-search.ts'
import { buildCustomerSearchFilter as sharedPageFilter } from '../lib/customer-search.ts'

test('preserva zeros iniciais, pontuação e trim do termo de pesquisa', () => {
  assert.equal(normalizeCustomerSearchInput('  48.622.657/0001-17  '), '48.622.657/0001-17')
  assert.equal(normalizeCustomerSearchInput('  001.234.567-08  '), '001.234.567-08')
  assert.equal(normalizeCustomerSearchInput('  (11) 98765-4321  '), '(11) 98765-4321')
})

test('pesquisa CNPJ com máscara e sem máscara, inclusive por trecho', () => {
  const formatted = buildCustomerSearchFilter('48.622.657/0001-17')
  const unformatted = buildCustomerSearchFilter('48622657000117')
  const partial = buildCustomerSearchFilter('657/000')
  assert.match(formatted, /tax_id\.ilike\."%48\.622\.657\/0001-17%"/)
  assert.match(formatted, /tax_id\.ilike\."%48622657000117%"/)
  assert.match(unformatted, /tax_id\.ilike\."%4%8%6%2%2%6%5%7%0%0%0%1%1%7%"/)
  assert.match(partial, /tax_id\.ilike\."%6%5%7%0%0%0%"/)
})

test('pesquisa CPF parcial, telefone e WhatsApp com máscaras diferentes', () => {
  const cpf = buildCustomerSearchFilter('001.234')
  const phone = buildCustomerSearchFilter('+55 (11) 98765-4321')
  assert.match(cpf, /tax_id\.ilike\."%0%0%1%2%3%4%"/)
  assert.match(phone, /phone\.ilike\."%5511987654321%"/)
  assert.match(phone, /mobile_phone\.ilike\."%5%5%1%1%9%8%7%6%5%4%3%2%1%"/)
  assert.match(phone, /whatsapp\.ilike\./)
})

test('mantém pesquisa textual para razão social, fantasia e nomes com números', () => {
  const filter = buildCustomerSearchFilter('Loja 24 Horas')
  assert.match(filter, /name\.ilike\."%Loja 24 Horas%"/)
  assert.match(filter, /trade_name\.ilike\."%Loja 24 Horas%"/)
  assert.doesNotMatch(filter, /name\.ilike\."%2%4%"/)
})

test('protege a sintaxe PostgREST e não amplia pesquisa vazia ou só com curingas', () => {
  const special = buildCustomerSearchFilter('A, B (C) "D"')
  assert.match(special, /name\.ilike\."%A, B \(C\) \\"D\\"%"/)
  assert.equal(buildCustomerSearchFilter('   '), null)
  const wildcardOnly = buildCustomerSearchFilter('%_*')
  assert.match(wildcardOnly, /^and\(id\.eq\..+,id\.neq\./)
  assert.match(buildCustomerSearchFilter('100% Empresa'), /^and\(id\.eq\./)
})

test('exportação e listagem compartilham os mesmos filtros normalizados', async () => {
  const searchTerm = normalizeCustomerSearchInput(' 48.622.657/0001-17 ')
  assert.equal(searchTerm, '48.622.657/0001-17')
  assert.equal(sharedPageFilter(searchTerm), buildCustomerSearchFilter(searchTerm))
  const page = await readFile(new URL('../app/clientes/page.tsx', import.meta.url), 'utf8')
  const exports = await readFile(new URL('../lib/customer-export-data.ts', import.meta.url), 'utf8')
  assert.match(page, /buildCustomerSearchFilter\(term\)/)
  assert.match(exports, /buildCustomerSearchFilter\(searchFilters\.searchTerm\)/)
  assert.match(exports, /mobile_phone/)
})
