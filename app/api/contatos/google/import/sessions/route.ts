import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { startGoogleContactsImportPreview } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as { source?: string; batchSize?: number }
    if (body.source !== 'contacts') return respond({ ok: false, error: 'contacts_main_source_only' }, 400)
    const result = await startGoogleContactsImportPreview(body.batchSize)
    return respond({ ok: true, ...result }, 202)
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'import_session_create_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
