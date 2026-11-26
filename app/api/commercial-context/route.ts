import { NextResponse } from 'next/server'
import { resolveCommercialAuthorization } from '@/lib/tenant/commercial-authorization.server'

/** Minimal role projection for navigation only; server routes re-authorize independently. */
export async function GET() {
  try {
    const { actor, sellerGateEnabled } = await resolveCommercialAuthorization()
    return NextResponse.json({
      role: actor.role,
      enabled: actor.isAdministrator || sellerGateEnabled,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ role: null, enabled: false }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
  }
}
