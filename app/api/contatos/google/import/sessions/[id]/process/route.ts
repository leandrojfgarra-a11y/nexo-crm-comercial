import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { processNextGoogleContactsImportBatch } from '@/lib/contacts/google-import-jobs.server'

export const maxDuration = 30
const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    return respond({ ok: true, ...(await processNextGoogleContactsImportBatch(id)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_import_batch_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
