'use server'

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createTenantClient } from '@/lib/tenant/authorized-client'
import { createAuthAdminClient } from '@/lib/supabase/admin-auth'
import { getAuthCallbackUrl } from '@/lib/auth/callback-url'
import { hasSellerCommercialSchema, hasSellerInstallationGoalSchema } from '@/lib/seller-schema'
import { isUuid } from '@/lib/sales-funnel'

export type SellerActionResult = { ok: boolean; message: string }
export type AuthUserOption = { id: string; name: string; email: string | null }
export type SellerInput = {
  id?: string; name: string; sellerType: 'internal'|'external'
  email: string; phone: string; installationCommissionPercent: string; monthlyCommissionPercent: string
  monthlyCommissionMode: 'none'|'single'|'recurring'; monthlyCommissionCompetencies: string; monthlyInstallationGoalCount: string; active: boolean
}
const fail = (message: string): SellerActionResult => ({ ok: false, message })
export async function searchInternalAuthUsers(query: string, currentSellerId = ''): Promise<{ok:boolean; users:AuthUserOption[]; message?:string}> {
  const context = await getContext()
  if ('error' in context) return { ok:false, users:[], message:context.error.message }
  if (typeof query !== 'string' || query.length > 120 || (currentSellerId && !isUuid(currentSellerId)))
    return { ok:false, users:[], message:'Parâmetros de pesquisa inválidos.' }
  const { data, error } = await context.supabase.rpc('search_crm_auth_users', {
    p_search: query.trim(), p_current_seller_id: currentSellerId || null, p_include_user_id: null,
  })
  if (error) return { ok:false, users:[], message:`Não foi possível pesquisar usuários: ${error.message}` }
  const rows = (data ?? []) as {user_id:string; display_name:string; email:string|null}[]
  if (!rows.length) return {ok:true, users:[]}
  try {
    const admin = createAuthAdminClient()
    const ids = rows.map(row => row.user_id)
    const { data: memberships, error: membershipError } = await admin.from('crm_company_members')
      .select('user_id,company_id,role,active').in('user_id', ids)
    if (membershipError) return {ok:false, users:[], message:'Não foi possível validar memberships das contas encontradas.'}
    const membershipUserIds = new Set((memberships ?? []).map(row => row.user_id))
    const users = (await Promise.all(rows.map(async row => {
      if (membershipUserIds.has(row.user_id)) return null
      const { data: authResult, error: authLookupError } = await admin.auth.admin.getUserById(row.user_id)
      const user = authLookupError ? null : authResult?.user
      if (!user || user.app_metadata?.crm_admin === true) return null
      return {id:row.user_id,name:row.display_name,email:row.email}
    }))).filter((user): user is AuthUserOption => Boolean(user))
    return {ok:true, users}
  } catch {
    return {ok:false, users:[], message:'A infraestrutura administrativa de Auth não está disponível para validar as contas.'}
  }
}
type SellerContext = { supabase: SupabaseClient; companyId: string } | { error: SellerActionResult }

async function getContext(): Promise<SellerContext> {
  let supabase: SupabaseClient
  let companyId: string
  try {
    const context = await createTenantClient()
    supabase = context.supabase
    companyId = context.tenant.companyId
  } catch {
    return { error: fail('Sessão ou vínculo da empresa inválido. Entre novamente para continuar.') }
  }
  if (!(await hasSellerCommercialSchema(supabase))) return { error: fail('Aguarda a migration 202610310007 do cadastro de vendedores. Nenhuma gravação foi feita.') }
  return { supabase, companyId }
}

function parsePercent(value: string) {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return undefined
  const percent = Number(normalized)
  return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : undefined
}

export async function saveSeller(input: SellerInput): Promise<SellerActionResult> {
  const context = await getContext()
  if ('error' in context) return context.error
  const stringFields = ['name','email','phone','installationCommissionPercent','monthlyCommissionPercent','monthlyCommissionCompetencies','monthlyInstallationGoalCount']
  if (!input || typeof input !== 'object' || !stringFields.every(key => typeof (input as Record<string, unknown>)[key] === 'string') || typeof input.active !== 'boolean') return fail('Revise os dados do vendedor.')
  if (typeof (input as unknown as Record<string, unknown>).userId === 'string' && (input as unknown as Record<string, unknown>).userId !== '')
    return fail('Vínculos de acesso são gerenciados na seção Acesso ao sistema.')
  if (input.id && !isUuid(input.id)) return fail('Identificador do vendedor inválido.')
  const name = input.name.trim(), email = input.email.trim(), phone = input.phone.trim()
  if (name.length < 2 || name.length > 180) return fail('O nome deve ter entre 2 e 180 caracteres.')
  if (!['internal','external'].includes(input.sellerType)) return fail('Selecione vendedor interno ou externo.')
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return fail('Informe um e-mail válido.')
  if (phone.length > 40) return fail('O telefone deve ter até 40 caracteres.')
  const installationPercent = parsePercent(input.installationCommissionPercent)
  const monthlyPercent = input.monthlyCommissionMode === 'none' ? 0 : parsePercent(input.monthlyCommissionPercent)
  if (installationPercent === undefined || monthlyPercent === undefined) return fail('Os percentuais de comissão devem estar entre 0% e 100%, com até duas casas decimais.')
  if (!['none','single','recurring'].includes(input.monthlyCommissionMode)) return fail('Selecione sem comissão, comissão única ou recorrente.')
  let competencies: number | null = null
  if (input.monthlyCommissionMode === 'recurring') {
    if (!/^\d+$/.test(input.monthlyCommissionCompetencies)) return fail('Informe a quantidade de competências da comissão recorrente.')
    competencies = Number(input.monthlyCommissionCompetencies)
    if (!Number.isInteger(competencies) || competencies < 1 || competencies > 120) return fail('A quantidade deve estar entre 1 e 120 competências.')
  }
  if (input.id && input.sellerType === 'external') {
    const { data: currentSeller, error: currentSellerError } = await context.supabase.from('sellers')
      .select('user_id').eq('id', input.id).eq('company_id', context.companyId).maybeSingle()
    if (currentSellerError) return fail('Não foi possível verificar o vínculo de acesso do vendedor.')
    if (currentSeller?.user_id) return fail('Vendedor com identidade Auth vinculada não pode ser convertido em externo. Revogue o acesso e preserve o vínculo histórico.')
  }
  const goalSchemaReady = await hasSellerInstallationGoalSchema(context.supabase)
  let installationGoalCount = 0
  if (goalSchemaReady) {
    if (!/^\d{1,7}$/.test(input.monthlyInstallationGoalCount) || !Number.isSafeInteger(Number(input.monthlyInstallationGoalCount)) || Number(input.monthlyInstallationGoalCount) > 1_000_000)
      return fail('A meta mensal deve ser uma quantidade inteira entre 0 e 1.000.000.')
    installationGoalCount = Number(input.monthlyInstallationGoalCount)
  }
  const payload: Record<string, unknown> = {
    name, seller_type: input.sellerType, email: email || null, phone: phone || null,
    installation_commission_percent: installationPercent, monthly_commission_percent: monthlyPercent,
    monthly_commission_mode: input.monthlyCommissionMode, monthly_commission_competencies: competencies,
    active: input.active,
  }
  if (goalSchemaReady) payload.monthly_installation_goal_count = installationGoalCount
  const result = input.id
    ? await context.supabase.from('sellers').update(payload).eq('company_id', context.companyId).eq('id', input.id).select('id').maybeSingle()
    : await context.supabase.from('sellers').insert({ ...payload, company_id: context.companyId }).select('id').maybeSingle()
  if (result.error) return fail(result.error.code === '23505' ? 'Este usuário já está vinculado a outro vendedor.' : `Não foi possível salvar o vendedor: ${result.error.message}`)
  if (!result.data) return fail('Vendedor não encontrado ou sem permissão para alteração.')
  revalidatePath('/vendedores'); revalidatePath('/funil'); revalidatePath('/leads'); revalidatePath('/clientes')
  revalidatePath('/comissoes')
  return { ok: true, message: input.id ? 'Vendedor atualizado.' : 'Vendedor cadastrado.' }
}

type SellerAccessRow = {
  id: string; name: string; company_id: string; user_id: string | null; email: string | null
  active: boolean; seller_type: string | null
}
type SellerAccessLookup = { seller: SellerAccessRow } | { error: SellerActionResult }

async function getSellerForAccess(
  context: Extract<SellerContext, { supabase: SupabaseClient }>, sellerId: string,
): Promise<SellerAccessLookup> {
  if (!isUuid(sellerId)) return { error: fail('Identificador do vendedor inválido.') }
  const { data, error } = await context.supabase.from('sellers')
    .select('id,name,company_id,user_id,email,active,seller_type')
    .eq('id', sellerId).eq('company_id', context.companyId).maybeSingle()
  if (error || !data) return { error: fail('Vendedor não encontrado na empresa atual.') }
  return { seller: data as SellerAccessRow }
}

function validAccessEmail(value: string) {
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

async function provisionSellerMembership(
  context: Extract<SellerContext, { supabase: SupabaseClient }>, sellerId: string, userId: string,
): Promise<SellerActionResult> {
  const { data, error } = await context.supabase.rpc('commercial_admin_provision_seller_access', {
    p_seller_id: sellerId, p_user_id: userId,
  })
  if (error || data !== true) {
    const detail = error?.code ? ` (${error.code})` : ''
    return fail(`Acesso não concluído${detail}. O usuário Auth e o cadastro comercial foram preservados; revise a migration de provisionamento e tente novamente.`)
  }
  revalidatePath('/vendedores'); revalidatePath('/usuarios')
  return { ok: true, message: 'Vínculo de acesso seller concluído. O gate comercial continua controlando a entrada nos módulos.' }
}

export async function getSellerAccessSummary(sellerId: string) {
  const context = await getContext()
  if ('error' in context) return { ok: false as const, message: context.error.message }
  const lookup = await getSellerForAccess(context, sellerId)
  if ('error' in lookup) return { ok: false as const, message: lookup.error.message }
  const seller = lookup.seller
  if (!seller.user_id) return {
    ok: true as const, userId: null, email: null, displayName: null, emailConfirmed: false,
    membershipRole: null, membershipActive: false,
  }
  try {
    const admin = createAuthAdminClient()
    const [{ data: authResult, error: authError }, { data: membership, error: membershipError }] = await Promise.all([
      admin.auth.admin.getUserById(seller.user_id),
      admin.from('crm_company_members').select('company_id,role,active')
        .eq('user_id', seller.user_id).eq('company_id', context.companyId).maybeSingle(),
    ])
    if (membershipError) return { ok: false as const, message: 'Não foi possível carregar o estado do membership.' }
    const authUser = authError ? null : authResult?.user ?? null
    return {
      ok: true as const, userId: seller.user_id, email: authUser?.email ?? null,
      displayName: String(authUser?.user_metadata?.full_name ?? authUser?.user_metadata?.name ?? 'Usuário vinculado'),
      emailConfirmed: Boolean(authUser?.email_confirmed_at), membershipRole: membership?.role ?? null,
      membershipActive: membership?.active ?? false,
    }
  } catch {
    return { ok: false as const, message: 'A infraestrutura administrativa de Auth não está disponível.' }
  }
}

export async function inviteSellerAccess(sellerId: string, rawEmail: string): Promise<SellerActionResult> {
  const context = await getContext()
  if ('error' in context) return context.error
  const lookup = await getSellerForAccess(context, sellerId)
  if ('error' in lookup) return lookup.error
  const seller = lookup.seller
  const email = typeof rawEmail === 'string' ? validAccessEmail(rawEmail) : null
  if (!email) return fail('Informe um e-mail válido para o acesso.')
  if (!seller.active || seller.seller_type !== 'internal') return fail('Somente vendedores internos ativos podem receber acesso.')
  if (seller.user_id) return fail('Este vendedor já tem um usuário associado. Use a ação de acesso existente.')

  const eligibility = await searchInternalAuthUsers(email, seller.id)
  if (!eligibility.ok) return fail(eligibility.message ?? 'Não foi possível validar o e-mail antes do convite.')
  if (eligibility.users.some(user => user.email?.toLowerCase() === email)) {
    return fail('Já existe uma conta elegível com este e-mail. Pesquise e vincule a conta existente.')
  }

  let authAdmin
  try { authAdmin = createAuthAdminClient() }
  catch { return fail('A chave administrativa de Auth não está configurada no servidor.') }
  let redirectTo: string
  try { redirectTo = getAuthCallbackUrl() }
  catch { return fail('A URL segura de primeiro acesso não está configurada corretamente.') }
  const { data, error } = await authAdmin.auth.admin.inviteUserByEmail(email, {
    data: { full_name: seller.name },
    redirectTo,
  })
  if (error || !data.user) return fail('Convite não enviado. O e-mail pode já existir ou o serviço de e-mail pode estar indisponível; pesquise uma conta elegível antes de repetir.')
  if (data.user.app_metadata?.crm_admin === true) {
    return fail('A conta Auth possui claim administrativa incompatível. Nenhum acesso seller foi concedido; o usuário não foi excluído.')
  }
  const result = await provisionSellerMembership(context, seller.id, data.user.id)
  if (!result.ok) return fail(`Convite enviado, mas o vínculo não foi concluído. Pesquise o usuário e tente vinculá-lo novamente. ${result.message}`)
  return { ok: true, message: `Convite enviado para ${email}. O gate comercial continua fechado.` }
}

export async function linkExistingSellerAccess(sellerId: string, userId: string): Promise<SellerActionResult> {
  const context = await getContext()
  if ('error' in context) return context.error
  if (!isUuid(userId)) return fail('Identificador de usuário inválido.')
  const lookup = await getSellerForAccess(context, sellerId)
  if ('error' in lookup) return lookup.error
  const seller = lookup.seller
  if (!seller.active || seller.seller_type !== 'internal') return fail('Somente vendedores internos ativos podem receber acesso.')
  if (seller.user_id && seller.user_id !== userId) return fail('Este vendedor já está associado a outro usuário; o vínculo histórico não será transferido.')

  if (seller.user_id !== userId) {
    let authAdmin
    try { authAdmin = createAuthAdminClient() }
    catch { return fail('A chave administrativa de Auth não está configurada no servidor.') }
    const { data: authResult, error: authError } = await authAdmin.auth.admin.getUserById(userId)
    const authUser = authResult?.user
    if (authError || !authUser) return fail('Usuário Auth não encontrado.')
    if (authUser.app_metadata?.crm_admin === true) return fail('Usuários com privilégio administrativo não podem ser convertidos em vendedores.')
    const eligibility = await searchInternalAuthUsers(authUser.email ?? '', seller.id)
    if (!eligibility.ok) return fail(eligibility.message ?? 'Não foi possível validar a elegibilidade do usuário.')
    const eligible = eligibility.users.some(row => row.id === userId && row.email?.toLowerCase() === authUser.email?.toLowerCase())
    if (!eligible) return fail('Usuário vinculado a outra empresa, inativo, administrativo ou já associado a outro vendedor.')
  } else {
    let authAdmin
    try { authAdmin = createAuthAdminClient() }
    catch { return fail('A chave administrativa de Auth não está configurada no servidor.') }
    const { data: authResult, error } = await authAdmin.auth.admin.getUserById(userId)
    if (error || !authResult.user || authResult.user.app_metadata?.crm_admin === true) {
      return fail('A identidade Auth associada não é válida para acesso seller.')
    }
  }
  return provisionSellerMembership(context, seller.id, userId)
}

export async function revokeSellerAccess(sellerId: string): Promise<SellerActionResult> {
  const context = await getContext()
  if ('error' in context) return context.error
  const lookup = await getSellerForAccess(context, sellerId)
  if ('error' in lookup) return lookup.error
  const { data, error } = await context.supabase.rpc('commercial_admin_revoke_seller_access', { p_seller_id: sellerId })
  if (error || data !== true) return fail(`Acesso não revogado. O cadastro comercial foi preservado. ${error?.code ?? ''}`.trim())
  revalidatePath('/vendedores')
  return { ok: true, message: 'Acesso revogado. O usuário e todo o histórico comercial foram preservados.' }
}

export async function setSellerActive(id: string, currentActive: boolean): Promise<SellerActionResult> {
  const context = await getContext()
  if ('error' in context) return context.error
  if (!isUuid(id) || typeof currentActive !== 'boolean') return fail('Vendedor inválido.')
  const { data, error } = await context.supabase.from('sellers').update({ active: !currentActive }).eq('company_id', context.companyId).eq('id', id).eq('active', currentActive).select('id').maybeSingle()
  if (error) return fail(`Não foi possível alterar o status: ${error.message}`)
  if (!data) return fail('O status foi alterado em outra solicitação. Atualize a lista.')
  revalidatePath('/vendedores'); revalidatePath('/funil'); revalidatePath('/leads'); revalidatePath('/clientes')
  return { ok: true, message: currentActive ? 'Vendedor inativado; os vínculos existentes foram preservados.' : 'Vendedor ativado.' }
}
