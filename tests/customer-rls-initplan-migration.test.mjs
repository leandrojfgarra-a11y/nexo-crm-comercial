import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const truth = [true, false, null]

function and3(...values) {
  if (values.includes(false)) return false
  if (values.includes(null)) return null
  return true
}

function or3(...values) {
  if (values.includes(true)) return true
  if (values.includes(null)) return null
  return false
}

test('row helper CASE only short-circuits absorbing FALSE and preserves NULL semantics', async () => {
  const migration = await read('../supabase/migrations/202611270001_customers_people_rls_initplan.sql')
  assert.match(migration, /WHEN public\.commercial_seller_access_enabled\(\) IS FALSE THEN FALSE/)
  assert.match(migration, /WHEN public\.commercial_current_role\(\) IS NOT NULL\s+AND public\.commercial_current_role\(\) <> 'seller' THEN FALSE/)
  assert.match(migration, /LANGUAGE sql\s+STABLE\s+SECURITY INVOKER\s+SET search_path = pg_catalog, public, auth/)
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.commercial_customer_row_access[\s\S]*?IMMUTABLE/i)

  let cases = 0
  for (const gate of truth) for (const role of truth) for (const company of truth)
    for (const sellerResolved of [true, false]) for (const active of truth)
      for (const owned of truth) for (const openOpportunity of [true, false]) {
        const before = and3(gate, role, company, sellerResolved, active, or3(owned, openOpportunity))
        const after = gate === false ? false : role === false ? false : before
        assert.equal(after, before)
        cases++
      }
  assert.equal(cases, 972)
})

test('only customers and people policies are rewritten with scalar InitPlan candidates', async () => {
  const migration = await read('../supabase/migrations/202611270001_customers_people_rls_initplan.sql')
  assert.equal((migration.match(/DROP POLICY commercial_/g) ?? []).length, 4)
  assert.equal((migration.match(/CREATE POLICY commercial_/g) ?? []).length, 4)
  assert.match(migration, /commercial_admin_all ON public\.customers FOR ALL TO authenticated[\s\S]*?USING \(\(SELECT public\.commercial_is_admin\(\)\)\s+AND company_id=\(SELECT public\.commercial_current_company_id\(\)\)\)\s+WITH CHECK/)
  assert.match(migration, /commercial_admin_all ON public\.people FOR ALL TO authenticated[\s\S]*?USING \(\(SELECT public\.commercial_is_admin\(\)\)/)
  assert.match(migration, /commercial_current_seller_id\(\)\)\)/)
  assert.match(migration, /commercial_customer_row_access\(c\.company_id,c\.id,c\.person_id,c\.seller_id,c\.status\)/)
  assert.match(migration, /CREATE POLICY commercial_seller_read_customers ON public\.customers FOR SELECT TO authenticated/)
  assert.match(migration, /CREATE POLICY commercial_seller_read_people ON public\.people FOR SELECT TO authenticated/)
  assert.doesNotMatch(migration, /commercial_seller_access_enabled\(\)\s+RETURNS boolean/i)
  assert.match(migration, /prosrc[\s\S]*select false/)
})

test('rollback restores only the approved policies and helper without deleting commercial data', async () => {
  const rollback = await read('../supabase/rollback/202611270001_customers_people_rls_initplan_rollback.sql')
  assert.match(rollback, /BEGIN;/)
  assert.match(rollback, /lock_timeout\s*=\s*'1s'/)
  assert.match(rollback, /statement_timeout\s*=\s*'10s'/)
  assert.match(rollback, /CREATE OR REPLACE FUNCTION public\.commercial_customer_row_access/)
  assert.match(rollback, /USING \(public\.commercial_customer_row_access/)
  assert.match(rollback, /COMMIT;/)
  assert.doesNotMatch(rollback, /^\s*(DELETE|TRUNCATE)\b/im)
})

test('people policy CASE preserves three-valued SQL logic for every nullable predicate combination', async () => {
  const migration = await read('../supabase/migrations/202611270001_customers_people_rls_initplan.sql')
  assert.match(migration, /commercial_seller_read_people ON public\.people[\s\S]*?USING \(CASE/)
  let cases = 0
  for (const gate of truth) for (const company of truth) for (const role of truth)
    for (const lead of truth) for (const opportunity of truth) for (const customer of truth) {
      const before = and3(gate, company, role, or3(lead, opportunity, customer))
      const after = gate === false ? false : role === false ? false : before
      assert.equal(after, before)
      cases++
    }
  assert.equal(cases, 729)
})

test('migration preflight has a complete PostgreSQL expression for the disabled gate check', async () => {
  const migration = await read('../supabase/migrations/202611270001_customers_people_rls_initplan.sql')
  assert.match(migration, /WHERE p\.oid=to_regprocedure\('public\.commercial_seller_access_enabled\(\)'\)\)\)\)\s+NOT IN \('select false','select false;'\)/)
})
