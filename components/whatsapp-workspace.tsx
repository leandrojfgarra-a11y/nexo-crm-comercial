'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useFormStatus } from 'react-dom'
import { addWhatsAppInteraction } from '@/app/whatsapp/actions'
import { repairMojibake } from '@/lib/text-encoding'
import { messageForLeadStatus } from '@/lib/whatsapp-messages'
import styles from './whatsapp-workspace.module.css'

type RecentActivity = { id: string; title: string; details: string; createdAt: string }
export type WhatsAppLead = {
  id: string; personId: string; name: string; legalName: string; phone: string; email: string; activity: string;
  openedAt: string; status: string; sellerId: string; sellerName: string; productId: string; productName: string;
  createdAt: string; activities: RecentActivity[]
}
type Product = { id: string; name: string }
type Filters = { search: string; status: string; sellerId: string; productId: string; activity: string }
type SavedView = { id: string; name: string; filters: Filters }
type Props = { contacts: WhatsAppLead[]; products: Product[]; loadError: boolean; notice: { tone: 'success' | 'error'; text: string } | null }

const emptyFilters: Filters = { search: '', status: 'all', sellerId: 'all', productId: 'all', activity: 'all' }
const builtInViews: SavedView[] = [
  { id: 'all', name: 'Todos os leads', filters: emptyFilters },
  { id: 'new', name: 'Novos', filters: { ...emptyFilters, status: 'new' } },
  { id: 'contacted', name: 'Contatados', filters: { ...emptyFilters, status: 'contacted' } },
  { id: 'qualified', name: 'Qualificados', filters: { ...emptyFilters, status: 'qualified' } },
  { id: 'unassigned', name: 'Sem vendedor', filters: { ...emptyFilters, sellerId: 'unassigned' } },
]
const statusNames: Record<string, string> = { new: 'Novo', contacted: 'Contatado', qualified: 'Qualificado', converted: 'Convertido', lost: 'Perdido' }
const localDate = (value: string) => value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : ''
const phoneForWhatsApp = (value: string) => {
  let digits = value.replace(/\D/g, '')
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`
  return digits.length >= 12 && digits.length <= 15 ? digits : ''
}

const statusStyles: Record<string, string> = {
  new: styles.statusNew,
  contacted: styles.statusContacted,
  qualified: styles.statusQualified,
  converted: styles.statusConverted,
  lost: styles.statusLost,
}

function Initials({ value }: { value: string }) {
  const initials = value.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]?.toLocaleUpperCase('pt-BR')).join('') || 'L'
  return <span className={styles.avatar} aria-hidden="true">{initials}</span>
}

function SaveInteractionButton() {
  const { pending } = useFormStatus()
  return <button type="submit" disabled={pending} className={styles.saveInteraction}><WorkspaceIcon name="message" />{pending ? 'Salvando interação…' : 'Salvar interação'}</button>
}

function WorkspaceIcon({ name }: { name: 'whatsapp' | 'search' | 'clear' | 'contact' | 'message' | 'history' | 'close' | 'spark' }) {
  const paths: Record<typeof name, string> = {
    whatsapp: 'M20.5 11.5a8.5 8.5 0 0 1-12.57 7.45L3 20l1.05-4.93A8.5 8.5 0 1 1 20.5 11.5ZM8 8.5c.7 2.2 2.3 3.8 4.5 4.5l1.3-1.2 2 .8-.2 1.8c-4.2.4-8.3-3.7-7.9-7.9l1.8-.2.8 2Z',
    search: 'm20 20-4.4-4.4M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
    clear: 'M18 6 6 18M6 6l12 12',
    contact: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
    message: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z',
    history: 'M3 12a9 9 0 1 0 2.6-6.4L3 8M3 3v5h5M12 7v5l3 2',
    close: 'M18 6 6 18M6 6l12 12',
    spark: 'm12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16Z',
  }
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={styles.icon}><path d={paths[name]} /></svg>
}

export function WhatsAppWorkspace({ contacts, products, loadError, notice }: Props) {
  const [savedViews, setSavedViews] = useState<SavedView[]>([])
  const [activeViewId, setActiveViewId] = useState('all')
  const [filters, setFilters] = useState<Filters>(emptyFilters)
  const [viewName, setViewName] = useState('')
  const [expandedLead, setExpandedLead] = useState<string | null>(null)
  useEffect(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('nexo-whatsapp-saved-views') || '[]')
      if (Array.isArray(parsed)) setSavedViews(parsed.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.filters))
    } catch { setSavedViews([]) }
  }, [])
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const interactionTriggerRef = useRef<HTMLButtonElement | null>(null)
  const restoreInteractionFocusRef = useRef(false)
  const views = useMemo(() => [...builtInViews, ...savedViews], [savedViews])
  const activities = useMemo(() => [...new Set(contacts.map(contact => contact.activity).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [contacts])
  const sellers = useMemo(() => [...new Map(contacts.filter(contact => contact.sellerId).map(contact => [contact.sellerId, contact.sellerName])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [contacts])
  const counts = useMemo(() => contacts.reduce((result, contact) => {
    if (contact.status === 'new') result.new += 1
    if (contact.status === 'contacted') result.contacted += 1
    if (contact.status === 'qualified') result.qualified += 1
    return result
  }, { new: 0, contacted: 0, qualified: 0 }), [contacts])
  const filtered = useMemo(() => contacts.filter(contact => {
    const query = filters.search.trim().toLocaleLowerCase('pt-BR')
    if (query && [contact.name, contact.legalName, contact.phone, contact.email, contact.activity, contact.productName].every(value => !repairMojibake(value).toLocaleLowerCase('pt-BR').includes(query))) return false
    if (filters.status !== 'all' && contact.status !== filters.status) return false
    if (filters.sellerId === 'unassigned' && contact.sellerId) return false
    if (filters.sellerId !== 'all' && filters.sellerId !== 'unassigned' && contact.sellerId !== filters.sellerId) return false
    if (filters.productId !== 'all' && contact.productId !== filters.productId) return false
    if (filters.activity !== 'all' && contact.activity !== filters.activity) return false
    return true
  }), [contacts, filters])

  function changeFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setActiveViewId('manual')
    setFilters(current => ({ ...current, [key]: value }))
  }

  function selectView(view: SavedView) {
    setActiveViewId(view.id)
    setFilters(view.filters)
  }

  function clearFilters() {
    setActiveViewId('all')
    setFilters(emptyFilters)
  }

  function closeInteraction(restoreFocus = false) {
    restoreInteractionFocusRef.current = restoreFocus
    setExpandedLead(null)
  }

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % views.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + views.length) % views.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = views.length - 1
    else return
    event.preventDefault()
    tabRefs.current[nextIndex]?.focus()
    selectView(views[nextIndex])
  }

  useEffect(() => {
    if (!expandedLead && restoreInteractionFocusRef.current) {
      interactionTriggerRef.current?.focus()
      restoreInteractionFocusRef.current = false
    }
  }, [expandedLead])

  function saveCurrentView() {
    const name = viewName.trim()
    if (!name || name.length > 40) return
    const view = { id: crypto.randomUUID(), name, filters: { ...filters } }
    const next = [...savedViews, view]
    setSavedViews(next)
    localStorage.setItem('nexo-whatsapp-saved-views', JSON.stringify(next))
    setViewName('')
    setActiveViewId(view.id)
  }

  function removeView(id: string) {
    const next = savedViews.filter(view => view.id !== id)
    setSavedViews(next)
    localStorage.setItem('nexo-whatsapp-saved-views', JSON.stringify(next))
    if (activeViewId === id) selectView(builtInViews[0])
  }

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div className={styles.headerTitle}>
        <span className={styles.headerIcon}><WorkspaceIcon name="whatsapp" /></span>
        <div>
          <p className={styles.eyebrow}>Relacionamento · atendimento comercial</p>
          <h1 className={styles.title}>Central de WhatsApp</h1>
          <p className={styles.subtitle}>Acompanhe contatos e registre o resultado de cada conversa.</p>
        </div>
      </div>
      <span className={styles.freeBadge}>WhatsApp Web · gratuito</span>
    </header>

    <div className={styles.infoNotice} role="note">
      <WorkspaceIcon name="spark" />
      <p>As conversas abrem no WhatsApp Web. O CRM não envia nem lê mensagens; registre as interações manualmente.</p>
    </div>

    <section className={styles.metrics} aria-label="Indicadores dos leads carregados">
      <article className={styles.metricCard}><span className={styles.metricIcon}><WorkspaceIcon name="contact" /></span><div><p>Leads carregados</p><strong>{contacts.length}</strong></div></article>
      <article className={styles.metricCard}><span className={`${styles.metricIcon} ${styles.metricNew}`}><span aria-hidden="true" /></span><div><p>Novos</p><strong>{counts.new}</strong></div></article>
      <article className={styles.metricCard}><span className={`${styles.metricIcon} ${styles.metricContacted}`}><WorkspaceIcon name="message" /></span><div><p>Contatados</p><strong>{counts.contacted}</strong></div></article>
      <article className={styles.metricCard}><span className={`${styles.metricIcon} ${styles.metricQualified}`}><WorkspaceIcon name="spark" /></span><div><p>Qualificados</p><strong>{counts.qualified}</strong></div></article>
    </section>
    <p className={styles.scopeNote}>Indicadores calculados sobre os leads carregados nesta página, limitados aos 1.000 mais recentes com pessoa vinculada.</p>

    {notice && <p role={notice.tone === 'success' ? 'status' : 'alert'} className={`${styles.notice} ${notice.tone === 'success' ? styles.noticeSuccess : styles.noticeError}`}>{notice.text}</p>}
    {loadError && <p role="alert" className={`${styles.notice} ${styles.noticeError}`}>Não foi possível carregar todos os leads ou o histórico de interações.</p>}

    <section className={styles.listPanel} aria-label="Lista de leads para contato">
      <div className={styles.panelHeading}>
        <div><h2>Contatos para acompanhar</h2><p>Filtre sua lista e abra a próxima conversa.</p></div>
        <span className={styles.resultCount}>{filtered.length} de {contacts.length} leads</span>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Visualizações de contatos">
        {views.map((view, index) => {
          const tabId = `whatsapp-view-${view.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`
          return <div className={styles.tabItem} key={view.id}>
            <button ref={element => { tabRefs.current[index] = element }} id={tabId} type="button" role="tab" aria-selected={activeViewId === view.id} aria-controls="whatsapp-contact-panel" tabIndex={activeViewId === view.id || (activeViewId === 'manual' && index === 0) ? 0 : -1} onKeyDown={event => handleTabKeyDown(event, index)} onClick={() => selectView(view)} className={`${styles.tab} ${activeViewId === view.id ? styles.tabActive : ''}`}>{view.name}</button>
            {savedViews.some(item => item.id === view.id) && <button type="button" aria-label={`Excluir visualização ${view.name}`} onClick={() => removeView(view.id)} className={styles.removeTab}><WorkspaceIcon name="close" /></button>}
          </div>
        })}
      </div>

      <div className={styles.filters}>
        <label className={`${styles.field} ${styles.searchField}`}>
          <span>Pesquisar contato</span>
          <span className={styles.searchControl}><WorkspaceIcon name="search" /><input type="search" value={filters.search} onChange={event => changeFilter('search', event.target.value)} placeholder="Nome, telefone ou e-mail" aria-label="Pesquisar por nome, telefone ou e-mail" />{filters.search && <button type="button" onClick={() => changeFilter('search', '')} aria-label="Limpar pesquisa"><WorkspaceIcon name="clear" /></button>}</span>
        </label>
        <label className={styles.field}><span>Situação</span><select value={filters.status} onChange={event => changeFilter('status', event.target.value)}><option value="all">Todas</option>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
        <label className={styles.field}><span>Vendedor</span><select value={filters.sellerId} onChange={event => changeFilter('sellerId', event.target.value)}><option value="all">Todos</option><option value="unassigned">Sem vendedor</option>{sellers.map(seller => <option key={seller.id} value={seller.id}>{seller.name}</option>)}</select></label>
        <label className={styles.field}><span>Produto ou serviço</span><select value={filters.productId} onChange={event => changeFilter('productId', event.target.value)}><option value="all">Todos</option>{products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
        <label className={styles.field}><span>Atividade</span><select value={filters.activity} onChange={event => changeFilter('activity', event.target.value)}><option value="all">Todas</option>{activities.map(activity => <option key={activity} value={activity}>{repairMojibake(activity)}</option>)}</select></label>
        <button type="button" className={styles.clearButton} onClick={clearFilters}><WorkspaceIcon name="clear" />Limpar filtros</button>
      </div>

      <div className={styles.savedViewToolbar}>
        <form className={styles.saveViewForm} onSubmit={event => { event.preventDefault(); saveCurrentView() }}>
          <label htmlFor="whatsapp-view-name">Nova visualização</label>
          <input id="whatsapp-view-name" value={viewName} onChange={event => setViewName(event.target.value)} maxLength={40} placeholder="Nome da aba personalizada" />
          <button type="submit" disabled={!viewName.trim()} className={styles.saveViewButton}>Salvar filtros</button>
        </form>
        <p className={styles.viewHint}>As visualizações personalizadas ficam salvas neste navegador.</p>
      </div>

      <div id="whatsapp-contact-panel" role="tabpanel" aria-labelledby={views.find(view => view.id === activeViewId) ? `whatsapp-view-${activeViewId}` : undefined} aria-label={activeViewId === 'manual' ? 'Resultados dos filtros atuais' : undefined} tabIndex={0} className={styles.contactList}>
        {!filtered.length ? <div className={styles.emptyState}>
          <span className={styles.emptyIcon}><WorkspaceIcon name="contact" /></span>
          <h3>{contacts.length ? 'Nenhum contato corresponde aos filtros' : 'Ainda não há leads para acompanhar'}</h3>
          <p>{contacts.length ? 'Ajuste a pesquisa ou limpe os filtros para ver os contatos disponíveis.' : 'Os leads precisam ter uma pessoa vinculada para aparecer nesta central.'}</p>
          {contacts.length > 0 && <button type="button" className={styles.clearButton} onClick={clearFilters}>Limpar filtros</button>}
        </div> : filtered.map(contact => {
          const phone = phoneForWhatsApp(contact.phone)
          const message = messageForLeadStatus(contact.status, { contactName: contact.legalName || contact.name, companyName: contact.name, activity: contact.activity, productName: contact.productName })
          const whatsappHref = phone ? `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(message)}` : null
          const primaryName = contact.legalName || contact.name
          const tradeName = contact.name && contact.name.trim().toLocaleLowerCase('pt-BR') !== primaryName.trim().toLocaleLowerCase('pt-BR') ? contact.name : ''
          const latestActivity = contact.activities[0]
          const statusLabel = statusNames[contact.status] || contact.status
          const statusClass = statusStyles[contact.status] || styles.statusOther
          return <article key={contact.id} className={styles.contactRow}>
            <div className={styles.identity}>
              <Initials value={primaryName} />
              <div className={styles.identityText}><Link href={`/leads/${contact.id}`} className={styles.contactName}>{primaryName}</Link>{tradeName && <p className={styles.tradeName}>Fantasia: {tradeName}</p>}</div>
            </div>
            <div className={styles.contactDetails}>
              <p><span className={styles.detailLabel}>Telefone</span>{contact.phone || 'Não informado'}</p>
              <p><span className={styles.detailLabel}>E-mail</span>{contact.email || 'Não informado'}</p>
            </div>
            <div className={styles.businessDetails}>
              <p><span className={styles.detailLabel}>Atividade</span>{repairMojibake(contact.activity) || 'Não informada'}</p>
              <p><span className={styles.detailLabel}>Interesse</span>{repairMojibake(contact.productName) || 'Sem produto indicado'}</p>
            </div>
            <div className={styles.leadDetails}>
              <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
              <p><span className={styles.detailLabel}>Responsável</span>{contact.sellerName || 'Sem vendedor'}</p>
              <p><span className={styles.detailLabel}>Lead desde</span>{localDate(contact.createdAt)}</p>
            </div>
            <div className={styles.latestActivity}>
              <p><span className={styles.detailLabel}>Última interação</span>{latestActivity?.title || 'Nenhuma interação registrada'}</p>
              {latestActivity && <time dateTime={latestActivity.createdAt}>{localDate(latestActivity.createdAt)}</time>}
            </div>
            <div className={styles.actions}>
              <Link href={`/leads/${contact.id}`} className={`${styles.actionButton} ${styles.actionSecondary}`} aria-label={`Abrir ficha de ${primaryName}`}><WorkspaceIcon name="contact" /><span>Abrir ficha</span></Link>
              {whatsappHref ? <a href={whatsappHref} target="_blank" rel="noopener noreferrer" data-nexo-whatsapp-link="true" className={`${styles.actionButton} ${styles.actionWhatsApp}`} aria-label={`Abrir WhatsApp Web para ${primaryName}`}><WorkspaceIcon name="whatsapp" /><span>Abrir WhatsApp Web</span></a> : <button type="button" disabled className={`${styles.actionButton} ${styles.actionSecondary}`} title="Cadastre um telefone com DDD" aria-label={`WhatsApp indisponível para ${primaryName}`}><WorkspaceIcon name="whatsapp" /><span>Sem telefone</span></button>}
              <button type="button" aria-expanded={expandedLead === contact.id} aria-controls={`interaction-${contact.id}`} onClick={event => { interactionTriggerRef.current = event.currentTarget; if (expandedLead === contact.id) closeInteraction(); else setExpandedLead(contact.id) }} className={`${styles.actionButton} ${styles.actionSecondary}`}><WorkspaceIcon name="message" /><span>Registrar interação</span></button>
            </div>
            {expandedLead === contact.id && <div id={`interaction-${contact.id}`} className={styles.interactionPanel} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeInteraction(true) } }}>
              <div className={styles.interactionHeading}><div><p className={styles.eyebrow}>Histórico do contato</p><h3>{primaryName}</h3><p>{contact.phone || 'Telefone não informado'}</p></div><button type="button" className={styles.closeInteraction} aria-label="Fechar registro de interação" onClick={() => closeInteraction(true)}><WorkspaceIcon name="close" /></button></div>
              <section className={styles.history} aria-labelledby={`history-title-${contact.id}`}>
                <h4 id={`history-title-${contact.id}`}><WorkspaceIcon name="history" />Últimas interações</h4>
                {contact.activities.length ? <ol>{contact.activities.map(item => <li key={item.id}><strong>{item.title}</strong><time dateTime={item.createdAt}>{localDate(item.createdAt)}</time>{item.details && <p>{item.details}</p>}</li>)}</ol> : <p className={styles.historyEmpty}>Nenhuma interação registrada ainda.</p>}
                <Link href={`/leads/${contact.id}`} className={styles.historyLink}>Ver histórico completo <span aria-hidden="true">→</span></Link>
              </section>
              <form action={addWhatsAppInteraction} className={styles.interactionForm}>
                <input type="hidden" name="lead_id" value={contact.id} />
                <h4><WorkspaceIcon name="message" />Registrar no histórico</h4>
                <label className={styles.field}><span>Canal</span><select name="kind"><option value="message">WhatsApp / mensagem</option><option value="call">Ligação</option></select></label>
                <label className={styles.field}><span>O que aconteceu?</span><select name="title"><option>1º contato realizado</option><option>Ligação realizada</option><option>WhatsApp de apresentação enviado</option><option>Material de propaganda enviado</option><option>Cliente respondeu no WhatsApp</option><option>Retorno agendado</option><option>Outro contato realizado</option></select></label>
                <label className={styles.field}><span>Situação após a interação</span><select name="lead_status" defaultValue="auto"><option value="auto">Automática (Novo passa para Contatado)</option><option value="new">Novo</option><option value="contacted">Contatado</option><option value="qualified">Qualificado</option><option value="lost">Perdido</option></select></label>
                <label className={styles.field}><span>Observação <small>Opcional · até 5.000 caracteres</small></span><textarea name="details" maxLength={5000} rows={3} placeholder="Resultado, resposta ou próximo passo" /></label>
                <p className={styles.formHint}>A data e a hora são registradas ao salvar. A conversão em cliente é feita pela ação própria.</p>
              <SaveInteractionButton />
              </form>
            </div>}
          </article>
        })}
      </div>
      <footer className={styles.listFooter}>Exibindo até 1.000 leads mais recentes com pessoa vinculada.</footer>
    </section>
  </div>
}
