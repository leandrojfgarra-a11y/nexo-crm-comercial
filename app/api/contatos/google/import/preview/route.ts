import { ContactsGoogleError, previewGoogleContactsImport } from '@/lib/contacts/google-integration.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as { source?: string }
    if (body.source !== 'contacts' && body.source !== 'other_contacts') return respond({ error: 'invalid_import_source' }, 400)
    return respond({ ok: true, ...(await previewGoogleContactsImport(body.source)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_preview_failed' }, error instanceof ContactsGoogleError ? error.status : 500)
  }
}
