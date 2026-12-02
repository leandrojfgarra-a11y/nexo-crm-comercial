import test from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import { CONTACT_IMPORT_LIMITS, buildContactCsv, buildVcard, detectContactColumns, normalizeImportMatchValues, parseContactImport, spreadsheetSafeText } from '../lib/contacts/import-export.mjs'
import { readFile } from 'node:fs/promises'

XLSX.set_cptable(await import('xlsx/dist/cpexcel.full.mjs'))

async function workbookBytes(matrix, sheetName = 'Contatos', type = 'xlsx') {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), sheetName)
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: type }))
}

test('importa CSV com cabeçalhos em português, acentos e telefones com zero à esquerda', async () => {
  const csv = '\uFEFFNome do contato,Telefone principal,E-mail principal,Empresa\r\n"João da Silva","0011987654321",joao@example.test,"Café Nexo"'
  const parsed = await parseContactImport(new TextEncoder().encode(csv), 'agenda.csv')
  assert.equal(parsed.rows[0].fields.displayName, 'João da Silva')
  assert.equal(parsed.rows[0].fields.methods[0].value, 'joao@example.test')
  assert.equal(parsed.rows[0].fields.methods[1].value, '0011987654321')
  assert.equal(parsed.rows[0].fields.organizationName, 'Café Nexo')
})

test('reconhece Google Contacts CSV em inglês com canais múltiplos', async () => {
  const csv = 'Name,Organization 1 - Name,E-mail 1 - Type,E-mail 1 - Value,E-mail 2 - Type,E-mail 2 - Value,Phone 1 - Type,Phone 1 - Value,Phone 2 - Type,Phone 2 - Value,Labels\n"Maria Lopes",Acme,Work,maria@acme.test,Home,maria2@acme.test,Mobile,"00115551234567",Work,1133334444,Clientes'
  const parsed = await parseContactImport(new TextEncoder().encode(csv), 'google.csv')
  const fields = parsed.rows[0].fields
  assert.equal(fields.displayName, 'Maria Lopes')
  assert.equal(fields.organizationName, 'Acme')
  assert.deepEqual(fields.methods.filter(item => item.kind === 'email').map(item => item.value), ['maria@acme.test','maria2@acme.test'])
  assert.deepEqual(fields.methods.filter(item => item.kind === 'phone').map(item => item.value), ['00115551234567','1133334444'])
  assert.deepEqual(fields.tags, ['Clientes'])
})

test('detecta colunas e aceita mapeamento manual', async () => {
  const bytes = await workbookBytes([['Column A','Column B'],['Renata','renata@example.test']])
  const parsed = await parseContactImport(bytes, 'custom.xlsx', { displayName: 0, email: 1 })
  assert.equal(parsed.rows[0].fields.displayName, 'Renata')
  assert.equal(parsed.rows[0].fields.methods[0].value, 'renata@example.test')
  const multi = await parseContactImport(await workbookBytes([['Contato','E-mail A','E-mail B','Fone A','Fone B'],['Rui','rui@a.test','rui@b.test','00115551234567','00115557654321']]), 'channels.xlsx', { displayName:0, emails:[1,2], phones:[3,4] })
  assert.equal(multi.rows[0].fields.methods.length, 4)
  assert.equal(detectContactColumns(['Name','Email 1 - Value','Phone 2 - Value']).displayName, 0)
})

test('CSV de instruções localiza o cabeçalho e rejeita conteúdo que não corresponde à extensão', async () => {
  const template = '# Modelo de contatos\r\n# Telefones como texto\r\nNome do contato,Telefone principal\r\n"Bia","00115551234567"'
  const parsed = await parseContactImport(new TextEncoder().encode(template), 'modelo.csv')
  assert.equal(parsed.rows[0].fields.displayName, 'Bia')
  await assert.rejects(parseContactImport(new TextEncoder().encode('texto sem arquivo excel'), 'falso.xlsx'), /não corresponde/)
})

test('lê Excel XLSX e XLS e preserva valores formatados como texto', async () => {
  for (const ext of ['xlsx','xls']) {
    const parsed = await parseContactImport(await workbookBytes([['Nome','Telefone'],['Lia','0001234567']], 'Agenda', ext), `agenda.${ext}`)
    assert.equal(parsed.rows[0].fields.methods[0].value, '0001234567')
  }
})

test('lê vCard com múltiplos canais e linhas dobradas', async () => {
  const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana da \r\n Costa\r\nORG:Empresa Exemplo\r\nEMAIL:ana@example.test\r\nEMAIL:ana.alt@example.test\r\nTEL:0011999999999\r\nNOTE:Observação \r\n longa\r\nEND:VCARD\r\n'
  const parsed = await parseContactImport(new TextEncoder().encode(vcf), 'agenda.vcf')
  assert.equal(parsed.rows[0].fields.displayName, 'Ana da Costa')
  assert.equal(parsed.rows[0].fields.methods.length, 3)
  assert.equal(parsed.rows[0].fields.methods.find(item=>item.kind==='phone').value, '0011999999999')
  assert.match(parsed.rows[0].fields.notes, /Observação longa/)
})

test('lê campos vCard 2.1 em quoted-printable UTF-8', async () => {
  const vcf = 'BEGIN:VCARD\r\nVERSION:2.1\r\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jo=C3=A3o Teste\r\nEMAIL:joao@example.test\r\nEND:VCARD'
  const parsed = await parseContactImport(new TextEncoder().encode(vcf), 'legacy.vcf')
  assert.equal(parsed.rows[0].fields.displayName, 'João Teste')
})

test('rejeita fórmulas em planilhas, extensão incompatível e arquivo acima do limite', async () => {
  const formulaBook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([['Nome'],['Contato']]); sheet.A2 = { t:'n', f:'1+1', v:2 }
  XLSX.utils.book_append_sheet(formulaBook, sheet, 'Contatos')
  const formulaBytes = new Uint8Array(XLSX.write(formulaBook, { type:'array', bookType:'xlsx' }))
  await assert.rejects(parseContactImport(formulaBytes, 'formula.xlsx'), /fórmulas/)
  await assert.rejects(parseContactImport(new Uint8Array([1]), 'arquivo.exe'), /Formato não suportado/)
  await assert.rejects(parseContactImport(new Uint8Array(CONTACT_IMPORT_LIMITS.bytes + 1), 'grande.csv'), /5 MB/)
})

test('normaliza chaves de duplicidade sem mesclar nomes automaticamente', () => {
  const matches = normalizeImportMatchValues({ methods: [{ kind:'email', value:' ANA@EXEMPLO.TEST ' }, { kind:'phone',value:'+55 (11) 99999-1111' }] })
  assert.deepEqual(matches, { emails:['ana@exemplo.test'], phones:['5511999991111'] })
})

test('exportações protegem planilhas contra fórmulas e preservam VCF UTF-8', () => {
  assert.equal(spreadsheetSafeText('  =HYPERLINK("x")'), `'  =HYPERLINK("x")`)
  const csv = buildContactCsv([['=1+1','0011','ação'] ], ['Nome','Telefone','Notas'])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.match(csv, /"'=1\+1","0011","ação"/)
  assert.match(buildVcard({ name:'João; Teste', emails:['a@example.test'], phones:['0011'] }), /FN:João\\; Teste/)
})

test('rota importa com tenant, RPC idempotente, lotes e sem chamada People API', async () => {
  const route = await readFile(new URL('../app/api/contacts/import/route.ts', import.meta.url), 'utf8')
  const migration = await readFile(new URL('../supabase/migrations/202611300002_contacts_module.sql', import.meta.url), 'utf8')
  const rollback = await readFile(new URL('../supabase/migrations/rollback_202611300002_contacts_module.sql', import.meta.url), 'utf8')
  assert.match(route, /requireTenantContext/)
  assert.match(route, /import_crm_contact_row/)
  assert.match(route, /contacts\.import-row failed', \{ code: rpc\.error\.code \}/)
  assert.doesNotMatch(route, /people\.connections|otherContacts\.list|googleapis\.com/)
  assert.match(migration, /primary key\(company_id,user_id,run_id,row_number\)/)
  assert.match(migration, /import operation payload mismatch/)
  assert.match(migration, /values\(v_company,v_user,p_category_id,[\s\S]*?'private','import'/)
  const importFunction = migration.slice(migration.indexOf('create or replace function public.import_crm_contact_row'))
  assert.match(migration, /alter table public\.crm_contact_import_rows enable row level security/)
  assert.doesNotMatch(importFunction, /delete from public\.(crm_contact_links|google_contact_mappings|crm_contact_tag_links|crm_contact_methods)/i)
  assert.doesNotMatch(importFunction, /google_contact_sync_queue/)
  assert.match(rollback, /drop function if exists public.import_crm_contact_row/)
  assert.match(rollback, /drop table if exists public.crm_contact_import_rows/)
})

test('exportação é privada, limitada, sem campos internos e aplica escopo autorizado', async () => {
  const route = await readFile(new URL('../app/api/contacts/export/route.ts', import.meta.url), 'utf8')
  const wizard = await readFile(new URL('../components/contacts-import-export.tsx', import.meta.url), 'utf8')
  const parser = await readFile(new URL('../lib/contacts/import-export.mjs', import.meta.url), 'utf8')
  assert.match(route, /requireTenantContext/)
  assert.match(route, /private, no-store/)
  assert.match(route, /range\(0, 4999\)/)
  assert.match(route, /scope === 'selected'/)
  assert.match(route, /E-mail \$\{i\+1\} - Value/)
  assert.match(wizard, /action: 'preview'/)
  assert.match(wizard, /crypto\.randomUUID\(\)/)
  assert.match(parser, /await import\('xlsx'\)/)
  assert.doesNotMatch(parser.split('export async function parseContactImport')[0], /from ['"]xlsx['"]/)
  assert.doesNotMatch(route, /access_token|refresh_token|google_subject|contact_id,company_id/)
})
