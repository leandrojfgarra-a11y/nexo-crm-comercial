import { ContactsGoogleError, reprocessFailedGoogleContactOperations } from '@/lib/contacts/google-integration.server'

export async function POST() {
  try {
    const result = await reprocessFailedGoogleContactOperations()
    return Response.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  } catch (error) {
    const status = error instanceof ContactsGoogleError ? error.status : 500
    return Response.json({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'queue_reprocess_failed' }, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  }
}
