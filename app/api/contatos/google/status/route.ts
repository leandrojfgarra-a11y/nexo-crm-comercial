import { ContactsGoogleError, getContactsGoogleStatus } from '@/lib/contacts/google-integration.server'
import { classifyContactsQueryError, contactsTenantErrorCode, getContactsErrorCode } from '@/lib/contacts/diagnostics.mjs'
import { TenantContextError } from '@/lib/tenant/context'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function GET() {
  try { return respond(await getContactsGoogleStatus()) }
  catch (error) {
    if (error instanceof ContactsGoogleError) {
      if (error.status >= 500) console.error('contacts.google-status.storage-or-configuration.failed', { error: error.code })
      return respond({ error: error.code }, error.status)
    }
    if (error instanceof TenantContextError) {
      const code = contactsTenantErrorCode(error.code)
      if (code === 'contacts_communication_failed') console.error('contacts.google-status.tenant-context.failed', { error: code, contextCode: error.code })
      return respond({ error: code }, code === 'contacts_authentication_required' ? 401 : code === 'contacts_access_denied' ? 403 : 503)
    }
    const code = classifyContactsQueryError(error)
    const diagnosticCode = getContactsErrorCode(error)
    console.error('contacts.google-status.failed', { error: code, diagnosticCode })
    return respond({ error: code, diagnosticCode }, code === 'contacts_permission_denied' ? 403 : 503)
  }
}
