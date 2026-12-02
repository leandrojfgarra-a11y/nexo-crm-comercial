'use client'

import { useState } from 'react'
import { linkCommercialRecord, saveContact, type ContactInput } from '@/app/contatos/actions'

type Seed = { name: string; organization?: string; responsible?: string; phone?: string; whatsapp?: string; email?: string }
type Category = { id: string; name: string }
type Match = { id: string; display_name: string; organization_name: string | null }

export function SaveToContactsButton({ type, recordId, seed }: { type: 'customer' | 'lead' | 'accountant'; recordId: string; seed: Seed }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [categories, setCategories] = useState<Category[]>([])
  const [categoryId, setCategoryId] = useState('')
  const [form, setForm] = useState(seed)
  const [matches, setMatches] = useState<Match[]>([])
  async function begin() {
    setForm(seed); setError(''); setOpen(true); setBusy(true)
    try {
      const [categoryResponse, duplicatesResponse] = await Promise.all([
        fetch('/api/contacts/categories', { cache: 'no-store' }),
        fetch(`/api/contacts?q=${encodeURIComponent(seed.email || seed.phone || seed.name)}&size=10`, { cache: 'no-store' }),
      ])
      if (!categoryResponse.ok || !duplicatesResponse.ok) throw new Error('Não foi possível preparar a prévia de contato.')
      const [categoryData, duplicateData] = await Promise.all([categoryResponse.json(), duplicatesResponse.json()])
      const all: Category[] = categoryData.categories ?? []
      const labels: Record<typeof type, string> = { customer: 'Clientes', lead: 'Potenciais clientes', accountant: 'Contadores' }
      setCategories(all); setCategoryId(all.find(item => item.name.toLocaleLowerCase('pt-BR') === labels[type].toLocaleLowerCase('pt-BR'))?.id ?? all[0]?.id ?? '')
      setMatches((duplicateData.rows ?? []).filter((row: Match) => row.display_name.toLocaleLowerCase('pt-BR').includes(seed.name.toLocaleLowerCase('pt-BR')) || (seed.email && JSON.stringify(row).toLocaleLowerCase('pt-BR').includes(seed.email.toLocaleLowerCase('pt-BR')))).slice(0, 5))
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível carregar a prévia.') }
    finally { setBusy(false) }
  }
  async function linkExisting(contactId: string) {
    setBusy(true); const result = await linkCommercialRecord(contactId, type, recordId); setBusy(false)
    if (result.ok) setOpen(false); else setError(result.message)
  }
  async function create() {
    if (!form.name.trim() || !categoryId) { setError('Informe um nome e selecione uma categoria.'); return }
    setBusy(true); setError('')
    const methods: ContactInput['methods'] = []
    if (form.phone?.trim()) methods.push({ kind: 'phone', value: form.phone, primary: true })
    if (form.whatsapp?.trim()) methods.push({ kind: 'phone', value: form.whatsapp, label: 'WhatsApp', primary: methods.length === 0, whatsapp: true })
    if (form.email?.trim()) methods.push({ kind: 'email', value: form.email, primary: true })
    const result = await saveContact({ displayName: form.name, organizationName: form.organization ?? '', responsibleName: form.responsible ?? '', jobTitle: '', department: '', notes: '', categoryId, favorite: false, visibility: 'private', syncPreference: 'local_only', methods, tags: [], linkType: type, linkId: recordId })
    setBusy(false)
    if (result.ok) setOpen(false); else setError(result.message)
  }
  return <>
    <button type="button" data-testid="save-to-contacts" onClick={() => void begin()} className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-2 py-1 text-xs font-semibold text-cyan-800 hover:bg-cyan-100">＋ Salvar na agenda</button>
    {open && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false) }}><section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" role="dialog" aria-modal="true" aria-labelledby="save-contact-preview-title"><header className="mb-4 flex items-center justify-between"><div><p className="text-xs text-muted">Prévia editável · vínculo comercial opcional</p><h2 id="save-contact-preview-title" className="text-lg font-bold">Salvar na agenda de contatos</h2></div><button type="button" onClick={() => setOpen(false)} aria-label="Fechar">×</button></header>
      <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold">Nome<input className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} /></label><label className="grid gap-1 text-xs font-semibold">Empresa<input className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={form.organization ?? ''} onChange={e => setForm(v => ({ ...v, organization: e.target.value }))} /></label><label className="grid gap-1 text-xs font-semibold">Responsável<input className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={form.responsible ?? ''} onChange={e => setForm(v => ({ ...v, responsible: e.target.value }))} /></label><label className="grid gap-1 text-xs font-semibold">Telefone<input className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={form.phone ?? ''} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} /></label><label className="grid gap-1 text-xs font-semibold">WhatsApp<input className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={form.whatsapp ?? ''} onChange={e => setForm(v => ({ ...v, whatsapp: e.target.value }))} /></label><label className="grid gap-1 text-xs font-semibold">E-mail<input className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={form.email ?? ''} onChange={e => setForm(v => ({ ...v, email: e.target.value }))} /></label><label className="grid gap-1 text-xs font-semibold sm:col-span-2">Categoria<select className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm" value={categoryId} onChange={e => setCategoryId(e.target.value)}>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      {matches.length > 0 && <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"><strong>Possíveis contatos existentes</strong><p className="text-xs">Vincule um deles para evitar duplicação; os dados não serão mesclados automaticamente.</p>{matches.map(row => <button type="button" key={row.id} disabled={busy} onClick={() => void linkExisting(row.id)} className="mr-2 mt-2 rounded-lg border border-amber-300 px-2 py-1 text-xs">Vincular {row.display_name}{row.organization_name ? ` · ${row.organization_name}` : ''}</button>)}</div>}
      {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}<footer className="mt-5 flex justify-end gap-2"><button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => setOpen(false)}>Cancelar</button><button type="button" disabled={busy || !categories.length} onClick={() => void create()} className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Preparando…' : 'Criar contato'}</button></footer>
    </section></div>}
  </>
}
