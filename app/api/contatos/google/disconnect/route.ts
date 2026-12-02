import { ContactsGoogleError, disconnectGoogleContacts } from '@/lib/contacts/google-integration.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function DELETE() {
  try { return respond({ ok: true, ...(await disconnectGoogleContacts()) }) }
  catch (error) { return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_disconnect_failed' }, error instanceof ContactsGoogleError ? error.status : 500) }
}
