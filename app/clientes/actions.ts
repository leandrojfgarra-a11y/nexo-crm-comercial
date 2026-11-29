'use server'

import { redirect } from 'next/navigation'
import { parsePerson } from '@/lib/crm-validation'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { hasBusinessActivitySchema, hasCompleteCustomerSchema, hasCustomerProductMonthlyFeeSchema, hasCustomerProductSchema, hasCurrentCustomerFinancialSchema } from '@/lib/customer-schema'
import { resolveAdministrativeCommercialActor, resolveCommercialModuleActor } from '@/lib/tenant/commercial-authorization.server'
import { assertAdministrativeOperation } from '@/lib/tenant/commercial-authorization'
import { parseCustomerBillingDay, parseCustomerMonthlyFee } from '@/lib/customer-current-financial'

const customerPath = '/clientes'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function notice(value: string): never { redirect(`${customerPath}?notice=${encodeURIComponent(value)}`) }

async function saveCustomerProductLinks(supabase: Awaited<ReturnType<typeof createAdminClient>>, companyId: string, customerId: string, formData: FormData) {
  if (formData.get('customer_product_links_enabled') !== '1') return null
  if (!(await hasCustomerProductSchema(supabase))) return 'O relacionamento de produtos não está disponível neste banco; nenhum vínculo foi salvo.'
  const productIds = formData.getAll('customer_product_id').map(value => String(value).trim())
  if (productIds.length > 200 || productIds.some(productId => !uuidPattern.test(productId)) || new Set(productIds).size !== productIds.length) return 'Revise os produtos vinculados ao cliente.'
  const { data: products, error: productError } = productIds.length
    ? await supabase.from('products').select('id').eq('company_id', companyId).in('id', productIds)
    : { data: [], error: null }
  if (productError || (products ?? []).length !== productIds.length) return 'Um dos produtos não existe no catálogo desta empresa.'
  const { data: customer, error: customerError } = await supabase.from('customers').select('id').eq('id', customerId).eq('company_id', companyId).maybeSingle()
  if (customerError || !customer) return 'Cliente não pertence à empresa atual; vínculos não foram salvos.'

  const monthlyFeeReady = await hasCustomerProductMonthlyFeeSchema(supabase)
  const existingLinks = monthlyFeeReady
    ? await supabase.from('customer_products').select('product_id,monthly_fee').eq('company_id', companyId).eq('customer_id', customerId)
    : { data: [], error: null }
  if (existingLinks.error) return 'Não foi possível preservar os dados históricos dos vínculos existentes.'
  const fees = new Map((existingLinks.data ?? []).map(link => [link.product_id, link.monthly_fee]))
  if (productIds.length) {
    const links = productIds.map(productId => ({
      company_id: companyId, customer_id: customerId, product_id: productId,
      ...(monthlyFeeReady ? { monthly_fee: fees.get(productId) ?? null } : {}),
    }))
    const { error } = await supabase.from('customer_products').upsert(links, { onConflict: 'company_id,customer_id,product_id' })
    if (error) return 'Não foi possível salvar os produtos contratados.'
  }
  const staleQuery = supabase.from('customer_products').delete().eq('company_id', companyId).eq('customer_id', customerId)
  const { error: staleError } = productIds.length ? await staleQuery.not('product_id', 'in', `(${productIds.join(',')})`) : await staleQuery
  if (staleError) return 'Os produtos marcados foram salvos, mas não foi possível remover os vínculos desmarcados.'
  return null
}

export async function saveCustomer(formData: FormData) {
  const supabase = await createAdminClient()
  const { tenant, actor } = await resolveAdministrativeCommercialActor(supabase)
  assertAdministrativeOperation(actor)
  const { companyId } = tenant
  const parsed = parsePerson(formData)
  if (parsed.error || !parsed.value) notice(parsed.error ?? 'Revise os dados informados.')

  const id = String(formData.get('customer_id') ?? '').trim()
  const status = String(formData.get('status') ?? 'active')
  const customerNotes = String(formData.get('customer_notes') ?? '').trim() || null
  if (!['active', 'inactive'].includes(status)) notice('Selecione uma situação válida.')

  const schemaReady = await hasCompleteCustomerSchema(supabase)
  const currentFinancialSchemaReady = await hasCurrentCustomerFinancialSchema(supabase)
  const monthlyFeeInput = String(formData.get('current_monthly_fee') ?? '')
  const billingDayInput = String(formData.get('current_billing_day') ?? '')
  if (!currentFinancialSchemaReady && (formData.has('current_monthly_fee') || formData.has('current_billing_day'))) {
    notice('Os campos financeiros atuais ainda não estão disponíveis neste banco. Aplique a migration antes de tentar salvar esses valores; nenhum valor foi gravado.')
  }
  const currentMonthlyFee = currentFinancialSchemaReady ? parseCustomerMonthlyFee(monthlyFeeInput) : { value: null }
  const currentBillingDay = currentFinancialSchemaReady ? parseCustomerBillingDay(billingDayInput) : { value: null }
  if (currentMonthlyFee.error) notice(currentMonthlyFee.error)
  if (currentBillingDay.error) notice(currentBillingDay.error)
  const businessActivityReady = await hasBusinessActivitySchema(supabase)
  const businessActivity = String(formData.get('business_activity') ?? '').trim()
  if (businessActivity.length > 150) notice('Ramo de atividade deve ter até 150 caracteres.')
  if (businessActivity && !businessActivityReady) notice('A coluna do ramo de atividade ainda aguarda a migration incremental.')
  if (!schemaReady && parsed.value.kind === 'company' && /[A-Z]/i.test(parsed.value.taxId ?? '')) {
    notice('CNPJ alfanumérico exige a migration complementar antes de salvar.')
  }
  const sellerId = schemaReady ? String(formData.get('seller_id') ?? '').trim() || null : null
  const accountantId = schemaReady ? String(formData.get('accountant_id') ?? '').trim() || null : null
  if (sellerId) {
    const { data } = await supabase.from('sellers').select('id').eq('id', sellerId).eq('company_id', companyId).eq('active', true).maybeSingle()
    if (!data) notice('Selecione um vendedor ativo válido.')
  }
  if (accountantId) {
    const { data } = await supabase.from('accountants').select('id').eq('id', accountantId).eq('company_id', companyId).maybeSingle()
    if (!data) notice('Selecione uma contabilidade válida.')
  }
  const openedAt = parsed.value.openedAt
  if (openedAt && !/^\d{4}-\d{2}-\d{2}$/.test(openedAt)) notice('Informe uma data de abertura válida.')

  if (parsed.value.taxId) {
    let duplicateQuery = supabase.from('people').select('id').eq('company_id', companyId).eq('tax_id', parsed.value.taxId).limit(1)
    if (id) {
      if (!uuidPattern.test(id)) notice('Cadastro inválido.')
      const { data: existing } = await supabase.from('customers').select('person_id').eq('id', id).eq('company_id', companyId).maybeSingle()
      if (!existing) notice('Cliente não encontrado.')
      duplicateQuery = duplicateQuery.neq('id', existing.person_id)
    }
    const { data: duplicate, error } = await duplicateQuery.maybeSingle()
    if (error) notice('Não foi possível verificar a duplicidade do documento.')
    if (duplicate) notice('Já existe um cadastro com este CPF/CNPJ.')
  }

  const person: Record<string, string | boolean | null> = {
    company_id: companyId,
    kind: parsed.value.kind, name: parsed.value.name, trade_name: parsed.value.tradeName,
    tax_id: parsed.value.taxId, email: parsed.value.email, phone: parsed.value.phone, whatsapp: parsed.value.whatsapp,
    postal_code: parsed.value.postalCode, address_line: parsed.value.addressLine,
    address_number: parsed.value.addressNumber, address_extra: parsed.value.addressExtra,
    district: parsed.value.district, city: parsed.value.city, state: parsed.value.state,
    notes: parsed.value.notes,
  }
  if (schemaReady) Object.assign(person, {
    mobile_phone: parsed.value.mobilePhone, state_registration: parsed.value.stateRegistration,
    municipal_registration: parsed.value.municipalRegistration, icms_contributor: parsed.value.icmsContributor,
    primary_cnae: parsed.value.primaryCnae, tax_regime: parsed.value.taxRegime,
    registration_status: parsed.value.registrationStatus, opened_at: openedAt || null,
  })
  if (businessActivityReady) person.business_activity = businessActivity || null
  const commercial: Record<string, unknown> = schemaReady ? { status, notes: customerNotes, seller_id: sellerId, accountant_id: accountantId, source: String(formData.get('source') ?? '').trim() || null } : { status, notes: customerNotes }
  if (currentFinancialSchemaReady) {
    commercial.current_monthly_fee = currentMonthlyFee.value
    commercial.current_billing_day = currentBillingDay.value
  }

  if (id) {
    const { data: existing, error: lookupError } = await supabase.from('customers').select('person_id').eq('id', id).eq('company_id', companyId).maybeSingle()
    if (lookupError || !existing) notice('Cliente não encontrado ou sem acesso.')
    const { error: personError } = await supabase.from('people').update(person).eq('id', existing.person_id).eq('company_id', companyId)
    if (personError) notice('Não foi possível atualizar os dados cadastrais.')
    const { error: customerError } = await supabase.from('customers').update(commercial).eq('id', id).eq('company_id', companyId)
    if (customerError) notice('Dados cadastrais atualizados, mas não foi possível salvar a situação/observação. Tente novamente.')
    const productError = await saveCustomerProductLinks(supabase, companyId, id, formData)
    if (productError) redirect(`/clientes/${id}?notice=customer-products-error`)
    redirect(`/clientes/${id}?notice=${schemaReady ? 'customer-updated' : 'customer-updated-schema-pending'}`)
  }

  const { data: createdPerson, error: personError } = await supabase.from('people').insert(person).select('id').single()
  if (personError || !createdPerson) notice(personError?.code === '23505' ? 'Já existe um cadastro com este CPF/CNPJ.' : 'Não foi possível criar a pessoa.')
  const { data: createdCustomer, error: customerError } = await supabase.from('customers').insert({ company_id: companyId, person_id: createdPerson.id, ...commercial }).select('id').single()
  if (customerError) {
    await supabase.from('people').delete().eq('id', createdPerson.id).eq('company_id', companyId)
    notice(customerError.code === '23505' ? 'Esta pessoa já está cadastrada como cliente.' : 'Não foi possível concluir o cadastro do cliente.')
  }
  const productError = await saveCustomerProductLinks(supabase, companyId, createdCustomer.id, formData)
  if (productError) redirect(`/clientes/${createdCustomer.id}?notice=customer-products-error`)
  redirect(`/clientes/${createdCustomer.id}?notice=${schemaReady ? 'customer-created' : 'customer-created-schema-pending'}`)
}

export async function saveCustomerAccountant(formData: FormData) {
  const supabase = await createAdminClient()
  const { tenant, actor } = await resolveAdministrativeCommercialActor(supabase)
  assertAdministrativeOperation(actor)
  const { companyId } = tenant
  const customerId = String(formData.get('customer_id') ?? '').trim()
  const accountantId = String(formData.get('accountant_id') ?? '').trim() || null
  if (!uuidPattern.test(customerId) || (accountantId && !uuidPattern.test(accountantId))) notice('Vínculo inválido.')
  if (!(await hasCompleteCustomerSchema(supabase))) notice('O vínculo com contabilidade depende da migration de clientes.')
  const { data: customer } = await supabase.from('customers').select('id').eq('id', customerId).eq('company_id', companyId).maybeSingle()
  if (!customer) notice('Cliente não encontrado.')
  if (accountantId) {
    const { data: accountant } = await supabase.from('accountants').select('id').eq('id', accountantId).eq('company_id', companyId).maybeSingle()
    if (!accountant) notice('Contabilidade não encontrada.')
  }
  const { error } = await supabase.from('customers').update({ accountant_id: accountantId }).eq('id', customerId).eq('company_id', companyId)
  if (error) redirect(`/clientes/${customerId}?tab=accountant&notice=accountant-link-error#accountant`)
  redirect(`/clientes/${customerId}?tab=accountant&notice=accountant-link-updated#accountant`)
}

export async function addCustomerActivity(formData: FormData) {
  const session = await createClient()
  try {
    const { tenant, actor } = await resolveCommercialModuleActor(session)
    if (!actor.isAdministrator) {
      const customerId = String(formData.get('customer_id') ?? '').trim()
      const kind = String(formData.get('kind') ?? '')
      const title = String(formData.get('title') ?? '').trim()
      const details = String(formData.get('details') ?? '').trim() || null
      if (!uuidPattern.test(customerId)) notice('Cliente invÃ¡lido.')
      if (!['call', 'message', 'meeting', 'task', 'note'].includes(kind)) notice('Selecione um tipo de atividade vÃ¡lido.')
      if (title.length < 2 || title.length > 180 || (details?.length ?? 0) > 5000) notice('Revise o tÃ­tulo e os detalhes da atividade.')
      const { data: customer, error: lookupError } = await session.from('customers').select('id,person_id,seller_id,status')
        .eq('id', customerId).eq('company_id', tenant.companyId).eq('seller_id', actor.sellerId!).eq('status', 'active').maybeSingle()
      if (lookupError || !customer) notice('Cliente nÃ£o encontrado ou nÃ£o atribuÃ­do Ã  sua carteira. Registre retornos compartilhados pela oportunidade prÃ³pria.')
      const { data: userResult } = await session.auth.getUser()
      const { error } = await session.from('activities').insert({ company_id: tenant.companyId, person_id: customer.person_id, kind, title, details, created_by: userResult.user?.id })
      if (error) notice('NÃ£o foi possÃ­vel registrar a atividade nesta carteira.')
      redirect(`/clientes/${customerId}?notice=activity-created#historico`)
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error) throw error
    notice('Acesso comercial indisponÃ­vel para registrar esta atividade.')
  }
  const supabase = await createAdminClient()
  const { tenant, actor } = await resolveAdministrativeCommercialActor(supabase)
  assertAdministrativeOperation(actor)
  const { companyId } = tenant
  const customerId = String(formData.get('customer_id') ?? '').trim()
  const kind = String(formData.get('kind') ?? '')
  const title = String(formData.get('title') ?? '').trim()
  const details = String(formData.get('details') ?? '').trim() || null
  if (!uuidPattern.test(customerId)) notice('Cliente inválido.')
  if (!['call', 'message', 'meeting', 'task', 'note'].includes(kind)) notice('Selecione um tipo de atividade válido.')
  if (title.length < 2) notice('Informe um título para a atividade.')
  const { data: customer, error: lookupError } = await supabase.from('customers').select('person_id').eq('id', customerId).eq('company_id', companyId).maybeSingle()
  if (lookupError || !customer) notice('Cliente não encontrado ou sem acesso.')
  const { error } = await supabase.from('activities').insert({ company_id: companyId, person_id: customer.person_id, kind, title, details })
  if (error) notice('Não foi possível registrar a atividade. Confira as políticas RLS.')
  redirect(`/clientes/${customerId}?notice=activity-created#historico`)
}
