import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as XLSX from 'xlsx'
import {
  findDuplicateAccountantRows,
  getAccountantImportColumns,
  normalizeAccountantImportRow,
  validateAccountantImportFile,
} from '../lib/accountant-import-core.mjs'
import { parseAccountantWorkbook } from '../lib/accountant-import-file.mjs'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')

test('template columns follow the base and optional accountant schema', () => {
  const base = getAccountantImportColumns({ detailsReady: false, relationshipReady: false })
  assert.deepEqual(base, ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj', 'email', 'telefone', 'observacoes', 'ativo'])
  const full = getAccountantImportColumns({ detailsReady: true, relationshipReady: true })
  assert.ok(full.includes('cep'))
  assert.ok(full.includes('tipo_relacionamento'))
})

test('normalization preserves leading zeros in documents, phone, and postal code', () => {
  const row = normalizeAccountantImportRow(
    ['individual', 'Contador Fictício', '00123456789', '11987654321', '00123-000'],
    ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj', 'telefone', 'cep'], 2,
  )
  assert.equal(row.fields.tax_id, '00123456789')
  assert.equal(row.fields.phone, '11987654321')
  assert.equal(row.fields.postal_code, '00123000')
})

test('normalization reports invalid required data without throwing', () => {
  const row = normalizeAccountantImportRow(['tipo-inválido', 'A', 'nao-e-email', 'maybe'], ['tipo_pessoa', 'nome_razao_social', 'email', 'ativo'], 7)
  assert.ok(row.errors.some(error => error.includes('Tipo de pessoa')))
  assert.ok(row.errors.some(error => error.includes('Nome/razão social')))
  assert.ok(row.errors.some(error => error.includes('E-mail')))
  assert.ok(row.errors.some(error => error.includes('Use ativo/inativo')))
  const missingCnpj = normalizeAccountantImportRow(['office', 'Escritório Fictício', ''], ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj'], 8)
  assert.ok(missingCnpj.errors.some(error => error.includes('CNPJ obrigatório')))
})

test('same document is flagged on the later file row; missing documents remain manual review', () => {
  const headers = ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj']
  const rows = [
    normalizeAccountantImportRow(['individual', 'Pessoa A', '00123456789'], headers, 2),
    normalizeAccountantImportRow(['individual', 'Pessoa B', '00123456789'], headers, 3),
    normalizeAccountantImportRow(['individual', 'Pessoa C', ''], headers, 4),
  ]
  assert.deepEqual([...findDuplicateAccountantRows(rows)], [3])
  assert.equal(rows[2].fields.tax_id, null)
})

test('rejects unsupported file extensions and oversized uploads', () => {
  assert.match(validateAccountantImportFile('dados.pdf', 100) ?? '', /XLSX, XLS ou CSV/)
  assert.match(validateAccountantImportFile('dados.csv', 6 * 1024 * 1024) ?? '', /5 MB/)
  assert.equal(validateAccountantImportFile('dados.xlsx', 1024), null)
})

test('parses a fictional XLSX row and keeps leading zeros with text-formatted identifiers', () => {
  const headers = ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj', 'telefone', 'cep']
  const sheet = XLSX.utils.aoa_to_sheet([headers, ['individual', 'Contador Fictício', '00123456789', '01123456789', '00123-000']])
  for (const column of [2, 3, 4]) sheet[XLSX.utils.encode_cell({ r: 1, c: column })].z = '@'
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Contadores')
  const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })
  const parsed = parseAccountantWorkbook(new Uint8Array(bytes), 'contadores.xlsx', headers)
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].fields.tax_id, '00123456789')
  assert.equal(parsed.rows[0].fields.phone, '01123456789')
  assert.equal(parsed.rows[0].fields.postal_code, '00123000')
})

test('parses a fictional legacy XLS row through the workbook importer', () => {
  const headers = ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj', 'telefone', 'cep']
  const sheet = XLSX.utils.aoa_to_sheet([headers, ['individual', 'Accountant Test', '00123456789', '01123456789', '00123-000']])
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Contadores')
  const bytes = XLSX.write(book, { type: 'buffer', bookType: 'biff8' })
  const parsed = parseAccountantWorkbook(new Uint8Array(bytes), 'contadores.xls', headers)
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].fields.tax_id, '00123456789')
  assert.equal(parsed.rows[0].fields.phone, '01123456789')
  assert.equal(parsed.rows[0].fields.postal_code, '00123000')
})

test('parses a fictional UTF-8 CSV row through the same headers and validation path', () => {
  const csv = '\uFEFFtipo_pessoa,nome_razao_social,cpf_cnpj,telefone,cep\r\nindividual,Contador Fictício,00123456789,01123456789,00123-000\r\n'
  const parsed = parseAccountantWorkbook(new Uint8Array(Buffer.from(csv, 'utf8')), 'contadores.csv', ['tipo_pessoa', 'nome_razao_social', 'cpf_cnpj', 'telefone', 'cep'])
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].fields.tax_id, '00123456789')
  assert.equal(parsed.rows[0].fields.phone, '01123456789')
  assert.equal(parsed.rows[0].fields.postal_code, '00123000')
})

test('rejects malformed workbook bytes and formula cells', () => {
  assert.throws(() => parseAccountantWorkbook(new Uint8Array([1, 2, 3, 4]), 'bad.xlsx', []), /cabeçalhos/)
  const sheet = XLSX.utils.aoa_to_sheet([
    ['tipo_pessoa', 'nome_razao_social'],
    ['individual', { t: 'n', f: '1+1', v: 2 }],
  ])
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Contadores')
  const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx', cellFormula: true })
  assert.throws(() => parseAccountantWorkbook(new Uint8Array(bytes), 'contadores.xlsx', ['tipo_pessoa', 'nome_razao_social']), /Remova as fórmulas/)
})

test('server import actions revalidate admin, company, document, and row limits', async () => {
  const actions = await read('../app/contadores/import-actions.ts')
  assert.equal((actions.match(/resolveAdministrativeCommercialActor\(supabase\)/g) ?? []).length, 2)
  assert.match(actions, /\.eq\('company_id', tenant\.companyId\)/)
  assert.match(actions, /parseAccountantIdentity/)
  assert.match(actions, /validCpf\(identity\.value\.taxId\).*validCnpj/)
  assert.match(actions, /inputs\.length > 50/)
  assert.match(actions, /company_id: tenant\.companyId/)
  assert.match(actions, /updateAccountantForCompany\(supabase, id, tenant\.companyId/)
})

test('template route itself requires administrator context and does not cache a private file', async () => {
  const route = await read('../app/api/contadores/modelo/route.ts')
  assert.match(route, /resolveAdministrativeCommercialActor/)
  assert.match(route, /assertAdministrativeOperation/)
  assert.match(route, /Cache-Control.*private, no-store/)
  assert.match(route, /Instruções/)
})

test('Excel parser and import workspace are loaded only after the user opens the import flow', async () => {
  const [page, launcher, workspace, modelRoute] = await Promise.all([
    read('../app/contadores/page.tsx'),
    read('../components/accountant-import-launcher.tsx'),
    read('../components/accountant-import-workspace.tsx'),
    read('../app/api/contadores/modelo/route.ts'),
  ])
  assert.match(page, /AccountantImportLauncher/)
  assert.doesNotMatch(page, /import\s*\{\s*AccountantImportWorkspace\s*\}/)
  assert.match(launcher, /dynamic\(/)
  assert.match(launcher, /import\('\.\/accountant-import-workspace'\)/)
  assert.match(launcher, /!open\s*\?/)
  assert.match(workspace, /await import\('\@\/lib\/accountant-import-file\.mjs'\)/)
  assert.doesNotMatch(workspace, /import\s*\{\s*parseAccountantWorkbook\s*\}/)
  assert.doesNotMatch(page, /fetch\(['"]\/api\/contadores\/modelo/)
  assert.match(modelRoute, /hasCompleteAccountantSchema/)
  assert.match(modelRoute, /hasAccountantRelationshipSchema/)
})

test('dashboard loads product data alongside seller setup and parallelizes independent chunks', async () => {
  const dashboard = await read('../app/page.tsx')
  assert.match(dashboard, /const \[sellerBase,sellerRulesResult,productResult\]=await Promise\.all/)
  assert.match(dashboard, /const attributionResults=await parallelMap\(attributionBatches,4/)
  assert.match(dashboard, /const saleItemResults=await parallelMap\(saleItemBatches,4/)
  assert.match(dashboard, /parallelMap<T,R>\(items:T\[\],concurrency:number,work:\(item:T,index:number\)=>PromiseLike<R>/)
  assert.match(dashboard, /applyCommercialReadScope|applyCommercialSellerScope/)
})

test('successful password login reuses the Auth-verified user rather than fetching it again', async () => {
  const login = await read('../app/login/actions.ts')
  assert.match(login, /resolveCommercialAuthorizationForVerifiedUser\(supabase, user\)/)
  assert.doesNotMatch(login, /resolveCommercialAuthorization\(supabase\)/)
})

test('tenant and commercial authorization memoization uses React request cache only', async () => {
  const [tenant, commercial] = await Promise.all([
    read('../lib/tenant/context.ts'), read('../lib/tenant/commercial-authorization.server.ts'),
  ])
  assert.match(tenant, /import \{ cache \} from 'react'/)
  assert.match(tenant, /export const resolveTenantContext = cache\(resolveTenantContextUncached\)/)
  assert.match(commercial, /const resolveCommercialAuthorizationForClient = cache\(/)
  assert.doesNotMatch(tenant + commercial, /unstable_cache|force-cache/)
})
