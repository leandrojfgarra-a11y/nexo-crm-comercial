'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { resolveCommercialAuthorizationForVerifiedUser } from '@/lib/tenant/commercial-authorization.resolve'
import { validateInitialPassword } from '@/lib/auth/initial-password'
import { clearInviteProof, hasValidInviteProof } from '@/lib/auth/invite-proof.server'

export type FirstAccessState = { status: 'error' | 'pending'; message: string } | undefined

export async function setInitialPassword(_previous: FirstAccessState, formData: FormData): Promise<FirstAccessState> {
  const password = formData.get('password')
  const validation = validateInitialPassword(password, formData.get('password_confirmation'))
  if (!validation.ok) {
    const messages = {
      missing: 'Informe e confirme sua nova senha.',
      weak: 'Use pelo menos 12 caracteres, com letras maiúsculas, minúsculas e números.',
      mismatch: 'As senhas informadas não coincidem.',
    }
    return { status: 'error', message: messages[validation.reason] }
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { status: 'error', message: 'Sua sessão de convite expirou. Solicite um novo convite.' }
  if (!(await hasValidInviteProof(user.id))) {
    return { status: 'error', message: 'A definição de senha exige um convite recém-validado. Abra o link enviado pelo administrador.' }
  }

  let authorization
  try {
    authorization = await resolveCommercialAuthorizationForVerifiedUser(supabase, user)
  } catch {
    return { status: 'error', message: 'Não foi possível validar seu convite. Solicite ajuda ao administrador.' }
  }

  const { error } = await supabase.auth.updateUser({ password: password as string })
  if (error) return { status: 'error', message: 'Não foi possível definir a senha. Tente novamente ou solicite outro convite.' }
  await clearInviteProof()

  if (authorization.actor.role === 'seller' && !authorization.sellerGateEnabled) {
    await supabase.auth.signOut({ scope: 'local' })
    return { status: 'pending', message: 'Senha definida. Seu acesso comercial ainda não foi liberado pela empresa. Fale com o administrador.' }
  }

  redirect('/')
}
