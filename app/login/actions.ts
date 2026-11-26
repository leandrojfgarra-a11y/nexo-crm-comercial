'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { resolveCommercialAuthorizationForVerifiedUser } from '@/lib/tenant/commercial-authorization.server'
import { CommercialAuthorizationError } from '@/lib/tenant/commercial-authorization'
import { clearInviteProof } from '@/lib/auth/invite-proof.server'

export async function signIn(formData: FormData) {
  const email = formData.get('email')
  const password = formData.get('password')
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    redirect('/login?reason=invalid')
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
  if (error) redirect('/login?reason=invalid')

  // Busca o usuário validado no Auth antes de tomar uma decisão de autorização.
  const { data: { user }, error: userError } = await supabase.auth.getUser()
  if (userError || !user) {
    await supabase.auth.signOut({ scope: 'local' })
    redirect('/login?reason=session')
  }
  let authorization
  try {
    authorization = await resolveCommercialAuthorizationForVerifiedUser(supabase, user)
  } catch (error) {
    await supabase.auth.signOut({ scope: 'local' })
    const reason = error instanceof CommercialAuthorizationError && error.code === 'unauthenticated' ? 'session' : 'denied'
    redirect(`/login?reason=${reason}`)
  }

  if (authorization.actor.role === 'seller' && !authorization.sellerGateEnabled) {
    await supabase.auth.signOut({ scope: 'local' })
    redirect('/login?reason=access_pending')
  }

  redirect('/')
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut({ scope: 'local' })
  await clearInviteProof()
  redirect('/login?reason=logout')
}
