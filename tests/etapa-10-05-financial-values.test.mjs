import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const financial = await import('../lib/customer-current-financial.ts')

test('mensalidade aceita formato brasileiro, zero e valor vazio', () => {
  assert.deepEqual(financial.parseCustomerMonthlyFee('1.234,56'), { value: 1234.56 })
  assert.deepEqual(financial.parseCustomerMonthlyFee('0,00'), { value: 0 })
  assert.deepEqual(financial.parseCustomerMonthlyFee(''), { value: null })
  assert.equal(financial.parseCustomerMonthlyFee('-1,00').error, 'Informe uma mensalidade válida.')
  assert.ok(financial.parseCustomerMonthlyFee('2.000,999').error)
})

test('dia de vencimento aceita 1..31 e vazio, rejeita valores fora da faixa', () => {
  assert.deepEqual(financial.parseCustomerBillingDay('1'), { value: 1 })
  assert.deepEqual(financial.parseCustomerBillingDay('31'), { value: 31 })
  assert.deepEqual(financial.parseCustomerBillingDay(''), { value: null })
  assert.ok(financial.parseCustomerBillingDay('0').error)
  assert.ok(financial.parseCustomerBillingDay('32').error)
  assert.ok(financial.parseCustomerBillingDay('1.5').error)
})

test('migration preserva colunas históricas e só faz backfill quando cria os novos campos', async () => {
  const sql = await readFile(new URL('../supabase/migrations/202611280001_customer_current_financial_fields.sql', import.meta.url), 'utf8')
  assert.match(sql, /current_monthly_fee numeric\(14,2\)/)
  assert.match(sql, /current_billing_day smallint/)
  assert.match(sql, /IF v_added_fields THEN[\s\S]*?UPDATE public\.customers[\s\S]*?monthly_fee[\s\S]*?billing_day/)
  assert.match(sql, /v_has_monthly <> v_has_day/)
  assert.doesNotMatch(sql, /ALTER TABLE public\.customer_products/i)
})

test('salvamento usa validação server-side e bloqueia envio antes da migration', async () => {
  const action = await readFile(new URL('../app/clientes/actions.ts', import.meta.url), 'utf8')
  assert.match(action, /hasCurrentCustomerFinancialSchema/)
  assert.match(action, /parseCustomerMonthlyFee\(monthlyFeeInput\)/)
  assert.match(action, /parseCustomerBillingDay\(billingDayInput\)/)
  assert.match(action, /nenhum valor foi gravado/i)
})

test('edição e ficha distinguem campos atuais das referências históricas', async () => {
  const [form, detail] = await Promise.all([
    readFile(new URL('../components/customer-form.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/clientes/[id]/page.tsx', import.meta.url), 'utf8'),
  ])
  assert.match(form, /name="current_monthly_fee"/)
  assert.match(form, /name="current_billing_day"/)
  assert.match(form, /disabled={!currentFinancialSchemaReady}/)
  assert.match(detail, /Mensalidade total atual/)
  assert.match(detail, /Mensalidade de referência histórica/)
  assert.match(detail, /customer\.current_monthly_fee/)
  assert.match(detail, /customer\.monthly_fee/)
})

test('aba Relacionamento Comercial lista itens ativos do catálogo sem fixar Ordem de Serviço', async () => {
  const form = await readFile(new URL('../components/customer-form.tsx', import.meta.url), 'utf8')
  assert.match(form, /products\.filter\(product => product\.active\)/)
  assert.match(form, /Produtos e servi/)
  assert.doesNotMatch(form, /Ordem de Serviço/)
})

test('exclusão em lote permanece limitada a RPC segura, itens inativos e sem DELETE direto', async () => {
  const [action, catalog, diagnostic] = await Promise.all([
    readFile(new URL('../app/produtos/actions.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/product-catalog.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../ETAPA_10_05_DIAGNOSTICO_PRODUTOS_INATIVOS.sql', import.meta.url), 'utf8'),
  ])
  assert.match(action, /deleteInactiveProducts/)
  assert.match(action, /\.eq\('active', false\)/)
  assert.match(action, /rpc\('delete_product_if_unlinked'/)
  assert.match(catalog, /window\.confirm/)
  assert.match(catalog, /selectedInactiveIds/)
  assert.match(diagnostic, /BEGIN READ ONLY/)
  assert.match(diagnostic, /ROLLBACK;/)
  assert.doesNotMatch(action.slice(action.indexOf('export async function deleteInactiveProducts')), /\.from\('products'\)\.delete\(/)
})

test('diagnóstico de produtos usa somente leitura e respeita os relacionamentos reais de itens de propostas', async () => {
  const sql = await readFile(new URL('../ETAPA_10_05_DIAGNOSTICO_PRODUTOS_INATIVOS.sql', import.meta.url), 'utf8')
  const runner = await readFile(new URL('../ETAPA_10_05_EXECUTAR_DIAGNOSTICO_PRODUTOS.ps1', import.meta.url), 'utf8')
  assert.match(sql, /BEGIN READ ONLY/)
  assert.match(sql, /ROLLBACK\s*;/)
  assert.match(sql, /table_name='customers'/)
  assert.doesNotMatch(sql, /pi\.proposal_id/)
  assert.match(sql, /public\.proposal_items r WHERE r\.product_id=p\.id AND r\.company_id/)
  assert.match(runner, /PGSSLMODE', 'verify-full'/)
  assert.match(runner, /ExpectedSqlSha256/)
})

test('proteção de exclusão exige produto inativo dentro do banco e tem rollback explícito', async () => {
  const migration = await readFile(new URL('../supabase/migrations/202611280002_products_delete_only_inactive.sql', import.meta.url), 'utf8')
  const rollback = await readFile(new URL('../supabase/rollback/202611280002_products_delete_only_inactive_rollback.sql', import.meta.url), 'utf8')
  const action = await readFile(new URL('../app/produtos/actions.ts', import.meta.url), 'utf8')
  assert.match(migration, /BEFORE DELETE ON public\.products/)
  assert.match(migration, /OLD\.active IS DISTINCT FROM false/)
  assert.match(migration, /delete_product_if_unlinked\(uuid\)/)
  assert.match(action, /\.eq\('active', false\)\.in\('id', ids\)/)
  assert.match(rollback, /DROP TRIGGER products_delete_inactive_only/)
  assert.doesNotMatch(rollback, /CASCADE|DELETE\s+FROM/i)
})

test('executor preparado é allowlisted, TLS verify-full, hash-pinned e exige backup antes da confirmação', async () => {
  const runner = await readFile(new URL('../ETAPA_10_06A_APLICAR_MIGRATION_VALIDADA.ps1', import.meta.url), 'utf8')
  assert.match(runner, /qyqzkqgmutoajoxdxzlw/)
  assert.match(runner, /PGSSLMODE='verify-full'/)
  assert.match(runner, /Expected|\.Hash=/)
  assert.match(runner, /\$PgDump -W -Fc/)
  assert.match(runner, /pg_restore --list/)
  assert.ok(runner.indexOf('pg_restore --list') < runner.indexOf('APLICAR $MigrationName NO PROJETO'))
  assert.match(runner, /ON_ERROR_STOP=1/)
  assert.match(runner, /commercial_seller_access_enabled\(\) IS FALSE/)
  assert.match(runner, /finally/)
})
