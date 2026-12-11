import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { getGoogleContactsImportSession } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    return respond({ ok: true, ...(await getGoogleContactsImportSession(id)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'import_session_read_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
