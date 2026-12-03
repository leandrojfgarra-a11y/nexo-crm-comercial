import { createClient } from '@/lib/supabase/server'
import { resolveTenantContext, TenantContextError } from '@/lib/tenant/context'
import { ContactsWorkspace } from '@/components/contacts-workspace'
import { classifyContactsQueryError, contactsErrorMessage, contactsTenantErrorCode, getContactsErrorCode } from '@/lib/contacts/diagnostics.mjs'

export const dynamic = 'force-dynamic'

type CategoryRow = { id: string; name: string; is_system: boolean; created_by: string }
type Category = CategoryRow & { can_manage: boolean }

export default async function ContactsPage() {
  const googleSyncEnabled = process.env.CONTACTS_GOOGLE_SYNC_ENABLED === 'true'
  let categories: Category[] = []
  let setupReady = false
  let setupError: string | null = null
  let pageError: string | null = null

  try {
    const supabase = await createClient()
    const tenant = await resolveTenantContext(supabase)
    const { error: initializeError } = await supabase.rpc('ensure_crm_contact_categories')
    if (initializeError) {
      const code = classifyContactsQueryError(initializeError)
      console.error('contacts.categories.initialize.failed', { error: code, diagnosticCode: getContactsErrorCode(initializeError) })
      pageError = contactsErrorMessage(code)
    } else {
      const categoryResult = await supabase.from('crm_contact_categories').select('id,name,is_system,created_by').eq('company_id', tenant.companyId).eq('is_active', true).order('is_system', { ascending: false }).order('name')
      if (categoryResult.error) {
        const code = classifyContactsQueryError(categoryResult.error)
        console.error('contacts.categories.list.failed', { error: code, diagnosticCode: getContactsErrorCode(categoryResult.error) })
        setupError = contactsErrorMessage(code)
      }
      categories = ((categoryResult.data ?? []) as CategoryRow[]).map(item => ({ ...item, can_manage: item.created_by === tenant.userId && !item.is_system }))
      setupReady = !categoryResult.error
    }
  } catch (error) {
    const code = error instanceof TenantContextError ? contactsTenantErrorCode(error.code) : 'contacts_communication_failed'
    if (error instanceof TenantContextError && code === 'contacts_communication_failed') console.error('contacts.tenant-context.failed', { error: code, contextCode: error.code })
    else if (!(error instanceof TenantContextError)) console.error('contacts.page.failed', { error: code, diagnosticCode: getContactsErrorCode(error) })
    pageError = contactsErrorMessage(code)
  }

  if (pageError) return <main className="mx-auto max-w-5xl p-6"><h1 className="page-title">Contatos</h1><p role="alert" className="msg-base msg-danger mt-4">{pageError}</p></main>
  return <ContactsWorkspace categories={categories} setupReady={setupReady} setupError={setupError} googleSyncEnabled={googleSyncEnabled} />
}
