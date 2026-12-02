import { createClient } from '@/lib/supabase/server'
import { resolveTenantContext, TenantContextError } from '@/lib/tenant/context'
import { ContactsWorkspace } from '@/components/contacts-workspace'

export const dynamic = 'force-dynamic'

type Option = { id: string; label: string }

export default async function ContactsPage() {
  const supabase = await createClient()
  try {
    const tenant = await resolveTenantContext(supabase)
    const { error: initializeError } = await supabase.rpc('ensure_crm_contact_categories')
    if (initializeError) throw initializeError
    const categoryResult = await supabase.from('crm_contact_categories').select('id,name,is_system,created_by').eq('company_id', tenant.companyId).eq('is_active', true).order('is_system', { ascending: false }).order('name')
    return <ContactsWorkspace categories={(categoryResult.data ?? []).map((item: any) => ({ id: item.id, name: item.name, is_system: item.is_system, can_manage: item.created_by === tenant.userId && !item.is_system }))} setupReady={!categoryResult.error} />
  } catch (error) {
    const title = error instanceof TenantContextError ? error.message : 'Não foi possível validar o acesso a Contatos.'
    return <main className="mx-auto max-w-5xl p-6"><h1 className="page-title">Contatos</h1><p role="alert" className="msg-base msg-danger mt-4">{title}</p></main>
  }
}
