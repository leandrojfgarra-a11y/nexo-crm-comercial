import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { controlGoogleContactsImportSession } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
const ACTIONS = new Set(['pause', 'resume', 'cancel', 'retry-failures'])

export async function POST(_request: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  try {
    const { id, action } = await params
    if (!ACTIONS.has(action)) return respond({ ok: false, error: 'invalid_import_action' }, 400)
    const normalized = action === 'retry-failures' ? 'retry_failures' : action as 'pause' | 'resume' | 'cancel'
    return respond({ ok: true, ...(await controlGoogleContactsImportSession(id, normalized)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'import_session_control_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
