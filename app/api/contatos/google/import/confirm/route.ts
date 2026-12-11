import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { confirmGoogleContactsImportSession } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as { sessionId?: string; confirmed?: boolean }
    if (body.confirmed !== true || typeof body.sessionId !== 'string') return respond({ ok: false, error: 'confirmation_required' }, 400)
    return respond({ ok: true, ...(await confirmGoogleContactsImportSession(body.sessionId)) }, 202)
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_import_failed' }, error instanceof ContactsGoogleError ? error.status : 500)
  }
}
