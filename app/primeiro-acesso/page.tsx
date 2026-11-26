import Link from 'next/link'
import { redirect } from 'next/navigation'
import { resolveCommercialAuthorizationForVerifiedUser } from '@/lib/tenant/commercial-authorization.resolve'
import { createClient } from '@/lib/supabase/server'
import { hasValidInviteProof } from '@/lib/auth/invite-proof.server'
import { FirstAccessForm } from './first-access-form'

export default async function FirstAccessPage() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user || !(await hasValidInviteProof(user.id))) redirect('/login?reason=invite_invalid')
  let authorization: Awaited<ReturnType<typeof resolveCommercialAuthorizationForVerifiedUser>> | null = null
  try {
    authorization = await resolveCommercialAuthorizationForVerifiedUser(supabase, user)
  } catch {
    authorization = null
  }

  if (!authorization) return <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12">
    <section className="w-full max-w-[440px] rounded-2xl border border-slate-200 bg-white p-8 shadow-xl shadow-slate-900/5">
      <h1 className="text-2xl font-bold tracking-tight text-ink">Convite confirmado</h1>
      <p role="status" className="mt-3 text-sm text-muted">Estamos aguardando a conclusão do vínculo empresarial. Atualize esta página em instantes ou contate o administrador.</p>
      <Link href="/primeiro-acesso" className="mt-5 inline-flex rounded-lg bg-blue px-4 py-3 text-sm font-semibold text-white">Tentar novamente</Link>
    </section>
  </main>

  const sellerPending = authorization.actor.role === 'seller' && !authorization.sellerGateEnabled
  return <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12">
    <section className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/5">
      <div className="bg-navy px-8 py-7 text-white">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-cyan text-xl font-black text-navy">N</div>
          <div><p className="text-xl font-bold tracking-tight">Nexo</p><p className="text-sm text-white/65">CRM Comercial</p></div>
        </div>
      </div>
      <div className="p-8">
        <p className="text-xs font-bold uppercase tracking-[.14em] text-blue">Primeiro acesso</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink">Bem-vindo ao Nexo CRM</h1>
        <p className="mt-2 text-sm text-muted">Crie uma senha para acessar sua conta com segurança.</p>
        {sellerPending && <p role="status" className="mt-4 rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">Seu convite e sua conta estão válidos. O administrador ainda precisa liberar o acesso comercial.</p>}
        <FirstAccessForm />
        <p className="mt-5 text-center text-sm text-muted"><Link href="/login" className="font-semibold text-blue hover:underline">Voltar ao login</Link></p>
      </div>
    </section>
  </main>
}
