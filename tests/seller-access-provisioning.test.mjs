import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolveSellerAccessState } from '../lib/sellers/access-state.ts'

const source = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

const base = {
  sellerCompanyId: 'company-a', sellerActive: true, userId: 'user-a',
  membership: { companyId: 'company-a', role: 'seller', active: true }, lookupAvailable: true,
}

test('access status distinguishes unlinked, active, revoked, incomplete, conflicting and inactive seller records', () => {
  assert.equal(resolveSellerAccessState({ ...base, userId: null, membership: null }), 'unlinked')
  assert.equal(resolveSellerAccessState(base), 'active')
  assert.equal(resolveSellerAccessState({ ...base, membership: { ...base.membership, active: false } }), 'revoked')
  assert.equal(resolveSellerAccessState({ ...base, membership: null }), 'incomplete')
  assert.equal(resolveSellerAccessState({ ...base, membership: { ...base.membership, role: 'admin' } }), 'conflict')
  assert.equal(resolveSellerAccessState({ ...base, membership: { ...base.membership, companyId: 'company-b' } }), 'conflict')
  assert.equal(resolveSellerAccessState({ ...base, sellerActive: false }), 'blocked_inactive_seller')
  assert.equal(resolveSellerAccessState({ ...base, lookupAvailable: false }), 'unknown')
})

test('seller Server Actions separate profile saves from access provisioning and validate Auth candidates', async () => {
  const actions = await source('app/vendedores/actions.ts')
  const save = actions.match(/export async function saveSeller\([\s\S]*?\n\}/)?.[0] ?? ''
  const search = actions.match(/export async function searchInternalAuthUsers\([\s\S]*?\n\}/)?.[0] ?? ''
  const invite = actions.match(/export async function inviteSellerAccess\([\s\S]*?\n\}/)?.[0] ?? ''
  const link = actions.match(/export async function linkExistingSellerAccess\([\s\S]*?\n\}/)?.[0] ?? ''
  const revoke = actions.match(/export async function revokeSellerAccess\([\s\S]*?\n\}/)?.[0] ?? ''
  assert.match(save, /userId[\s\S]*Vínculos de acesso/)
  assert.doesNotMatch(save, /user_id:\s*userId/)
  assert.match(search, /crm_company_members/)
  assert.match(search, /app_metadata\?\.crm_admin === true/)
  assert.match(invite, /inviteUserByEmail/)
  assert.match(invite, /seller\.active.*seller_type !== 'internal'/)
  assert.match(invite, /seller\.user_id/)
  assert.match(invite, /validAccessEmail/)
  assert.match(invite, /Convite enviado, mas o vínculo não foi concluído/)
  assert.match(actions, /commercial_admin_provision_seller_access/)
  assert.doesNotMatch(invite, /app_metadata\s*:/)
  assert.doesNotMatch(actions, /deleteUser\(/)
  assert.match(link, /searchInternalAuthUsers/)
  assert.match(link, /isUuid\(userId\)/)
  assert.match(link, /app_metadata\?\.crm_admin === true/)
  assert.match(link, /seller\.user_id && seller\.user_id !== userId/)
  assert.match(revoke, /commercial_admin_revoke_seller_access/)
  assert.match(actions, /createTenantClient\(\)/)
})

test('seller access UI exposes separate account controls and preserves commercial profile fields', async () => {
  const [component, page] = await Promise.all([
    source('components/seller-catalog.tsx'), source('app/vendedores/page.tsx'),
  ])
  assert.match(component, /Acesso ao sistema/)
  assert.match(component, /E-mail de acesso/)
  assert.match(component, /Perfil:<\/span> Vendedor/)
  assert.match(component, /Empresa atual/)
  assert.match(component, /Situação do acesso/)
  assert.match(component, /Enviar convite/)
  assert.match(component, /Vincular e conceder perfil Vendedor/)
  assert.match(component, /Revogar acesso/)
  assert.doesNotMatch(component, /name="userId" type="hidden"/)
  assert.match(component, /monthlyCommissionPercent/)
  assert.match(page, /resolveSellerAccessState/)
})

test('provisioning migration atomically protects company, role, claim, link, revocation and closed gate', async () => {
  const [migration, rollback, identity] = await Promise.all([
    source('supabase/migrations/202611250002_commercial_seller_access_provisioning.sql'),
    source('supabase/rollback/202611250002_commercial_seller_access_provisioning_rollback.sql'),
    source('supabase/migrations/202611240001_commercial_identity_foundation.sql'),
  ])
  assert.match(migration, /^begin;/i)
  assert.match(migration, /commercial_seller_access_enabled\(\) is distinct from false/i)
  assert.match(migration, /commercial_admin_provision_seller_access/)
  assert.match(migration, /commercial_admin_revoke_seller_access/)
  assert.match(migration, /security definer[\s\S]*set search_path=pg_catalog,public,auth/i)
  assert.match(migration, /commercial_is_admin\(\)/)
  assert.match(migration, /commercial_current_company_id\(\)/)
  assert.match(migration, /role='seller'/)
  assert.match(migration, /raw_app_meta_data->>'crm_admin'='true'/)
  assert.match(migration, /seller_type is distinct from 'internal'/)
  assert.match(migration, /v_auth_admin then raise exception/)
  assert.match(migration, /already linked to another seller/)
  assert.match(migration, /incompatible company membership or role/)
  assert.match(migration, /for update/)
  assert.match(migration, /insert into public\.crm_company_members/)
  assert.match(migration, /update public\.sellers set user_id=p_user_id/)
  assert.match(migration, /update public\.crm_company_members set active=false/)
  assert.doesNotMatch(migration, /delete from public\.(sellers|crm_company_members)/i)
  assert.match(migration, /from public,anon/)
  assert.match(migration, /to authenticated/)
  assert.match(migration, /commit;\s*$/i)
  assert.doesNotMatch(migration, /crm_admin\s*[:=]\s*true/i)
  assert.doesNotMatch(migration, /delete from|deleteUser|alter function public\.commercial_seller_access_enabled/i)
  assert.match(rollback, /drop function public\.commercial_admin_provision_seller_access/)
  assert.match(rollback, /drop function public\.commercial_admin_revoke_seller_access/)
  assert.doesNotMatch(rollback, /delete from public\.(sellers|crm_company_members)/i)
  assert.match(identity, /as \$\$ select false \$\$/i)
})
