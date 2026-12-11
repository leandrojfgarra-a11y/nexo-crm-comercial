import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { listGoogleContactsImportSessions } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function GET(request: Request) {
  try {
    const limit = Number(new URL(request.url).searchParams.get('limit') ?? 20)
    return respond({ ok: true, ...(await listGoogleContactsImportSessions(limit)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'import_history_read_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
