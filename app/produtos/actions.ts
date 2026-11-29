'use server'

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { hasProductCatalogSchema } from '@/lib/product-catalog'
import { isUuid, parseMoney } from '@/lib/sales-funnel'
import { resolveAdministrativeCommercialActor } from '@/lib/tenant/commercial-authorization.server'
import { assertAdministrativeOperation } from '@/lib/tenant/commercial-authorization'
import { TenantContextError } from '@/lib/tenant/context'

export type ProductActionResult = { ok: boolean; message: string }
export type ProductInput = {
  id?: string; name: string; internalCode: string; kind: 'product'|'service'|'certificate'
  commercialCategory: string; description: string; installationValue: string; monthlyValue: string
  salePrice: string; standardCost: string; billingMode: 'single'|'monthly'|'custom'; active: boolean
}
const fail = (message: string): ProductActionResult => ({ ok: false, message })

type CatalogContext = { supabase: SupabaseClient; companyId: string } | { error: ProductActionResult }

async function catalogContext(): Promise<CatalogContext> {
  const supabase = await createAdminClient()
  let tenant: Awaited<ReturnType<typeof resolveAdministrativeCommercialActor>>['tenant']
  try {
    const context = await resolveAdministrativeCommercialActor(supabase)
    assertAdministrativeOperation(context.actor)
    tenant = context.tenant
  } catch (error) {
    if (error instanceof TenantContextError) return { error: fail(`${error.message} Nenhuma alteração foi feita.`) }
    throw error
  }
  if (!(await hasProductCatalogSchema(supabase))) return { error: fail('Aguarda a migration 202610310006 do catálogo de produtos. Nenhuma gravação foi feita.') }
  return { supabase, companyId: tenant.companyId }
}

export async function saveProduct(input: ProductInput): Promise<ProductActionResult> {
  const context = await catalogContext()
  if ('error' in context) return context.error
  if (!input || typeof input !== 'object' || !['name','internalCode','commercialCategory','description','installationValue','monthlyValue','salePrice','standardCost'].every(key => typeof (input as Record<string, unknown>)[key] === 'string') || typeof input.active !== 'boolean') return fail('Revise os campos do produto ou serviço.')
  if (input.id && !isUuid(input.id)) return fail('Identificador do produto inválido.')
  const name = input.name.trim()
  const code = input.internalCode.trim()
  const category = input.commercialCategory.trim()
  const description = input.description.trim()
  if (name.length < 2 || name.length > 180) return fail('O nome deve ter entre 2 e 180 caracteres.')
  if (code.length > 60 || category.length > 100 || description.length > 5000) return fail('Código, categoria ou descrição excede o limite permitido.')
  if (!['product','service','certificate'].includes(input.kind) || !['single','monthly','custom'].includes(input.billingMode)) return fail('Tipo ou modalidade de cobrança inválidos.')
  const installation = parseMoney(input.installationValue)
  const monthly = parseMoney(input.monthlyValue)
  const salePrice = parseMoney(input.salePrice)
  const cost = parseMoney(input.standardCost)
  if ([installation,monthly,salePrice,cost].some(value => value === undefined)) return fail('Informe valores monetários válidos e não negativos.')
  const payload = {
    name, internal_code: code || null, kind: input.kind, commercial_category: category || null,
    description: description || null, default_installation_value: installation,
    default_monthly_value: monthly, reference_price: salePrice, standard_cost: cost,
    billing_mode: input.billingMode, active: input.active,
    company_id: context.companyId,
  }
  const result = input.id
    ? await context.supabase.from('products').update(payload).eq('id', input.id).eq('company_id', context.companyId).select('id').maybeSingle()
    : await context.supabase.from('products').insert(payload).select('id').maybeSingle()
  if (result.error?.code === '23505') return fail('Já existe um produto com este código interno.')
  if (result.error || !result.data) return fail(`Não foi possível salvar o item: ${result.error?.message ?? 'registro não encontrado nesta empresa.'}`)
  revalidatePath('/produtos'); revalidatePath('/funil'); revalidatePath('/leads')
  return { ok: true, message: input.id ? 'Produto/serviço atualizado.' : 'Produto/serviço cadastrado.' }
}

export async function setProductActive(id: string, currentActive: boolean): Promise<ProductActionResult> {
  const context = await catalogContext()
  if ('error' in context) return context.error
  if (!isUuid(id) || typeof currentActive !== 'boolean') return fail('Produto inválido.')
  const { data, error } = await context.supabase.from('products').update({ active: !currentActive }).eq('id', id).eq('company_id', context.companyId).eq('active', currentActive).select('id').maybeSingle()
  if (error || !data) return fail(error?.message ?? 'O status foi alterado em outra solicitação. Atualize a lista.')
  revalidatePath('/produtos'); revalidatePath('/funil'); revalidatePath('/leads')
  return { ok: true, message: currentActive ? 'Item inativado sem remover vínculos.' : 'Item ativado.' }
}

export async function deleteProduct(id: string): Promise<ProductActionResult> {
  const context = await catalogContext()
  if ('error' in context) return context.error
  if (!isUuid(id)) return fail('Produto inválido.')

  const { data, error } = await context.supabase.rpc('delete_product_if_unlinked', { p_product_id: id })
  if (error) {
    const code = String(error.code ?? '')
    const message = String(error.message ?? '')
    if (code === 'PGRST202' || code === '42883' || /delete_product_if_unlinked|could not find the function|function .* does not exist/i.test(message)) {
      return fail('Exclusão indisponível: a função de exclusão segura ainda não está aplicada no banco. Aplique a migration 202611180001 antes de tentar excluir. Nenhuma exclusão direta foi realizada.')
    }
    return fail('Não foi possível concluir a exclusão no momento. Tente novamente ou utilize Inativar.')
  }

  const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; code?: string; message?: string } | null
  if (!row || typeof row.ok !== 'boolean') {
    return fail('Não foi possível concluir a exclusão no momento. Tente novamente ou utilize Inativar.')
  }
  if (!row.ok) {
    return fail(row.message || 'Não foi possível excluir este item. Utilize Inativar.')
  }

  revalidatePath('/produtos'); revalidatePath('/funil'); revalidatePath('/leads')
  return { ok: true, message: row.message || 'Produto/serviço excluído definitivamente.' }
}

export async function deleteInactiveProducts(ids: string[]): Promise<{ ok: boolean; results: Array<{ id: string; ok: boolean; message: string }> }> {
  const context = await catalogContext()
  if ('error' in context) return { ok: false, results: [{ id: '', ok: false, message: context.error.message }] }
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 || ids.some(id => !isUuid(id)) || new Set(ids).size !== ids.length) {
    return { ok: false, results: [{ id: '', ok: false, message: 'Seleção de produtos inválida. Atualize a lista e tente novamente.' }] }
  }

  const { data: inactiveProducts, error: lookupError } = await context.supabase
    .from('products').select('id').eq('company_id', context.companyId).eq('active', false).in('id', ids)
  if (lookupError || (inactiveProducts ?? []).length !== ids.length) {
    return { ok: false, results: [{ id: '', ok: false, message: 'A seleção contém itens ativos, inexistentes ou de outra empresa. Nenhuma exclusão foi solicitada.' }] }
  }

  const results: Array<{ id: string; ok: boolean; message: string }> = []
  for (const id of ids) {
    const { data, error } = await context.supabase.rpc('delete_product_if_unlinked', { p_product_id: id })
    if (error) {
      const missing = ['PGRST202', '42883'].includes(String(error.code ?? '')) || /delete_product_if_unlinked|could not find the function|function .* does not exist/i.test(String(error.message ?? ''))
      results.push({ id, ok: false, message: missing
        ? 'Função de exclusão segura ausente no banco; nenhuma exclusão direta foi realizada.'
        : 'Não foi possível concluir a exclusão segura. Utilize Inativar e verifique o banco.' })
      continue
    }
    const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; message?: string } | null
    results.push({ id, ok: row?.ok === true, message: row?.message || (row?.ok ? 'Produto excluído.' : 'Produto vinculado ou indisponível; preservado.') })
  }

  if (results.some(result => result.ok)) {
    revalidatePath('/produtos'); revalidatePath('/funil'); revalidatePath('/leads')
  }
  return { ok: results.every(result => result.ok), results }
}
