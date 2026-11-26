'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

type CallbackState = 'checking' | 'invalid'

export default function AuthCallbackPage() {
  const router = useRouter()
  const started = useRef(false)
  const [state, setState] = useState<CallbackState>('checking')

  useEffect(() => {
    if (started.current) return
    started.current = true
    let active = true

    async function validateInvite() {
      const url = new URL(window.location.href)
      const fragment = new URLSearchParams(url.hash.replace(/^#/, ''))
      const fragmentType = fragment.get('type')
      const tokenHash = fragment.get('token_hash')
      // Clear the one-time invite token from the address immediately; it is
      // posted in the request body and never logged.
      window.history.replaceState({}, document.title, '/auth/callback')

      if (url.searchParams.has('error') || url.searchParams.has('error_code') ||
          url.searchParams.has('token_hash') || url.searchParams.has('code')) {
        if (active) setState('invalid')
        return
      }

      if (fragmentType !== 'invite' || !tokenHash) {
        if (active) setState('invalid')
        return
      }

      const verification = await fetch('/auth/callback/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token_hash: tokenHash }),
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!verification.ok) {
        if (active) setState('invalid')
        return
      }

      router.replace('/primeiro-acesso')
    }

    void validateInvite().catch(() => {
      if (active) setState('invalid')
    })
    return () => { active = false }
  }, [router])

  return <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12">
    <section className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/5">
      <div className="bg-navy px-8 py-7 text-white">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-cyan text-xl font-black text-navy">N</div>
          <div><p className="text-xl font-bold tracking-tight">Nexo</p><p className="text-sm text-white/65">CRM Comercial</p></div>
        </div>
      </div>
      <div className="p-8">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Validando seu convite</h1>
        {state === 'checking' ? <p role="status" className="mt-3 text-sm text-muted">Estamos confirmando o convite com segurança. Aguarde.</p> : <>
          <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">Este convite é inválido, expirou ou já foi utilizado. Solicite um novo convite ao administrador.</p>
          <Link href="/login" className="mt-5 inline-flex rounded-lg bg-blue px-4 py-3 text-sm font-semibold text-white">Voltar ao login</Link>
        </>}
      </div>
    </section>
  </main>
}
