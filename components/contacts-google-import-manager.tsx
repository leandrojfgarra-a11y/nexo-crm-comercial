'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styles from './contacts-workspace.module.css'

type ImportSession = {
  id: string; source: 'contacts'; status: string; phase: 'snapshot' | 'selection' | 'import'
  scanned: number; totalFound: number | null; eligible: number; noPhone: number; invalidPhone: number
  selected: number; imported: number; linked: number; ignored: number; conflicts: number
  pending: number; errors: number; batchSize: number; attempts: number; retryAt: string
  errorCode: string | null; createdAt: string; updatedAt: string; finishedAt: string | null; durationMs: number | null
}
type PreviewRow = {
  resourceName: string; name: string; phones: string[]; emails: string[]; hasName: boolean
  situation: 'new' | 'linked' | 'ignored' | 'possible_duplicate'; selected: boolean
}
type FilterName = 'all' | 'with_phone' | 'no_phone' | 'with_email' | 'no_email' | 'no_name' | 'new' | 'linked' | 'possible_duplicate'
type PreviewData = { session: ImportSession & { alreadyLinked?: number; possibleDuplicates?: number }; rows: PreviewRow[]; filteredCount: number; pageSize: number; offset: number }

const filterOptions: Array<[FilterName, string]> = [
  ['all', 'Todos'], ['with_phone', 'Com telefone'], ['no_phone', 'Sem telefone'],
  ['with_email', 'Com e-mail'], ['no_email', 'Sem e-mail'], ['no_name', 'Sem nome'],
  ['new', 'Novos contatos'], ['linked', 'Já vinculados'], ['possible_duplicate', 'Possíveis duplicidades'],
]
const statusLabels: Record<string, string> = {
  queued: 'Aguardando processamento', running: 'Em andamento', paused: 'Pausada', awaiting_selection: 'Aguardando seleção',
  completed: 'Concluída', partial: 'Concluída com pendências', failed: 'Falhou', cancelled: 'Cancelada',
}
const safeMessages: Record<string, string> = {
  contact_import_in_progress: 'A sincronização está bloqueada enquanto uma importação está ativa.',
  import_session_already_active: 'Já existe uma importação ativa para esta conta. Abra a sessão existente no histórico.',
  google_quota_limited: 'A cota Google foi atingida. Aguarde o intervalo indicado e retome a sessão.',
  contacts_storage_unavailable: 'Não foi possível acessar o armazenamento da importação. A sessão foi preservada.',
  reauthorization_required: 'A autorização Google precisa ser renovada antes de continuar.',
  contacts_main_source_only: 'Somente a agenda principal do Google é aceita nesta importação.',
  import_session_not_found: 'A sessão não está disponível para este usuário.',
  no_eligible_selected_contacts: 'Selecione pelo menos um contato elegível com telefone.',
}

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'import_failed')
  return body
}

const errorText = (error: unknown) => safeMessages[error instanceof Error ? error.message : ''] ?? 'Não foi possível concluir esta etapa. A sessão permanece salva para consulta ou retomada.'
const formatDate = (value: string | null | undefined) => value ? new Date(value).toLocaleString('pt-BR') : '—'
const formatDuration = (ms: number | null | undefined) => ms === null || ms === undefined ? 'Em andamento' : `${Math.floor(ms / 60_000)} min ${Math.floor((ms % 60_000) / 1000)} s`

function Icon({ name }: { name: 'import' | 'continue' | 'pause' | 'cancel' | 'sync' }) {
  const paths = {
    import: <><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></>,
    continue: <path d="m8 5 11 7-11 7z"/>,
    pause: <><path d="M8 5v14"/><path d="M16 5v14"/></>,
    cancel: <><path d="m6 6 12 12"/><path d="M18 6 6 18"/></>,
    sync: <><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2"/></>,
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

export function ContactsGoogleImportManager({ onActiveChange }: { onActiveChange?: (active: boolean) => void }) {
  const [sessions, setSessions] = useState<ImportSession[]>([])
  const [session, setSession] = useState<ImportSession | null>(null)
  const [preview, setPreview] = useState<PreviewData | null>(null)
  const [pageSize, setPageSize] = useState(25)
  const [offset, setOffset] = useState(0)
  const [filter, setFilter] = useState<FilterName>('all')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pageLoading, setPageLoading] = useState(false)
  const [loopActive, setLoopActive] = useState(false)
  const [notice, setNotice] = useState('')
  const [noticeTone, setNoticeTone] = useState<'success' | 'info' | 'error'>('info')
  const sessionRef = useRef<ImportSession | null>(null)
  const loopAllowed = useRef(false)
  const loopRunning = useRef(false)
  const busyRef = useRef(false)
  const requestSequence = useRef(0)
  const pageController = useRef<AbortController | null>(null)
  useEffect(() => { sessionRef.current = session }, [session])

  const setCurrent = useCallback((next: ImportSession | null) => {
    setSession(next)
    onActiveChange?.(Boolean(next && ['queued', 'running', 'paused', 'awaiting_selection'].includes(next.status)))
  }, [onActiveChange])

  const refreshHistory = useCallback(async () => {
    try {
      const result = await requestJson('/api/contatos/google/import/sessions/history?limit=20')
      const rows = (result.sessions ?? []) as ImportSession[]
      setSessions(rows)
      const active = rows.find(item => ['queued', 'running', 'paused', 'awaiting_selection'].includes(item.status)) ?? null
      onActiveChange?.(Boolean(active))
      return rows
    } catch { return [] }
  }, [onActiveChange])

  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshHistory() }, 0)
    return () => window.clearTimeout(timer)
  }, [refreshHistory])
  useEffect(() => {
    const timer = window.setTimeout(() => { setDebouncedQuery(query.trim()); setOffset(0) }, 300)
    return () => window.clearTimeout(timer)
  }, [query])

  const activeFilter = useMemo(() => {
    const value: { query: string; hasPhone?: boolean; hasEmail?: boolean; noName?: boolean; situation?: string } = { query: debouncedQuery }
    if (filter === 'with_phone') value.hasPhone = true
    else if (filter === 'no_phone') value.hasPhone = false
    else if (filter === 'with_email') value.hasEmail = true
    else if (filter === 'no_email') value.hasEmail = false
    else if (filter === 'no_name') value.noName = true
    else if (filter === 'new') value.situation = 'new'
    else if (filter === 'linked') value.situation = 'linked'
    else if (filter === 'possible_duplicate') value.situation = 'possible_duplicate'
    return value
  }, [filter, debouncedQuery])

  const loadPreview = useCallback(async (target: ImportSession | null, requestedOffset = 0) => {
    if (!target || target.phase === 'snapshot') return
    const sequence = ++requestSequence.current
    pageController.current?.abort()
    const controller = new AbortController()
    pageController.current = controller
    setPageLoading(true)
    const params = new URLSearchParams({ source: 'contacts', sessionId: target.id, limit: String(pageSize), offset: String(requestedOffset), filter })
    if (debouncedQuery) params.set('q', debouncedQuery)
    try {
      const result = await requestJson(`/api/contatos/google/import/preview/page?${params}`, { signal: controller.signal })
      if (sequence === requestSequence.current && !controller.signal.aborted) setPreview(result as PreviewData)
    } catch (error) {
      if (!controller.signal.aborted && sequence === requestSequence.current) { setNotice(errorText(error)); setNoticeTone('error') }
    } finally {
      if (sequence === requestSequence.current) setPageLoading(false)
    }
  }, [debouncedQuery, filter, pageSize])

  useEffect(() => {
    const current = sessionRef.current
    if (dialogOpen && current && current.phase !== 'snapshot') void loadPreview(current, offset)
    return () => pageController.current?.abort()
  }, [dialogOpen, session?.id, session?.phase, filter, debouncedQuery, pageSize, offset, loadPreview])

  async function runSteps(initial: ImportSession) {
    if (loopRunning.current || busyRef.current) return
    loopRunning.current = true; busyRef.current = true; loopAllowed.current = true; setLoopActive(true); setLoading(true)
    let current = initial
    try {
      while (loopAllowed.current && (current.phase === 'snapshot' || (current.phase === 'import' && ['queued', 'running'].includes(current.status)))) {
        const result = await requestJson(`/api/contatos/google/import/sessions/${current.id}/process`, { method: 'POST', body: '{}' })
        current = result.session as ImportSession
        setCurrent(current)
        if (!result.worked) {
          if (result.reason === 'backoff') setNotice('A sessão está aguardando o intervalo de retry. Ela pode ser retomada quando o horário chegar.')
          else if (result.reason === 'busy' || result.reason === 'sync_busy') setNotice('Outra aba ou sincronização está usando a conta. A sessão foi preservada; tente retomá-la em instantes.')
          break
        }
        if (current.phase === 'selection') break
        await new Promise(resolve => window.setTimeout(resolve, 120))
      }
      if (current.status === 'completed') { setNotice('Importação concluída.'); setNoticeTone('success') }
      else if (current.status === 'partial') { setNotice('Importação finalizada com conflitos ou itens que precisam de revisão.'); setNoticeTone('info') }
      if (current.phase !== 'snapshot') await loadPreview(current, 0)
      await refreshHistory()
    } catch (error) {
      setNotice(errorText(error)); setNoticeTone('error')
      try {
        const latest = await requestJson(`/api/contatos/google/import/sessions/${current.id}`)
        current = latest.session as ImportSession
        setCurrent(current)
        await refreshHistory()
      } catch { /* Retain the last locally known session state. */ }
    } finally {
      busyRef.current = false; loopRunning.current = false; setLoopActive(false); setLoading(false)
      if (current.phase === 'selection') { setOffset(0); await loadPreview(current, 0) }
    }
  }

  async function startPreview() {
    if (busyRef.current) return
    busyRef.current = true; setLoading(true); setNotice('')
    try {
      const result = await requestJson('/api/contatos/google/import/sessions', {
        method: 'POST', body: JSON.stringify({ source: 'contacts', batchSize: 25 }),
      })
      const next = result.session as ImportSession
      setCurrent(next); setPreview(null); setOffset(0); setDialogOpen(true)
      busyRef.current = false; setLoading(false)
      if (next.phase === 'snapshot' || (next.phase === 'import' && ['queued', 'running'].includes(next.status))) await runSteps(next)
      await refreshHistory()
    } catch (error) {
      setNotice(errorText(error)); setNoticeTone('error'); busyRef.current = false; setLoading(false)
      await refreshHistory()
    }
  }

  async function openSession(id: string) {
    if (busyRef.current) return
    busyRef.current = true; setLoading(true); setNotice('')
    loopAllowed.current = false
    try {
      const result = await requestJson(`/api/contatos/google/import/sessions/${id}`)
      const next = result.session as ImportSession
      setCurrent(next); setPreview(null); setOffset(0); setFilter('all'); setQuery(''); setDebouncedQuery(''); setDialogOpen(true)
      busyRef.current = false; setLoading(false)
      if (next.phase === 'snapshot' || (next.phase === 'import' && ['queued', 'running'].includes(next.status))) await runSteps(next)
    } catch (error) { setNotice(errorText(error)); setNoticeTone('error'); busyRef.current = false; setLoading(false) }
  }

  async function changeSelection(operation: 'page' | 'filtered' | 'all' | 'clear', values?: { names?: string[]; selected?: boolean }) {
    if (!session || busyRef.current || session.phase !== 'selection') return
    busyRef.current = true; setLoading(true)
    try {
      const result = await requestJson(`/api/contatos/google/import/sessions/${session.id}/selection`, {
        method: 'POST', body: JSON.stringify({ operation, resourceNames: values?.names, selected: values?.selected, filter: activeFilter }),
      })
      setCurrent(result.session as ImportSession)
      await loadPreview(result.session as ImportSession, offset)
      setNotice(`${Number(result.selected ?? result.session.selected).toLocaleString('pt-BR')} contatos selecionados.`); setNoticeTone('info')
    } catch (error) { setNotice(errorText(error)); setNoticeTone('error') }
    finally { busyRef.current = false; setLoading(false) }
  }

  async function confirmImport() {
    if (!session || session.selected < 1 || busyRef.current) return
    if (!window.confirm(`Iniciar a importação de ${session.selected.toLocaleString('pt-BR')} contatos selecionados? Somente registros da agenda principal com telefone válido serão importados.`)) return
    busyRef.current = true; setLoading(true); setNotice('')
    try {
      const result = await requestJson('/api/contatos/google/import/confirm', {
        method: 'POST', body: JSON.stringify({ sessionId: session.id, confirmed: true }),
      })
      const next = result.session as ImportSession
      setCurrent(next); setNotice('Importação iniciada. O progresso será salvo em cada lote.'); setNoticeTone('info')
      busyRef.current = false; setLoading(false); await runSteps(next)
    } catch (error) { setNotice(errorText(error)); setNoticeTone('error'); busyRef.current = false; setLoading(false) }
  }

  async function controlSession(action: 'pause' | 'resume' | 'cancel' | 'retry-failures') {
    if (!session) return
    if (action === 'cancel' && !window.confirm('Cancelar esta sessão? Os contatos já gravados permanecem no CRM; itens pendentes não serão processados.')) return
    loopAllowed.current = false
    if (busyRef.current && loopRunning.current && (action === 'pause' || action === 'cancel')) {
      setNotice('Aguardando o lote atual terminar antes de aplicar o controle.'); setNoticeTone('info')
      while (loopRunning.current) await new Promise(resolve => window.setTimeout(resolve, 50))
    } else if (busyRef.current) return
    busyRef.current = true; setLoading(true)
    try {
      const result = await requestJson(`/api/contatos/google/import/sessions/${session.id}/${action}`, { method: 'POST', body: '{}' })
      const next = result.session as ImportSession
      setCurrent(next)
      if (action === 'resume' || action === 'retry-failures') {
        busyRef.current = false; setLoading(false); await runSteps(next)
      } else {
        setNotice(action === 'pause' ? 'Importação pausada. O progresso está salvo.' : 'Sessão cancelada. Os contatos já importados foram preservados.')
        setNoticeTone('info'); await refreshHistory()
      }
    } catch (error) { setNotice(errorText(error)); setNoticeTone('error') }
    finally { busyRef.current = false; setLoading(false) }
  }

  function closeDialog() {
    loopAllowed.current = false
    setDialogOpen(false)
    void refreshHistory()
  }

  const activeRows = sessions.filter(item => ['queued', 'running', 'paused', 'awaiting_selection'].includes(item.status))
  const currentPageRows = preview?.rows ?? []
  const pageCount = preview ? Math.ceil(preview.filteredCount / pageSize) : 0
  const pageNumber = preview ? Math.floor(preview.offset / pageSize) + 1 : 1
  const pageAllSelected = currentPageRows.length > 0 && currentPageRows.every(row => row.selected)
  const completed = session ? session.imported + session.linked + session.ignored + session.conflicts + session.errors : 0
  const percent = !session ? 0 : session.phase === 'snapshot'
    ? session.totalFound !== null && session.totalFound > 0 ? Math.min(99, Math.floor(session.scanned * 100 / session.totalFound)) : null
    : session.selected ? Math.min(session.status === 'completed' || session.status === 'partial' ? 100 : 99, Math.floor(completed * 100 / session.selected)) : 0
  const selectionPending = session?.phase === 'selection'
  const workRunning = !!session && ['queued', 'running'].includes(session.status)

  return <>
    <div className={styles.googleActions}>
      <button type="button" className={styles.googleCompactButton} disabled={loading} onClick={() => void startPreview()} title="Preparar prévia da agenda principal">
        <Icon name="import"/> Importar contatos
      </button>
      <button type="button" className={styles.googleCompactButton} disabled title="Outros contatos ficam fora da importação e da sincronização">
        Outros contatos (não importados)
      </button>
    </div>
    <p className={styles.googleHint}>Somente contatos salvos no Google que possuem número de telefone válido serão importados. Contatos que possuem apenas e-mail serão ignorados.</p>
    {activeRows.length > 0 && <div className={styles.importResumeStrip} role="status">
      <span>{activeRows.length} sessão(ões) ativa(s)</span>
      {activeRows.slice(0, 2).map(item => <button key={item.id} type="button" onClick={() => void openSession(item.id)} disabled={loading}>
        <Icon name="continue"/> {item.phase === 'selection' ? 'Continuar seleção' : item.phase === 'snapshot' ? 'Continuar prévia' : item.status === 'paused' ? 'Retomar importação' : 'Acompanhar importação'}
      </button>)}
    </div>}
    {sessions.length > 0 && <details className={styles.importHistory}>
      <summary>Histórico de importações ({sessions.length})</summary>
      <div className={styles.importHistoryTable} role="table" aria-label="Histórico de importações Google Contatos">
        <div className={styles.importHistoryHead} role="row"><span>Data</span><span>Origem</span><span>Selecionados</span><span>Importados</span><span>Conflitos / erros</span><span>Situação</span><span>Ação</span></div>
        {sessions.map(item => <div className={styles.importHistoryRow} role="row" key={item.id}>
          <span data-label="Data">{formatDate(item.createdAt)}<small>{formatDuration(item.durationMs)}</small></span>
          <span data-label="Origem">Agenda principal Google</span>
          <span data-label="Selecionados">{item.selected.toLocaleString('pt-BR')}</span>
          <span data-label="Importados">{item.imported.toLocaleString('pt-BR')}</span>
          <span data-label="Conflitos / erros">{item.conflicts} / {item.errors}</span>
          <span data-label="Situação">{statusLabels[item.status] ?? item.status}</span>
          <button type="button" disabled={loading} onClick={() => void openSession(item.id)}>Abrir</button>
        </div>)}
      </div>
    </details>}

    {notice && <p className={`${styles.importNotice} ${noticeTone === 'success' ? styles.importNoticeSuccess : noticeTone === 'error' ? styles.importNoticeError : ''}`} role="status">{notice}</p>}

    {dialogOpen && session && <div className={styles.overlay} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeDialog() }}>
      <section className={`${styles.dialog} ${styles.importDialog}`} role="dialog" aria-modal="true" aria-labelledby="google-import-title">
        <header><div><p>Google Contatos · agenda principal</p><h2 id="google-import-title">{session.phase === 'snapshot' ? 'Preparando prévia segura' : session.phase === 'selection' ? 'Revisar e selecionar contatos' : 'Acompanhar importação'}</h2></div><button type="button" onClick={closeDialog} aria-label="Fechar janela">×</button></header>
        <div className={styles.importBody}>
          <p className={styles.importPolicy}>Somente contatos salvos no Google que possuem número de telefone serão importados. Contatos que possuem apenas e-mail serão ignorados.</p>
          <div className={styles.importCounters}>
            <span><strong>{(preview?.session.totalFound ?? session.totalFound ?? session.scanned).toLocaleString('pt-BR')}</strong> encontrados no Google</span>
            <span><strong>{(preview?.session.eligible ?? session.eligible).toLocaleString('pt-BR')}</strong> com telefone aptos</span>
            <span><strong>{(preview?.session.noPhone ?? session.noPhone).toLocaleString('pt-BR')}</strong> sem telefone</span>
            <span><strong>{(preview?.session.invalidPhone ?? session.invalidPhone).toLocaleString('pt-BR')}</strong> só telefone inválido</span>
            <span><strong>{(preview?.session.alreadyLinked ?? session.linked).toLocaleString('pt-BR')}</strong> já vinculados</span>
            <span><strong>{(preview?.session.possibleDuplicates ?? session.conflicts).toLocaleString('pt-BR')}</strong> possíveis duplicidades</span>
            <span><strong>{session.selected.toLocaleString('pt-BR')}</strong> selecionados</span>
          </div>
          {session.phase === 'snapshot' && <div className={styles.importProgressBlock}>
            <p>{session.totalFound !== null ? `${session.scanned.toLocaleString('pt-BR')} de ${session.totalFound.toLocaleString('pt-BR')} contatos analisados` : `${session.scanned.toLocaleString('pt-BR')} contatos analisados; total do Google ainda não informado`}</p>
            {percent !== null && <progress max={100} value={percent} aria-label="Progresso da preparação da prévia"/>}
            <p>O snapshot será salvo em páginas. Fechar esta janela interrompe as chamadas; a sessão pode ser retomada pelo histórico.</p>
          </div>}
          {session.phase === 'import' && <div className={styles.importProgressBlock}>
            <p>{session.status === 'completed' || session.status === 'partial' ? 'Importação finalizada' : 'Fase: importação por lotes'} · {completed.toLocaleString('pt-BR')} de {session.selected.toLocaleString('pt-BR')} processados</p>
            {percent !== null && <progress max={100} value={percent} aria-label="Progresso da importação"/>}
            <div className={styles.importCounters}>
              <span><strong>{session.imported}</strong> importados</span><span><strong>{session.linked}</strong> vinculados</span>
              <span><strong>{session.ignored}</strong> ignorados</span><span><strong>{session.conflicts}</strong> duplicidades em revisão</span>
              <span><strong>{session.pending}</strong> pendentes</span><span><strong>{session.errors}</strong> erros</span>
            </div>
            {workRunning && <p>O progresso é persistido por lote. Fechar a janela interrompe o avanço até que alguém retome a sessão.</p>}
          </div>}
          {session.phase !== 'snapshot' && <>
            <div className={styles.importToolbar}>
              <label className={styles.importSearch}>Pesquisar contatos<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Nome, telefone ou e-mail" aria-label="Pesquisar nome, telefone ou e-mail"/></label>
              <label>Filtrar<select value={filter} onChange={event => { setFilter(event.target.value as FilterName); setOffset(0) }} aria-label="Filtrar contatos">
                {filterOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select></label>
              <label>Por página<select value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setOffset(0) }} aria-label="Registros por página">
                {[25, 50, 100].map(size => <option value={size} key={size}>{size}</option>)}
              </select></label>
            </div>
            <div className={styles.importSelectionBar}>
              <label><input type="checkbox" checked={pageAllSelected} disabled={!selectionPending || loading || !currentPageRows.length} onChange={event => void changeSelection('page', { names: currentPageRows.map(row => row.resourceName), selected: event.target.checked })}/> Selecionar página atual</label>
              <button type="button" disabled={!selectionPending || loading || pageLoading || query.trim() !== debouncedQuery} onClick={() => void changeSelection('filtered')}>
                Selecionar resultados filtrados ({(preview?.filteredCount ?? 0).toLocaleString('pt-BR')})
              </button>
              <button type="button" disabled={!selectionPending || loading || !session.eligible} onClick={() => void changeSelection('all')}>Selecionar todos os contatos</button>
              <button type="button" disabled={!selectionPending || loading || !session.selected} onClick={() => void changeSelection('clear')}>Limpar seleção</button>
              <strong aria-live="polite">{session.selected.toLocaleString('pt-BR')} selecionados</strong>
            </div>
            <div className={styles.importTableWrap} aria-busy={pageLoading}>
              <table className={styles.importTable}>
                <thead><tr><th scope="col"><span className={styles.srOnly}>Selecionar</span></th><th scope="col">Nome</th><th scope="col">Telefone</th><th scope="col">E-mail</th><th scope="col">Situação</th></tr></thead>
                <tbody>
                  {currentPageRows.map(row => <tr key={row.resourceName}>
                    <td><input type="checkbox" aria-label={`Selecionar ${row.name}`} checked={row.selected} disabled={!selectionPending || loading || row.situation === 'ignored'} onChange={event => void changeSelection('page', { names: [row.resourceName], selected: event.target.checked })}/></td>
                    <td>{row.hasName ? row.name : <><strong>{row.emails[0] || row.phones[0] || 'Contato sem nome'}</strong><small>Contato sem nome</small></>}</td>
                    <td>{row.phones.map(phone => <span className={styles.importCellValue} key={phone}>{phone}</span>)}</td>
                    <td>{row.emails.map(email => <span className={styles.importCellValue} key={email}>{email}</span>)}</td>
                    <td><span className={`${styles.importSituation} ${row.situation === 'possible_duplicate' ? styles.importSituationConflict : ''}`}>{row.situation === 'possible_duplicate' ? 'Possível duplicidade' : row.situation === 'linked' ? 'Já vinculado' : row.situation === 'ignored' ? 'Ignorado' : 'Novo contato'}</span></td>
                  </tr>)}
                  {!pageLoading && currentPageRows.length === 0 && <tr><td colSpan={5} className={styles.importEmpty}>Nenhum contato corresponde a este filtro. Registros sem telefone não são disponibilizados para importação.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className={styles.importPagination}>
              <span>{(preview?.filteredCount ?? 0).toLocaleString('pt-BR')} resultados · página {pageCount ? pageNumber : 0} de {pageCount}</span>
              <div><button type="button" disabled={pageLoading || offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}>Anterior</button>
                <button type="button" disabled={pageLoading || offset + pageSize >= (preview?.filteredCount ?? 0)} onClick={() => setOffset(offset + pageSize)}>Próxima</button></div>
            </div>
          </>}
          {loading && <p className={styles.importLoading} role="status">Salvando progresso…</p>}
          {notice && <p className={`${styles.importNotice} ${noticeTone === 'success' ? styles.importNoticeSuccess : noticeTone === 'error' ? styles.importNoticeError : ''}`} role="status">{notice}</p>}
        </div>
        <footer className={styles.importFooter}>
          <span className={styles.importSessionStatus}>{statusLabels[session.status] ?? session.status}</span>
          {session.phase === 'selection' && <button type="button" disabled={!session.selected || loading} onClick={() => void confirmImport()}><Icon name="import"/> Importar selecionados ({session.selected.toLocaleString('pt-BR')})</button>}
          {workRunning && <button type="button" disabled={loading && !loopActive} onClick={() => void controlSession('pause')}><Icon name="pause"/> Pausar</button>}
          {session.status === 'paused' && <button type="button" disabled={loading} onClick={() => void controlSession('resume')}><Icon name="continue"/> Retomar</button>}
          {(['partial', 'failed'].includes(session.status) && session.errors > 0) && <button type="button" disabled={loading} onClick={() => void controlSession('retry-failures')}><Icon name="sync"/> Reprocessar falhas</button>}
          {['queued', 'running', 'paused', 'awaiting_selection'].includes(session.status) && <button type="button" className={styles.importCancelButton} disabled={loading && !loopActive} onClick={() => void controlSession('cancel')}><Icon name="cancel"/> Cancelar</button>}
          <button type="button" className="btn-base btn-secondary btn-sm" onClick={closeDialog}>Fechar</button>
        </footer>
      </section>
    </div>}
  </>
}
