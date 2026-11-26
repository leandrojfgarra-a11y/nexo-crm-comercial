'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { setInitialPassword, type FirstAccessState } from './actions'

export function FirstAccessForm() {
  const [state, action, pending] = useActionState<FirstAccessState, FormData>(setInitialPassword, undefined)
  return <form action={action} className="mt-6 grid gap-4">
    <label className="grid gap-1.5 text-sm font-medium text-ink">Nova senha
      <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={pending} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-normal outline-none focus:border-blue focus:ring-2 focus:ring-blue/15" />
    </label>
    <p className="-mt-2 text-xs text-muted">Use pelo menos 12 caracteres, incluindo letras maiúsculas, minúsculas e números.</p>
    <label className="grid gap-1.5 text-sm font-medium text-ink">Confirmar senha
      <input name="password_confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={pending} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-normal outline-none focus:border-blue focus:ring-2 focus:ring-blue/15" />
    </label>
    {state && <p role={state.status === 'error' ? 'alert' : 'status'} className={`rounded-lg px-4 py-3 text-sm ${state.status === 'error' ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>{state.message}</p>}
    {state?.status === 'pending' ? <Link href="/login?reason=access_pending" className="rounded-lg bg-blue px-4 py-3 text-center text-sm font-semibold text-white">Voltar ao login</Link> : <button type="submit" disabled={pending} className="mt-1 rounded-lg bg-blue px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60">{pending ? 'Definindo senha…' : 'Definir senha'}</button>}
  </form>
}
