import { ContactsGoogleError, runGoogleContactsSync } from '@/lib/contacts/google-integration.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as { sources?: unknown }
    if (body.sources !== undefined && (!Array.isArray(body.sources) || body.sources.some(source => source !== 'contacts'))) {
      return respond({ ok: false, error: 'contacts_main_source_only' }, 400)
    }
    const sources: Array<'contacts'> = ['contacts']
    return respond({ ok: true, ...(await runGoogleContactsSync(sources)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_sync_failed' }, error instanceof ContactsGoogleError ? error.status : 500)
  }
}
