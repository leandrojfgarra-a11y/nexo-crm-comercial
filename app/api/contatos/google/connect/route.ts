import { beginContactsGoogleOAuth } from '@/lib/contacts/google-integration.server'

export async function GET(request: Request) {
  return beginContactsGoogleOAuth(request.url)
}
