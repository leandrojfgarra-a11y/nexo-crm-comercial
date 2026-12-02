import { ContactsGoogleError, getGoogleContactConflictDetails, resolveGoogleContactConflict } from '@/lib/contacts/google-integration.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return respond({ error: 'invalid_conflict_id' }, 400)
    return respond({ ok: true, ...(await getGoogleContactConflictDetails(id)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_conflict_details_failed' }, error instanceof ContactsGoogleError ? error.status : 500)
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return respond({ error: 'invalid_conflict_id' }, 400)
    const body = await request.json().catch(() => ({})) as { resolution?: string; mergeValues?: Record<string, unknown> }
    const resolutions = ['keep_crm', 'keep_google', 'keep_separate', 'merge'] as const
    if (!resolutions.includes(body.resolution as any)) return respond({ error: 'invalid_conflict_resolution' }, 400)
    return respond({ ok: true, ...(await resolveGoogleContactConflict(id, body.resolution as typeof resolutions[number], body.mergeValues)) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_conflict_resolution_failed' }, error instanceof ContactsGoogleError ? error.status : 500)
  }
}
