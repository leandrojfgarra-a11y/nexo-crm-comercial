import 'server-only'

import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CommercialAuthorizationError } from '@/lib/tenant/commercial-authorization'
import { resolveCommercialModuleActor } from '@/lib/tenant/commercial-authorization.server'
import type { CommercialAuthorizationTiming } from '@/lib/tenant/commercial-authorization.resolve'

/** Customer list/detail pages own the full authorization check when Proxy delegates them. */
export async function resolveCustomerPageActor(supabase: SupabaseClient, timing?: CommercialAuthorizationTiming) {
  try {
    return await resolveCommercialModuleActor(supabase, timing)
  } catch (error) {
    if (error instanceof CommercialAuthorizationError) redirect('/login?reason=denied')
    throw error
  }
}
