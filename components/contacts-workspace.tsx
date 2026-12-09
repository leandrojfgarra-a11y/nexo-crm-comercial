'use client'

import { useCallback, useEffect, useMemo, useState, useTransition, type ReactNode } from 'react'
import { archiveContactCategory, createContactCategory, deleteContact, renameContactCategory, saveContact, setContactFavorite, unlinkCommercialRecord, type ContactInput } from '@/app/contatos/actions'
import styles from './contacts-workspace.module.css'
import { ContactsGoogleSync } from './contacts-google-sync'
import { ContactsImportExport } from './contacts-import-export'
import { contactCommercialLinkName, contactsErrorMessage } from '@/lib/contacts/diagnostics.mjs'
import { resolveContactCategoryId } from '@/lib/contacts/contact-utils.mjs'

type Category = { id: string; name: string; is_system?: boolean; can_manage?: boolean }
type Method = { id?: string; kind: 'phone' | 'email'; value: string; label?: string; is_primary?: boolean; is_whatsapp?: boolean; position?: number }
type Contact = { id: string; display_name: string; organization_name: string | null; responsible_name: string | null; job_title: string | null; department: string | null; notes: string | null; is_favorite: boolean; visibility: string; source: string; sync_preference: 'local_only' | 'bidirectional'; sync_status: string; category_id: string; created_by: string; crm_contact_categories?: { name: string } | { name: string }[] | null; crm_contact_methods?: Method[]; crm_contact_tag_links?: Array<{ crm_contact_tags?: { name: string } | { name: string }[] | null }>; crm_contact_links?: Array<{ customer_id?: string | null; lead_id?: string | null; accountant_id?: string | null; customers?: { people?: { name?: string | null; trade_name?: string | null } | { name?: string | null; trade_name?: string | null }[] | null } | null; leads?: { person_id?: string | null; people?: { name?: string | null; trade_name?: string | null } | { name?: string | null; trade_name?: string | null }[] | null } | null; accountants?: { name?: string | null } | null }>; google_contact_mappings?: Array<{ source: string; sync_enabled: boolean; suppressed: boolean }> }
type CrmOption = { type: 'customer' | 'lead' | 'accountant'; id: string; label: string }
type Payload = { rows: Contact[]; total: number | null; page: number; size: number; pages: number | null; metrics: { total: number; synced: number; local: number; pending: number; favorites: number } | null }
const PAGE_SIZES = [10, 25, 50, 100]
type ContactActionIconName = 'star' | 'copy' | 'email' | 'whatsapp' | 'view' | 'edit' | 'delete' | 'refresh'
function ContactActionIcon({ name }: { name: ContactActionIconName }) {
  const paths: Record<ContactActionIconName, ReactNode> = {
    star: <path d="m12 3 2.75 5.58 6.16.9-4.46 4.35 1.05 6.14L12 17.07l-5.5 2.9 1.05-6.14L3.1 9.48l6.16-.9L12 3Z" />,
    copy: <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    email: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></>,
    whatsapp: <><path d="M20 11.5a8.2 8.2 0 0 1-12.1 7.2L4 20l1.2-3.4A8.2 8.2 0 1 1 20 11.5Z"/><path d="M8.4 9.1c.4 2.4 2.3 4.3 4.7 4.7"/></>,
    view: <><path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
    edit: <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></>,
    delete: <><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></>,
    refresh: <><path d="M20 11a8 8 0 0 0-14-5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14 5l2-2"/><path d="M20 20v-4h-4"/></>,
  }
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={styles.actionIcon}>{paths[name]}</svg>
}
const EMPTY: ContactInput = { displayName: '', organizationName: '', responsibleName: '', jobTitle: '', department: '', notes: '', categoryId: '', favorite: false, visibility: 'private', syncPreference: 'local_only', methods: [{ kind: 'phone', value: '', primary: true, whatsapp: false }, { kind: 'email', value: '', primary: true }], tags: [] }
const categoryName = (contact: Contact) => Array.isArray(contact.crm_contact_categories) ? contact.crm_contact_categories[0]?.name : contact.crm_contact_categories?.name
const methodsOf = (contact: Contact) => [...(contact.crm_contact_methods ?? [])].sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) || (a.position ?? 0) - (b.position ?? 0))
const inputFromContact = (contact: Contact): ContactInput => {
  const methods = methodsOf(contact)
  const link = contact.crm_contact_links?.[0]
  const linkType = link?.customer_id ? 'customer' : link?.lead_id ? 'lead' : link?.accountant_id ? 'accountant' : undefined
  const linkId = link?.customer_id ?? link?.lead_id ?? link?.accountant_id ?? undefined
  const tags = (contact.crm_contact_tag_links ?? []).flatMap(tagLink => {
    const names = tagLink.crm_contact_tags
    return Array.isArray(names) ? names.map(item => item.name) : names?.name ? [names.name] : []
  })
  return { id: contact.id, displayName: contact.display_name, organizationName: contact.organization_name ?? '', responsibleName: contact.responsible_name ?? '', jobTitle: contact.job_title ?? '', department: contact.department ?? '', notes: contact.notes ?? '', categoryId: contact.category_id, favorite: contact.is_favorite, visibility: contact.visibility === 'company' ? 'company' : 'private', syncPreference: contact.sync_preference ?? 'local_only', methods: methods.length ? methods.map(method => ({ kind: method.kind, value: method.value, label: method.label ?? '', primary: method.is_primary, whatsapp: method.is_whatsapp })) : EMPTY.methods, tags, linkType, linkId }
}
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toLocaleUpperCase('pt-BR')).join('') || '?'
const hueFor = (name: string) => { let hash = 0; for (const char of name.toLocaleLowerCase('pt-BR')) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0; return Math.abs(hash) % 8 }
const whatsappNumber = (value: string) => { let digits = value.replace(/\D/g, ''); if (digits.length === 10 || digits.length === 11) digits = `55${digits}`; return digits.length >= 12 && digits.length <= 15 ? digits : '' }

export function ContactsWorkspace({ categories: initialCategories, setupReady, setupError, googleSyncEnabled }: { categories: Category[]; setupReady: boolean; setupError?: string | null; googleSyncEnabled: boolean }) {
  const [categories, setCategories] = useState(initialCategories)
  const [data, setData] = useState<Payload | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [source, setSource] = useState('')
  const [sync, setSync] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(25)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [listError, setListError] = useState('')
  const [editing, setEditing] = useState<Contact | null | false>(false)
  const [detail, setDetail] = useState<Contact | null>(null)
  const [deleting, setDeleting] = useState<Contact | null>(null)
  const [categoryNameInput, setCategoryNameInput] = useState('')
  const [categoryEditName, setCategoryEditName] = useState('')
  const [busy, startTransition] = useTransition()
  const [refreshKey, setRefreshKey] = useState(0)
  const [channelContact, setChannelContact] = useState<Contact | null>(null)
  const [selectedContactIds, setSelectedContactIds] = useState<Set<string>>(new Set())

  const load = useCallback(async (signal: AbortSignal, term: string) => {
    setLoading(true)
    let failureMessage = ''
    try {
      const params = new URLSearchParams({ q: term, category, source, sync, page: String(page), size: String(size) })
      const response = await fetch(`/api/contacts?${params}`, { cache: 'no-store', signal })
      const result = await response.json()
      if (!response.ok) { failureMessage = contactsErrorMessage(result.error); throw new Error('contacts_request_failed') }
      setData(result)
      setListError('')
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setListError(failureMessage || contactsErrorMessage('contacts_communication_failed'))
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [category, page, size, source, sync])

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => void load(controller.signal, query.trim()), query.trim() ? 350 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [load, query, refreshKey])

  const rows = data?.rows ?? []
  const totalPages = data?.pages ?? 1
  const metrics = data?.metrics
  const editValue = useMemo<ContactInput | null>(() => editing ? inputFromContact(editing) : null, [editing])
  const editSyncLocked = Boolean(editing && typeof editing === 'object' && !googleSyncEnabled && (editing.sync_preference === 'bidirectional' || (editing.google_contact_mappings?.length ?? 0) > 0))

  function refresh() { setRefreshKey(value => value + 1) }
  function editContact(contact: Contact) { setEditing(contact); setDetail(null) }
  function removeContact(contact: Contact) { setDeleting(contact) }
  function confirmDelete(contact: Contact, mode: 'crm_only' | 'crm_and_google' | 'unlink_google') {
    if (!window.confirm('Confirme esta opção. Cadastros e históricos comerciais vinculados serão preservados.')) return
    startTransition(async () => { const result = await deleteContact(contact.id, mode); setMessage(result.ok ? 'Operação de contato concluída.' : result.message ?? 'Não foi possível concluir a operação.'); if (result.ok) { setDeleting(null); refresh() } })
  }
  function toggleFavorite(contact: Contact) {
    if (!googleSyncEnabled && (contact.sync_preference === 'bidirectional' || (contact.google_contact_mappings?.length ?? 0) > 0)) {
      setMessage('Este contato tem vínculo ou operações Google anteriores. A integração está desabilitada; nenhum dado foi alterado.')
      return
    }
    startTransition(async () => { const result = await setContactFavorite(contact.id, !contact.is_favorite); setMessage(result.ok ? 'Favorito atualizado.' : result.message ?? 'Não foi possível atualizar o favorito.'); if (result.ok) refresh() })
  }
  function unlink(contact: Contact, type: 'customer' | 'lead' | 'accountant', id: string) {
    if (!window.confirm('Remover somente o vínculo? O cadastro comercial e seu histórico serão preservados.')) return
    startTransition(async () => { const result = await unlinkCommercialRecord(contact.id, type, id); setMessage(result.ok ? 'Vínculo removido.' : result.message); if (result.ok) { setDetail(null); refresh() } })
  }
  function addCategory() {
    startTransition(async () => {
      const result = await createContactCategory(categoryNameInput)
      if (result.ok) { setCategories(current => [...current, result.category]); setCategoryNameInput(''); setMessage('Categoria criada.') }
      else setMessage(result.message)
    })
  }
  function renameCategory() {
    const target = categories.find(item => item.id === category)
    if (!target) return
    startTransition(async () => { const result = await renameContactCategory(target.id, categoryEditName); if (result.ok) { setCategories(current => current.map(item => item.id === target.id ? { ...item, name: categoryEditName.trim() } : item)); setCategoryEditName(''); setMessage('Categoria atualizada.') } else setMessage(result.message) })
  }
  function archiveCategory() {
    const target = categories.find(item => item.id === category)
    if (!target || !window.confirm(`Arquivar a categoria “${target.name}”? Os contatos não serão excluídos.`)) return
    startTransition(async () => { const result = await archiveContactCategory(target.id); if (result.ok) { setCategories(current => current.filter(item => item.id !== target.id)); setCategory(''); setMessage('Categoria arquivada. Os contatos foram preservados.') } else setMessage(result.message) })
  }

  return <main className={styles.page}>
    <ContactsGoogleSync moduleReady={setupReady} />
    <header className={styles.header}>
      <div><p className="page-header-eyebrow">Relacionamento</p><h1 className="page-title">Contatos</h1><p className="page-subtitle">Agenda telefônica e comercial independente de clientes e leads.</p></div>
      <div className={styles.headerActions}>
        <ContactsImportExport categories={categories} setupReady={setupReady} query={query} category={category} source={source} sync={sync} selectedIds={[...selectedContactIds]} onImported={() => { refresh(); setSelectedContactIds(new Set()) }} />
        <button type="button" className="btn-base btn-primary btn-sm" disabled={!setupReady} onClick={() => setEditing(null)}>＋ Novo contato</button>
      </div>
    </header>

    {!setupReady && <div className={styles.notice} role="status">{setupError ?? 'As categorias não estão disponíveis. A agenda permanece em modo somente leitura até a inicialização ser concluída.'}</div>}
    {message && <div className={styles.notice} role="status"><span>{message}</span><button type="button" onClick={() => setMessage('')} aria-label="Fechar aviso">×</button></div>}
    {listError && <div className={styles.listError} role="alert"><span>{listError}</span><button type="button" className="btn-base btn-secondary btn-xs" onClick={refresh} disabled={loading}>Tentar carregar novamente</button></div>}

    <section className={styles.metrics} aria-label="Indicadores de contatos">
      {[['Total de contatos', metrics?.total], ['Sincronizados', metrics?.synced], ['Somente CRM', metrics?.local], ['Pendentes', metrics?.pending], ['Favoritos', metrics?.favorites]].map(([label, value]) => <article className={styles.metric} key={label as string}><span>{label}</span><strong>{value === undefined ? '—' : Number(value).toLocaleString('pt-BR')}</strong></article>)}
    </section>

    <section className={styles.panel}>
      <div className={styles.panelHeader}><h2>Agenda</h2><span>{data?.total === null || data?.total === undefined ? 'Total indisponível' : `${data.total.toLocaleString('pt-BR')} registros`}</span></div>
      <div className={styles.filters}>
        <label className={styles.search}><span aria-hidden="true">⌕</span><input value={query} onChange={event => { setQuery(event.target.value); setPage(1) }} placeholder="Nome, empresa, responsável, telefone ou e-mail" aria-label="Pesquisar contatos" />{query && <button type="button" onClick={() => setQuery('')} aria-label="Limpar pesquisa">×</button>}</label>
        <select value={category} onChange={event => { setCategory(event.target.value); setPage(1) }} aria-label="Filtrar categoria"><option value="">Todas as categorias</option>{categories.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select>
        <select value={source} onChange={event => { setSource(event.target.value); setPage(1) }} aria-label="Filtrar origem"><option value="">Todas as origens</option><option value="crm">CRM</option><option value="google">Google</option><option value="import">Importação</option></select>
        <select value={sync} onChange={event => { setSync(event.target.value); setPage(1) }} aria-label="Filtrar sincronização"><option value="">Todas as situações</option><option value="local_only">Somente local</option><option value="pending">Pendente</option><option value="synced">Sincronizado</option><option value="conflict">Conflito</option><option value="error">Erro</option></select>
        <button className={styles.refresh} type="button" onClick={refresh} disabled={loading} title="Atualizar lista" aria-label="Atualizar lista"><ContactActionIcon name="refresh" /></button>
      </div>
      <div className={styles.categoryTools}><span>Gerenciar categorias</span><input value={categoryNameInput} onChange={event => setCategoryNameInput(event.target.value)} maxLength={60} placeholder="Nova categoria" aria-label="Nome da nova categoria" /><button type="button" className={`btn-base btn-primary btn-xs ${styles.categoryAddButton}`} disabled={!setupReady || busy || !categoryNameInput.trim()} onClick={addCategory}><span aria-hidden="true">＋</span>Adicionar</button>{categories.find(item => item.id === category)?.can_manage && <><input value={categoryEditName} onChange={event => setCategoryEditName(event.target.value)} maxLength={60} placeholder={`Renomear ${categories.find(item => item.id === category)?.name}`} aria-label="Novo nome da categoria" /><button type="button" className="btn-base btn-secondary btn-xs" disabled={busy || !categoryEditName.trim()} onClick={renameCategory}>Renomear</button><button type="button" className="btn-base btn-secondary btn-xs" disabled={busy} onClick={archiveCategory}>Arquivar</button></>}</div>
      <div className={styles.list} aria-busy={loading}>
        {loading && <div className={styles.loading}>Atualizando contatos…</div>}
        {!loading && !rows.length && <div className={styles.empty}><strong>{query ? 'Nenhum contato encontrado' : 'Sua agenda ainda está vazia'}</strong><span>Cadastre contatos pessoais ou comerciais sem criar um cliente ou lead.</span><button type="button" className="btn-base btn-primary btn-sm" disabled={!setupReady} onClick={() => setEditing(null)}>＋ Novo contato</button></div>}
        {rows.map(contact => {
          const methods = methodsOf(contact)
          const email = methods.find(method => method.kind === 'email' && method.is_primary)?.value ?? methods.find(method => method.kind === 'email')?.value
          const phone = methods.find(method => method.kind === 'phone' && method.is_primary)?.value ?? methods.find(method => method.kind === 'phone')?.value
          const hue = hueFor(email || phone || contact.display_name)
          const tags = (contact.crm_contact_tag_links ?? []).flatMap(tagLink => { const value = tagLink.crm_contact_tags; return Array.isArray(value) ? value.map(v => v.name) : value?.name ? [value.name] : [] })
          return <article className={styles.contactCard} key={contact.id}>
            <button className={styles.avatar} style={{ ['--avatar-hue' as string]: String(hue) } as React.CSSProperties} onClick={() => setDetail(contact)} aria-label={`Ver ${contact.display_name}`}>{initials(contact.display_name)}</button>
            <div className={styles.identity}><button className={styles.name} type="button" onClick={() => setDetail(contact)}>{contact.display_name}</button><span>{contact.organization_name || categoryName(contact) || 'Contato'}</span>{contact.responsible_name && <small>{contact.responsible_name}{contact.job_title ? ` · ${contact.job_title}` : ''}</small>}<div className={styles.channels}>{phone && <a href={`tel:${phone}`} title="Ligar">{phone}</a>}{email && <button type="button" onClick={() => setChannelContact(contact)} title="Escolher e-mail">{email}</button>}</div>{tags.length > 0 && <div className={styles.tags}>{tags.map(tag => <span key={tag}>{tag}</span>)}</div>}</div>
            <div className={styles.badges}><span className={styles.categoryBadge}>{categoryName(contact) ?? 'Sem categoria'}</span><span className={contact.visibility === 'company' ? styles.sharedBadge : styles.privateBadge}>{contact.visibility === 'company' ? 'Compartilhado' : 'Privado'}</span>{contact.sync_status === 'pending' && <span className={styles.pendingBadge}>Pendente Google</span>}</div>
            <div className={styles.actions}>
              <label className={styles.selectContact} title="Selecionar para exportação"><input type="checkbox" checked={selectedContactIds.has(contact.id)} onChange={event => setSelectedContactIds(current => { const next = new Set(current); if (event.target.checked) next.add(contact.id); else next.delete(contact.id); return next })} aria-label={`Selecionar ${contact.display_name} para exportação`} /></label>
              <button className={styles.actionFavorite} type="button" title={contact.is_favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'} aria-label={`${contact.is_favorite ? 'Remover dos favoritos de' : 'Adicionar aos favoritos de'} ${contact.display_name}`} aria-pressed={contact.is_favorite} disabled={busy} onClick={() => toggleFavorite(contact)}><ContactActionIcon name="star" /></button>
              {phone && <button className={styles.actionCopy} type="button" title="Copiar telefone principal" aria-label={`Copiar telefone principal de ${contact.display_name}`} disabled={busy} onClick={() => void navigator.clipboard.writeText(phone).then(() => setMessage('Telefone copiado.')).catch(() => setMessage('Não foi possível copiar o telefone.'))}><ContactActionIcon name="copy" /></button>}
              {email && <button className={styles.actionCopy} type="button" title="Copiar e-mail principal" aria-label={`Copiar e-mail principal de ${contact.display_name}`} disabled={busy} onClick={() => void navigator.clipboard.writeText(email).then(() => setMessage('E-mail copiado.')).catch(() => setMessage('Não foi possível copiar o e-mail.'))}><ContactActionIcon name="copy" /></button>}
              {email && <button className={styles.actionEmail} type="button" onClick={() => setChannelContact(contact)} title="Escrever e-mail" aria-label={`Escrever e-mail para ${contact.display_name}`}><ContactActionIcon name="email" /></button>}
              {methods.some(method => method.kind === 'phone' && whatsappNumber(method.value)) && <button className={styles.actionWhatsApp} type="button" onClick={() => setChannelContact(contact)} title="Abrir WhatsApp" aria-label={`Abrir WhatsApp para ${contact.display_name}`}><ContactActionIcon name="whatsapp" /></button>}
              <button className={styles.actionView} type="button" title="Visualizar contato" aria-label={`Visualizar contato ${contact.display_name}`} onClick={() => setDetail(contact)}><ContactActionIcon name="view" /></button>
              <button className={styles.actionEdit} type="button" title="Editar contato" aria-label={`Editar contato ${contact.display_name}`} onClick={() => editContact(contact)}><ContactActionIcon name="edit" /></button><button className={styles.actionDelete} type="button" title="Excluir contato" aria-label={`Excluir contato ${contact.display_name}`} onClick={() => removeContact(contact)}><ContactActionIcon name="delete" /></button>
            </div>
          </article>
        })}
      </div>
      <footer className={styles.pagination}><span>{data?.total === null || data?.total === undefined ? 'Total indisponível' : `Página ${page} de ${totalPages}`}</span><label>Por página <select value={size} onChange={event => { setSize(Number(event.target.value)); setPage(1) }}>{PAGE_SIZES.map(value => <option key={value}>{value}</option>)}</select></label><div><button type="button" disabled={page <= 1 || loading} onClick={() => setPage(1)}>«</button><button type="button" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>‹</button><strong>{page}</strong><button type="button" disabled={page >= totalPages || loading} onClick={() => setPage(value => value + 1)}>›</button><button type="button" disabled={page >= totalPages || loading} onClick={() => setPage(totalPages)}>»</button></div></footer>
    </section>
    {deleting && <div className={styles.overlay}><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="delete-contact-title"><header><div>{googleSyncEnabled ? <p>Agenda e Google</p> : <p>Agenda local</p>}<h2 id="delete-contact-title">Opções para {deleting.display_name}</h2></div><button type="button" onClick={() => setDeleting(null)} aria-label="Fechar">×</button></header><div className={styles.detailBody}><p>Os registros comerciais vinculados nunca serão excluídos.</p><button className="btn-base btn-secondary btn-sm" disabled={busy} onClick={() => confirmDelete(deleting, 'crm_only')}>Remover somente do CRM</button>{googleSyncEnabled && deleting.google_contact_mappings?.some(item => item.source === 'contacts' && item.sync_enabled && !item.suppressed) && <><button className="btn-base btn-secondary btn-sm" disabled={busy} onClick={() => confirmDelete(deleting, 'crm_and_google')}>Remover do CRM e Google</button><button className="btn-base btn-secondary btn-sm" disabled={busy} onClick={() => confirmDelete(deleting, 'unlink_google')}>Desvincular e manter nos dois</button></>}</div><footer><button className="btn-base btn-secondary btn-sm" onClick={() => setDeleting(null)}>Cancelar</button></footer></section></div>}
    {editing !== false && <ContactEditor categories={categories} initial={editing ? editValue : EMPTY} busy={busy} googleSyncEnabled={googleSyncEnabled} syncLocked={editSyncLocked} onClose={() => setEditing(false)} onSaved={refreshWarning => { setEditing(false); setMessage(refreshWarning ? 'Contato salvo. A lista pode não ter atualizado; use Atualizar lista para conferir.' : 'Contato salvo.'); refresh() }} />}
    {detail && <ContactDetail contact={detail} onClose={() => setDetail(null)} onEdit={() => editContact(detail)} onChannels={() => setChannelContact(detail)} onUnlink={(type,id) => unlink(detail,type,id)} />}
    {channelContact && <ChannelPicker contact={channelContact} onClose={() => setChannelContact(null)} />}
  </main>
}

function ContactEditor({ categories, initial, busy, googleSyncEnabled, syncLocked, onClose, onSaved }: { categories: Category[]; initial: ContactInput | null; busy: boolean; googleSyncEnabled: boolean; syncLocked: boolean; onClose: () => void; onSaved: (refreshWarning?: boolean) => void }) {
  const [form, setForm] = useState<ContactInput>(() => ({ ...(initial ?? EMPTY), categoryId: resolveContactCategoryId(initial?.categoryId, categories) }))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [tagText, setTagText] = useState((initial?.tags ?? []).join(', '))
  const [linkQuery, setLinkQuery] = useState('')
  const [linkLookup, setLinkLookup] = useState<{ query: string; options: CrmOption[]; error: string }>({ query: '', options: [], error: '' })
  const linkOptions = linkLookup.query === linkQuery.trim() ? linkLookup.options : []
  const linkError = linkLookup.query === linkQuery.trim() ? linkLookup.error : ''
  useEffect(() => {
    const term = linkQuery.trim()
    if (term.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => { void fetch(`/api/contacts/commercial-options?q=${encodeURIComponent(term)}`, { cache: 'no-store', signal: controller.signal }).then(async response => { const body = await response.json().catch(() => ({})); return response.ok ? body : { lookupError: contactsErrorMessage(body.error) } }).then(data => setLinkLookup({ query: term, options: data.lookupError ? [] : data.options ?? [], error: data.lookupError ?? '' })).catch(() => { if (!controller.signal.aborted) setLinkLookup({ query: term, options: [], error: contactsErrorMessage('contacts_communication_failed') }) }) }, 300)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [linkQuery])
  function field<K extends keyof ContactInput>(key: K, value: ContactInput[K]) { setForm(current => ({ ...current, [key]: value })) }
  function setMethod(index: number, value: Partial<ContactInput['methods'][number]>) { setForm(current => {
    const previous = current.methods[index]
    const primaryKind = value.kind ?? previous?.kind
    return { ...current, methods: current.methods.map((method, item) => item === index ? { ...method, ...value } : (value.primary || (value.kind && previous?.primary)) && method.kind === primaryKind ? { ...method, primary: false } : method) }
  }) }
  function addMethod(kind: 'phone' | 'email') { setForm(current => ({ ...current, methods: [...current.methods, { kind, value: '', primary: false, whatsapp: false }] })) }
  function removeMethod(index: number) { setForm(current => ({ ...current, methods: current.methods.filter((_, item) => item !== index) })) }
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    if (syncLocked) { setError('Este contato tem vínculo ou operações Google anteriores. A integração está desabilitada; nenhum dado foi alterado.'); return }
    const categoryId = resolveContactCategoryId(form.categoryId, categories)
    if (!categoryId) { setError('Selecione uma categoria disponível.'); return }
    const tags = tagText.split(',').map(tag => tag.trim()).filter(Boolean)
    setSaving(true)
    try {
      const result = await saveContact({ ...form, categoryId, tags })
      if (result.ok) onSaved(result.refreshWarning)
      else setError(result.message)
    } catch {
      setError('Não foi possível confirmar o salvamento. Atualize a agenda antes de tentar novamente; o contato pode ter sido gravado.')
    } finally {
      setSaving(false)
    }
  }
  return <div className={styles.overlay} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="contact-editor-title"><header><div><p>Agenda local</p><h2 id="contact-editor-title">{form.id ? 'Editar contato' : 'Novo contato'}</h2></div><button type="button" onClick={onClose} aria-label="Fechar">×</button></header>
    <form onSubmit={submit}>
      {syncLocked && <p className={styles.formError} role="alert">Este contato tem vínculo ou operações Google anteriores. A integração está desabilitada; nenhum dado será alterado.</p>}
      <div className={styles.formGrid}>
        <section className={`${styles.formSection} ${styles.span2}`}>
          <h3>Identificação</h3>
          <div className={styles.formSectionGrid}>
            <label className={styles.span2}>Nome do cliente, empresa ou contato<input required maxLength={180} value={form.displayName} onChange={event => field('displayName', event.target.value)} autoFocus /></label>
            <label>Empresa<input maxLength={180} value={form.organizationName} onChange={event => field('organizationName', event.target.value)} /></label>
            <label>Pessoa responsável<input maxLength={180} value={form.responsibleName} onChange={event => field('responsibleName', event.target.value)} /></label>
            <label>Cargo<input maxLength={120} value={form.jobTitle} onChange={event => field('jobTitle', event.target.value)} /></label>
            <label>Departamento<input maxLength={120} value={form.department} onChange={event => field('department', event.target.value)} /></label>
          </div>
        </section>
        <section className={`${styles.formSection} ${styles.span2}`}>
          <h3>Classificação e visibilidade</h3>
          <div className={styles.formSectionGrid}>
            <label>Categoria<select required value={form.categoryId} onChange={event => field('categoryId', event.target.value)}>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Visibilidade<select value={form.visibility} onChange={event => field('visibility', event.target.value as 'private' | 'company')}><option value="private">Privado (somente você)</option><option value="company">Compartilhar com a empresa</option></select></label>
            <label className={styles.check}><input type="checkbox" checked={form.favorite} onChange={event => field('favorite', event.target.checked)} />Favorito</label>
            {googleSyncEnabled ? <label>Preferência Google<select value={form.syncPreference} onChange={event => field('syncPreference', event.target.value as ContactInput['syncPreference'])}><option value="local_only">Somente CRM</option><option value="bidirectional">Sincronização bidirecional</option></select><small>Apenas contatos bidirecionais dependem de autorização Google.</small></label> : <p className={styles.formHint}>Somente CRM. A integração Google está desabilitada.</p>}
          </div>
        </section>
        <section className={`${styles.formSection} ${styles.span2}`}>
          <h3>Vínculo comercial</h3>
          <label>Cliente, lead ou contador<input value={linkQuery} onChange={event => setLinkQuery(event.target.value)} placeholder="Pesquisar cadastro comercial" /></label>
          {form.linkType && form.linkId && <p className={styles.selectedLink}>Vínculo selecionado: {form.linkType} · {form.linkId}<button type="button" onClick={() => { field('linkType', undefined); field('linkId', undefined) }}>Remover vínculo</button></p>}
          {linkError && <small className={styles.formHint} role="status">{linkError}</small>}
          <div className={styles.linkOptions}>{linkOptions.map(option => <button type="button" key={`${option.type}:${option.id}`} onClick={() => { field('linkType', option.type); field('linkId', option.id); setLinkQuery(option.label); setLinkLookup({ query: '', options: [], error: '' }) }}>{option.type === 'customer' ? 'Cliente' : option.type === 'lead' ? 'Lead' : 'Contador'} · {option.label}</button>)}</div>
        </section>
        <section className={`${styles.formSection} ${styles.span2} ${styles.methods}`}>
          <div className={styles.sectionHeading}><h3>Telefones e e-mails</h3><div><button type="button" onClick={() => addMethod('phone')}>＋ Telefone</button><button type="button" onClick={() => addMethod('email')}>＋ E-mail</button></div></div>
          {form.methods.map((method, index) => <div className={styles.methodRow} key={index}>
            <select aria-label="Tipo de contato" value={method.kind} onChange={event => setMethod(index, { kind: event.target.value as 'phone' | 'email', whatsapp: false })}><option value="phone">Telefone</option><option value="email">E-mail</option></select>
            <input aria-label={method.kind === 'phone' ? 'Telefone' : 'E-mail'} required={false} value={method.value} placeholder={method.kind === 'phone' ? '(00) 00000-0000' : 'nome@empresa.com'} onChange={event => setMethod(index, { value: event.target.value })} />
            <input aria-label="Identificação" value={method.label ?? ''} placeholder="Rótulo" maxLength={40} onChange={event => setMethod(index, { label: event.target.value })} />
            <label className={styles.check}><input type="checkbox" checked={Boolean(method.primary)} onChange={event => setMethod(index, { primary: event.target.checked })} />Principal</label>
            {method.kind === 'phone' && <label className={styles.check}><input type="checkbox" checked={Boolean(method.whatsapp)} onChange={event => setMethod(index, { whatsapp: event.target.checked })} />WhatsApp</label>}
            <button className={styles.removeMethod} type="button" onClick={() => removeMethod(index)} aria-label="Remover canal">×</button>
          </div>)}
        </section>
        <section className={`${styles.formSection} ${styles.span2}`}>
          <h3>Etiquetas e observações</h3>
          <div className={styles.formSectionGrid}>
            <label className={styles.span2}>Etiquetas separadas por vírgula<input value={tagText} onChange={event => setTagText(event.target.value)} placeholder="Ex.: renovação, região sul" /></label>
            <label className={styles.span2}>Observações<textarea maxLength={10000} rows={3} value={form.notes} onChange={event => field('notes', event.target.value)} /></label>
          </div>
        </section>
      </div>
      {error && <p className={styles.formError} role="alert">{error}</p>}
      <footer><button type="button" className="btn-base btn-secondary btn-sm" onClick={onClose}>Cancelar</button><button type="submit" className="btn-base btn-primary btn-sm" disabled={busy || saving || !categories.length || syncLocked}>{saving ? 'Salvando…' : 'Salvar contato'}</button></footer>
    </form>
  </section></div>
}

function ContactDetail({ contact, onClose, onEdit, onChannels, onUnlink }: { contact: Contact; onClose: () => void; onEdit: () => void; onChannels: () => void; onUnlink: (type: 'customer' | 'lead' | 'accountant', id: string) => void }) {
  useEffect(() => { const listener = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }; window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener) }, [onClose])
  const links = contact.crm_contact_links ?? []
  return <div className={styles.overlay} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="contact-detail-title"><header><div><p>{categoryName(contact) ?? 'Contato'}</p><h2 id="contact-detail-title">{contact.display_name}</h2></div><button type="button" onClick={onClose} aria-label="Fechar">×</button></header><div className={styles.detailBody}>{contact.organization_name && <p><strong>Empresa</strong>{contact.organization_name}</p>}{contact.responsible_name && <p><strong>Responsável</strong>{contact.responsible_name}{contact.job_title ? ` · ${contact.job_title}` : ''}</p>}{methodsOf(contact).map(method => <p key={method.id}><strong>{method.kind === 'phone' ? method.is_whatsapp ? 'WhatsApp' : 'Telefone' : 'E-mail'}</strong>{method.value}</p>)}{links.map((link,index)=>{const type=link.customer_id?'customer':link.lead_id?'lead':'accountant';const label=type==='customer'?'Cliente':type==='lead'?'Lead':'Contador';const id=link.customer_id??link.lead_id??link.accountant_id??'';const targetName=contactCommercialLinkName(link);const href=link.customer_id?`/clientes/${id}`:link.lead_id?`/leads/${id}`:`/contadores?edit=${id}#cadastro`;return <p key={index}><strong>Vínculo · {label}</strong><span className="ml-2">{targetName||id}</span><a href={href} className="ml-2 text-blue hover:underline">Abrir cadastro</a><button type="button" className="ml-3 text-xs text-red-700" onClick={()=>onUnlink(type,id)}>Remover vínculo</button></p>})}{contact.notes && <p><strong>Observações</strong>{contact.notes}</p>}</div><footer><button className="btn-base btn-secondary btn-sm" type="button" onClick={onClose}>Fechar</button><button className="btn-base btn-primary btn-sm" type="button" onClick={onChannels}>E-mail / WhatsApp</button><button className="btn-base btn-primary btn-sm" type="button" onClick={onEdit}>Editar contato</button></footer></section></div>
}

function ChannelPicker({ contact, onClose }: { contact: Contact; onClose: () => void }) {
  const [copyStatus, setCopyStatus] = useState('')
  const methods = methodsOf(contact)
  const emails = methods.filter(method => method.kind === 'email')
  const phones = methods.filter(method => method.kind === 'phone' && whatsappNumber(method.value))
  const writeEmail = (value: string) => { window.location.assign(`/email?compose=1&to=${encodeURIComponent(value)}`) }
  const openWhatsApp = (value: string) => { const digits = whatsappNumber(value); if (digits) window.open(`https://wa.me/${digits}`, '_blank', 'noopener,noreferrer') }
  return <div className={styles.overlay} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="contact-channel-title"><header><div><p>Escolha um canal</p><h2 id="contact-channel-title">{contact.display_name}</h2></div><button type="button" onClick={onClose} aria-label="Fechar">&times;</button></header><div className={styles.detailBody}><strong>E-mail</strong>{emails.length ? emails.map(method => <div className={styles.channelChoice} key={method.id ?? method.value}><button className={styles.actionEmail} type="button" onClick={() => writeEmail(method.value)}>{(method.label ? method.label + " · " : "") + method.value}</button><button className={styles.actionCopy} type="button" onClick={() => void navigator.clipboard.writeText(method.value).then(() => setCopyStatus("E-mail copiado.")).catch(() => setCopyStatus("Falha ao copiar o e-mail."))}>Copiar</button></div>) : <p>Não há e-mail cadastrado. A Central de E-mails orientará a conexão se necessário.</p>}<strong className="mt-4 block">Telefones</strong>{phones.length ? phones.map(method => <div className={styles.channelChoice} key={method.id ?? method.value}><span>{(method.label ? method.label + " · " : "") + method.value}</span><a className={styles.actionCall} href={"tel:" + method.value.replace(/[^\d+]/g, "")}>Ligar</a><button className={styles.actionCopy} type="button" onClick={() => void navigator.clipboard.writeText(method.value).then(() => setCopyStatus("Telefone copiado.")).catch(() => setCopyStatus("Falha ao copiar o telefone."))}>Copiar</button><button className={styles.actionWhatsApp} type="button" onClick={() => openWhatsApp(method.value)}>WhatsApp</button></div>) : <p>Nenhum telefone em formato válido.</p>}{copyStatus && <p role="status">{copyStatus}</p>}</div><footer><button type="button" className="btn-base btn-secondary btn-sm" onClick={onClose}>Fechar</button></footer></section></div>
}
