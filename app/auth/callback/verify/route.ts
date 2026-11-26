import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { issueInviteProof } from '@/lib/auth/invite-proof.server'

export async function POST(request: Request) {
  const requestOrigin = new URL(request.url).origin
  if (request.headers.get('origin') !== requestOrigin) {
    return NextResponse.json({ ok: false, message: 'Solicitação de convite inválida.' }, { status: 403 })
  }
  const contentLength = Number(request.headers.get('content-length') || 0)
  if (contentLength > 4096) return NextResponse.json({ ok: false, message: 'Solicitação de convite inválida.' }, { status: 413 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, message: 'Convite inválido ou expirado.' }, { status: 400 })
  }

  const tokenHash = body && typeof body === 'object' && 'token_hash' in body
    ? (body as { token_hash?: unknown }).token_hash
    : null
  if (typeof tokenHash !== 'string' || tokenHash.length < 16 || tokenHash.length > 512 || !/^[A-Za-z0-9_-]+$/.test(tokenHash)) {
    return NextResponse.json({ ok: false, message: 'Convite inválido ou expirado.' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'invite' })
  if (error || !data.user || !data.session) {
    return NextResponse.json({ ok: false, message: 'Convite inválido, expirado ou já utilizado.' }, { status: 400 })
  }

  try {
    await issueInviteProof(data.user.id)
  } catch {
    await supabase.auth.signOut({ scope: 'local' })
    return NextResponse.json({ ok: false, message: 'Não foi possível iniciar o primeiro acesso. Contate o administrador.' }, { status: 503 })
  }

  const response = NextResponse.json({ ok: true })
  response.headers.set('Cache-Control', 'no-store')
  return response
}
