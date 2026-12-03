'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext } from '@/lib/tenant/context'
import { validateContactMethods } from '@/lib/contacts/contact-utils.mjs'
import { classifyContactsQueryError, contactsErrorMessage, getContactsErrorCode } from '@/lib/contacts/diagnostics.mjs'
import { createContactsServiceClient } from '@/lib/contacts/google-integration.server'

export type ContactInput = {
  id?: string
  displayName: string
  organizationName: string
  responsibleName: string
  jobTitle: string
  department: string
  notes: string
  categoryId: string
  favorite: boolean
  visibility: 'private' | 'company'
  syncPreference: 'local_only' | 'bidirectional'
  methods: Array<{ kind: 'phone' | 'email'; value: string; label?: string; primary?: boolean; whatsapp?: boolean }>
  tags: string[]
  linkType?: 'customer' | 'lead' | 'accountant'
  linkId?: string
}

export async function saveContact(input: ContactInput): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const tenant = await requireTenantContext()
  const supabase = await createClient()
  const displayName = input.displayName.trim()
  if (!displayName || displayName.length > 180) return { ok: false, message: 'Informe um nome válido.' }
  if (input.methods.length > 40 || input.tags.length > 20) return { ok: false, message: 'Limite de canais ou etiquetas excedido.' }
  const validation = validateContactMethods(input.methods)
  if (!validation.ok) return { ok: false, message: validation.message }
  try {
    const googleSyncEnabled = process.env.CONTACTS_GOOGLE_SYNC_ENABLED === 'true'
    if (!googleSyncEnabled && input.syncPreference === 'bidirectional') {
      return { ok: false, message: 'A integração Google está desabilitada; nenhum dado foi alterado.' }
    }
    if (!googleSyncEnabled && input.id) {
      const historyService = createContactsServiceClient()
      const [mappings, operations] = await Promise.all([
        historyService.from('google_contact_mappings').select('id').eq('company_id', tenant.companyId).eq('contact_id', input.id).eq('source', 'contacts').limit(1),
        historyService.from('google_contact_sync_queue').select('id,status').eq('company_id', tenant.companyId).eq('contact_id', input.id).in('status', ['pending', 'processing', 'reconcile', 'failed']).limit(1),
      ])
      const lookupError = mappings.error ?? operations.error
      if (lookupError) {
        const code = classifyContactsQueryError(lookupError)
        console.error('contacts.save.google-history-check.failed', { error: code, diagnosticCode: getContactsErrorCode(lookupError) })
        return { ok: false, message: contactsErrorMessage(code) }
      }
      const currentContact = await historyService.from('crm_contacts').select('sync_preference').eq('company_id', tenant.companyId).eq('id', input.id).maybeSingle()
      if (currentContact.error) {
        const code = classifyContactsQueryError(currentContact.error)
        console.error('contacts.save.google-preference-check.failed', { error: code, diagnosticCode: getContactsErrorCode(currentContact.error) })
        return { ok: false, message: contactsErrorMessage(code) }
      }
      if (currentContact.data?.sync_preference === 'bidirectional' || mappings.data?.length || operations.data?.length) {
        return { ok: false, message: 'Este contato tem vínculo ou operações Google anteriores. A integração está desabilitada; nenhum dado foi alterado.' }
      }
    }
    const syncPreference = googleSyncEnabled && input.syncPreference === 'bidirectional' ? 'bidirectional' : 'local_only'
    const methods = input.methods.filter(method => method.value.trim()).map((method, index) => {
      const value = method.value.trim()
      return { kind: method.kind, value, label: (method.label ?? '').slice(0, 40), is_primary: Boolean(method.primary), is_whatsapp: Boolean(method.whatsapp), position: index }
    })
    const { data, error } = await supabase.rpc('save_crm_contact_bundle', {
      p_contact_id: input.id || null,
      p_display_name: displayName,
      p_organization_name: input.organizationName.trim() || null,
      p_responsible_name: input.responsibleName.trim() || null,
      p_job_title: input.jobTitle.trim() || null,
      p_department: input.department.trim() || null,
      p_notes: input.notes.trim() || null,
      p_category_id: input.categoryId,
      p_is_favorite: input.favorite,
      p_visibility: input.visibility,
      p_sync_preference: syncPreference,
      p_methods: methods,
      p_tags: input.tags.map(tag => tag.trim()).filter(Boolean),
      p_link_type: input.linkType || null,
      p_link_id: input.linkId || null,
    })
    if (error) {
      const code = classifyContactsQueryError(error)
      console.error('contacts.save.failed', { error: code, diagnosticCode: getContactsErrorCode(error) })
      return { ok: false, message: contactsErrorMessage(code) }
    }
    revalidatePath('/contatos')
    return { ok: true, id: data as string }
  } catch (error) {
    const code = classifyContactsQueryError(error)
    console.error('contacts.save.unexpected', { error: code, diagnosticCode: getContactsErrorCode(error) })
    return { ok: false, message: contactsErrorMessage(code) }
  }
}

export async function deleteContact(id: string, mode: 'crm_only' | 'crm_and_google' | 'unlink_google' = 'crm_only'): Promise<{ ok: true } | { ok: false; message: string }> {
  await requireTenantContext()
  const supabase = await createClient()
  const safeMode = process.env.CONTACTS_GOOGLE_SYNC_ENABLED === 'true' ? mode : 'crm_only'
  const { data, error } = await supabase.rpc('delete_crm_contact', { p_contact_id: id, p_mode: safeMode })
  if (error) {
    console.error('contacts.delete failed', { code: error.code })
    return { ok: false, message: 'Não foi possível excluir este contato.' }
  }
  revalidatePath('/contatos')
  return data ? { ok: true } : { ok: false, message: 'O contato não foi encontrado ou você não tem acesso.' }
}

export async function unlinkCommercialRecord(contactId: string, type: 'customer' | 'lead' | 'accountant', recordId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const tenant = await requireTenantContext()
  const supabase = await createClient()
  const column = type === 'customer' ? 'customer_id' : type === 'lead' ? 'lead_id' : 'accountant_id'
  const { data: contact, error: contactError } = await supabase.from('crm_contacts').select('id').eq('id', contactId).eq('company_id', tenant.companyId).is('deleted_at', null).maybeSingle()
  if (contactError || !contact) return { ok: false, message: 'Contato indisponível.' }
  const { data, error } = await supabase.from('crm_contact_links').delete().eq('company_id', tenant.companyId).eq('contact_id', contactId).eq(column, recordId).select('id').maybeSingle()
  if (error || !data) {
    if (error) console.error('contacts.unlink failed', { code: error.code })
    return { ok: false, message: 'Não foi possível remover o vínculo.' }
  }
  revalidatePath('/contatos')
  return { ok: true }
}

export async function linkCommercialRecord(contactId: string, type: 'customer' | 'lead' | 'accountant', recordId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const tenant = await requireTenantContext()
  const supabase = await createClient()
  const { data: contact } = await supabase.from('crm_contacts').select('id').eq('id', contactId).eq('company_id', tenant.companyId).is('deleted_at', null).maybeSingle()
  if (!contact) return { ok: false, message: 'Contato indisponível.' }
  const table = type === 'customer' ? 'customers' : type === 'lead' ? 'leads' : 'accountants'
  const { data: target } = await supabase.from(table).select('id').eq('id', recordId).eq('company_id', tenant.companyId).maybeSingle()
  if (!target) return { ok: false, message: 'Cadastro comercial indisponível ou sem permissão.' }
  const column = type === 'customer' ? 'customer_id' : type === 'lead' ? 'lead_id' : 'accountant_id'
  const { error } = await supabase.from('crm_contact_links').insert({ company_id: tenant.companyId, contact_id: contactId, [column]: recordId, created_by: tenant.userId })
  if (error) {
    console.error('contacts.link failed', { code: error.code })
    return { ok: false, message: 'Não foi possível criar o vínculo. Ele pode já existir.' }
  }
  revalidatePath('/contatos')
  return { ok: true }
}

export async function createContactCategory(nameInput: string): Promise<{ ok: true; category: { id: string; name: string } } | { ok: false; message: string }> {
  const tenant = await requireTenantContext()
  const name = nameInput.trim()
  if (name.length < 1 || name.length > 60) return { ok: false, message: 'Use uma categoria de 1 a 60 caracteres.' }
  const supabase = await createClient()
  const { data, error } = await supabase.from('crm_contact_categories').insert({
    company_id: tenant.companyId,
    name,
    normalized_name: name.toLocaleLowerCase('pt-BR'),
    created_by: tenant.userId,
  }).select('id,name').single()
  if (error) {
    console.error('contacts.category failed', { code: error.code })
    return { ok: false, message: 'Não foi possível criar a categoria. Ela pode já existir.' }
  }
  revalidatePath('/contatos')
  if (!data) return { ok: false, message: 'Não foi possível confirmar a categoria criada.' }
  return { ok: true, category: data }
}

export async function renameContactCategory(id: string, nameInput: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const tenant = await requireTenantContext()
  const name = nameInput.trim()
  if (!name || name.length > 60) return { ok: false, message: 'Use uma categoria de 1 a 60 caracteres.' }
  const supabase = await createClient()
  const { data, error } = await supabase.from('crm_contact_categories').update({ name, normalized_name: name.toLocaleLowerCase('pt-BR'), updated_at: new Date().toISOString() })
    .eq('id', id).eq('company_id', tenant.companyId).eq('created_by', tenant.userId).eq('is_system', false).select('id').maybeSingle()
  if (error || !data) {
    if (error) console.error('contacts.category-rename failed', { code: error.code })
    return { ok: false, message: 'Não foi possível renomear. Categorias iniciais não podem ser alteradas.' }
  }
  revalidatePath('/contatos')
  return { ok: true }
}

export async function archiveContactCategory(id: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const tenant = await requireTenantContext()
  const supabase = await createClient()
  const { data, error } = await supabase.from('crm_contact_categories').update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('id', id).eq('company_id', tenant.companyId).eq('created_by', tenant.userId).eq('is_system', false).select('id').maybeSingle()
  if (error || !data) {
    if (error) console.error('contacts.category-archive failed', { code: error.code })
    return { ok: false, message: 'Não foi possível arquivar esta categoria.' }
  }
  revalidatePath('/contatos')
  return { ok: true }
}
