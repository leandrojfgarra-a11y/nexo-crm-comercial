import { handleContactsGoogleOAuthCallback } from '@/lib/contacts/google-integration.server'

export async function GET(request: Request) {
  return handleContactsGoogleOAuthCallback(request)
}
