import { randomUUID } from 'node:crypto'
import { ContactsGoogleError, getContactsGoogleConfig, getContactsGoogleStatus } from '@/lib/contacts/google-integration.server'
import { createContactsGoogleStatusDiagnostics } from '@/lib/contacts/google-status-diagnostics.mjs'
import { classifyContactsQueryError, contactsTenantErrorCode } from '@/lib/contacts/diagnostics.mjs'
import { TenantContextError } from '@/lib/tenant/context'

const respond = (body: unknown, status: number, correlationId: string) => Response.json(body, {
  status,
  headers: {
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Contacts-Diagnostic-Id': correlationId,
  },
})

export async function GET() {
  const correlationId = randomUUID()
  const configuration = getContactsGoogleConfig()
  const activationEnabled = process.env.CONTACTS_GOOGLE_SYNC_ENABLED === 'true'
  const diagnostics = createContactsGoogleStatusDiagnostics({
    correlationId,
    activationEnabled,
    configurationAvailable: configuration.configured,
  })
  try {
    return respond(await getContactsGoogleStatus({ activationEnabled, configuration, diagnostics }), 200, correlationId)
  }
  catch (error) {
    diagnostics.record('request_failure', error)
    if (error instanceof ContactsGoogleError) {
      return respond({ error: error.code }, error.status, correlationId)
    }
    if (error instanceof TenantContextError) {
      const code = contactsTenantErrorCode(error.code)
      return respond({ error: code }, code === 'contacts_authentication_required' ? 401 : code === 'contacts_access_denied' ? 403 : 503, correlationId)
    }
    const code = classifyContactsQueryError(error)
    return respond({ error: code }, code === 'contacts_permission_denied' ? 403 : 503, correlationId)
  }
}
