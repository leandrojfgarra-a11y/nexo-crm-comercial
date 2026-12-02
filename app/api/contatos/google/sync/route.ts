import { ContactsGoogleError, runGoogleContactsSync } from '@/lib/contacts/google-integration.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as { sources?: unknown }
    const sources: Array<'contacts' | 'other_contacts'> = Array.isArray(body.sources) ? body.sources.filter((source): source is 'contacts' | 'other_contacts' => source === 'contacts' || source === 'other_contacts') : ['contacts', 'other_contacts']
    if (!sources.length) return respond({ error: 'invalid_sync_source' }, 400)
    return respond({ ok: true, ...(await runGoogleContactsSync(sources)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_sync_failed' }, error instanceof ContactsGoogleError ? error.status : 500)
  }
}
