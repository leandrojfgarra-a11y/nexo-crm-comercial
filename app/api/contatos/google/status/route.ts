import { ContactsGoogleError, getContactsGoogleStatus } from '@/lib/contacts/google-integration.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function GET() {
  try { return respond(await getContactsGoogleStatus()) }
  catch (error) { return respond({ error: error instanceof ContactsGoogleError ? error.code : 'contacts_google_unavailable' }, error instanceof ContactsGoogleError ? error.status : 500) }
}
