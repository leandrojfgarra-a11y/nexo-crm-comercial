'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import styles from './contacts-workspace.module.css'
import { canConnectGoogle, contactsErrorMessage, googleIntegrationState } from '@/lib/contacts/diagnostics.mjs'
import { removeProcessedGoogleOAuthReturn } from '@/lib/contacts/google-oauth-return.mjs'

type Status = {
  connected: boolean; configurationReady: boolean; migrationReady: boolean; activationReady: boolean
  configurationRequirements?: { clientIdPresent: boolean; clientSecretPresent: boolean; encryptionKeyPresent: boolean; redirectUriValid: boolean }
  account?: { id: string; email: string; status: string; scopes?: string[] } | null
  counts?: { imported: number; synced: number; pending: number; errors: number; conflicts: number } | null
  states?: Array<{ source: string; status: string; last_full_sync_at?: string | null; last_incremental_sync_at?: string | null }>
  history?: Array<{ id: string; source: string; operation: string; status: string; created_count: number; updated_count: number; error_code?: string | null; started_at: string }>
  conflicts?: Array<{ id: string; contact_id: string; changed_fields: string[]; created_at: string }>
}
type Preview = { source: 'contacts' | 'other_contacts'; total: number; alreadyLinked: number; possibleDuplicates: number; preview: Array<{ name: string; organization?: string; emails: string[]; phones: string[]; possibleDuplicate: boolean }> }
type Review = { conflict: { id: string; changedFields: string[] }; local: Record<string, string | string[]>; remote: Record<string, string | string[]> | null }
type ProcessedOAuthReturn = { url: URL; processed: true; result: string; correlationId: string | null; message: string | null }

async function jsonRequest(url: string, init?: RequestInit) {
  let response: Response
  try { response = await fetch(url, { ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } }) }
  catch { throw new Error('contacts_communication_failed') }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? 'contacts_google_unavailable')
  return body
}

const messageFor = (code: string) => ({
  migration_required: 'A estrutura da integração Google está indisponível. A agenda local continua disponível.',
  google_oauth_configuration_required: 'A autorização ainda depende de configuração própria no Google Cloud.',
  contacts_permission_missing: 'A conta não concedeu a permissão necessária para esta origem.',
  reauthorization_required: 'A autorização Google expirou. Conecte novamente para continuar.',
  sync_already_running: 'Já existe uma sincronização em andamento.',
  quota_limited: 'A cota Google foi atingida. Aguarde e tente novamente.',
}[code] ?? contactsErrorMessage(code))

export function ContactsGoogleSync({ moduleReady }: { moduleReady: boolean }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [statusFailed, setStatusFailed] = useState(false)
  const [statusLoading, setStatusLoading] = useState(moduleReady)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [reviewValues, setReviewValues] = useState<Record<string, string>>({})
  const [includeOther, setIncludeOther] = useState(false)
  const pendingOAuthReturn = useRef<ReturnType<typeof removeProcessedGoogleOAuthReturn> | null>(null)

  const refresh = useCallback(async (): Promise<Status | null> => {
    if (!moduleReady) { setStatus(null); setStatusFailed(false); setStatusLoading(false); return null }
    setStatusLoading(true)
    try {
      const nextStatus = await jsonRequest('/api/contatos/google/status') as Status
      setStatus(nextStatus); setStatusFailed(false)
      return nextStatus
    }
    catch (error) { setStatus(null); setStatusFailed(true); setNotice(messageFor(error instanceof Error ? error.message : '')); return null }
    finally { setStatusLoading(false) }
  }, [moduleReady])
  useEffect(() => {
    const fromUrl = pendingOAuthReturn.current ?? removeProcessedGoogleOAuthReturn(window.location.href)
    const processed = fromUrl.processed ? fromUrl as ProcessedOAuthReturn : null
    if (processed && !pendingOAuthReturn.current) {
      pendingOAuthReturn.current = processed
      const nextUrl = `${processed.url.pathname}${processed.url.search}${processed.url.hash}`
      window.history.replaceState(window.history.state, '', nextUrl)
    }
    let cancelled = false
    void (async () => {
      const latestStatus = await refresh()
      if (cancelled || !processed) return
      if (processed.result === 'connected') {
        const accountConfirmed = Boolean(latestStatus?.connected && latestStatus.account && ['connected', 'partial'].includes(latestStatus.account.status))
        setNotice(accountConfirmed
          ? 'Conexão com Google Contatos realizada e confirmada.'
          : 'O callback informou sucesso, mas o status não confirmou uma conta conectada. A conexão não será apresentada como concluída.')
      } else {
        setNotice(processed.message ?? 'Ocorreu um erro inesperado ao concluir a conexão Google.')
      }
      if (processed.correlationId) setNotice(current => `${current} Referência de diagnóstico: ${processed.correlationId}.`)
      pendingOAuthReturn.current = null
    })()
    return () => { cancelled = true }
  }, [refresh])

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true); setNotice('')
    try { await action(); setNotice(success); await refresh() }
    catch (error) { setNotice(messageFor(error instanceof Error ? error.message : '')) }
    finally { setBusy(false) }
  }
  async function showPreview(source: 'contacts' | 'other_contacts') {
    setBusy(true); setNotice('')
    try { setPreview(await jsonRequest('/api/contatos/google/import/preview', { method: 'POST', body: JSON.stringify({ source }) })) }
    catch (error) { setNotice(messageFor(error instanceof Error ? error.message : '')) }
    finally { setBusy(false) }
  }
  async function confirmImport() {
    if (!preview || !window.confirm(`Importar até ${preview.total.toLocaleString('pt-BR')} registros de ${preview.source === 'contacts' ? 'Contatos Google' : 'Outros contatos'} para sua agenda privada? Nada será transformado em cliente ou lead.`)) return
    const sources: string[] = [preview.source]
    setPreview(null)
    await run(() => jsonRequest('/api/contatos/google/import/confirm', { method: 'POST', body: JSON.stringify({ sources, confirmed: true }) }), 'Importação concluída. Confira os resultados e eventuais conflitos.')
  }
  async function resolve(id: string, resolution: 'keep_crm' | 'keep_google' | 'keep_separate') {
    await run(() => jsonRequest(`/api/contatos/google/conflicts/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ resolution }) }), 'Conflito resolvido.')
  }
  async function startReview(id: string) {
    setBusy(true); setNotice('')
    try {
      const result = await jsonRequest(`/api/contatos/google/conflicts/${encodeURIComponent(id)}`)
      setReview(result)
      const values: Record<string, string> = {}
      for (const field of ['display_name','organization_name','responsible_name','job_title','department']) values[field] = String(result.remote?.[field] ?? result.local[field] ?? '')
      values.emails = (result.remote?.emails ?? result.local.emails ?? []).join(', ')
      values.phones = (result.remote?.phones ?? result.local.phones ?? []).join(', ')
      setReviewValues(values)
    } catch (error) { setNotice(messageFor(error instanceof Error ? error.message : '')) }
    finally { setBusy(false) }
  }
  async function saveReviewedMerge() {
    if (!review || !window.confirm('Aplicar os campos revisados ao contato CRM? O Google será atualizado pela fila usando o ETag atual.')) return
    const mergeValues = { ...reviewValues, emails: reviewValues.emails.split(',').map(value => value.trim()).filter(Boolean), phones: reviewValues.phones.split(',').map(value => value.trim()).filter(Boolean) }
    const id = review.conflict.id
    setReview(null)
    await run(() => jsonRequest(`/api/contatos/google/conflicts/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ resolution: 'merge', mergeValues }) }), 'Conflito mesclado; sincronização enfileirada.')
  }
  const latest = status?.states?.map(item => item.last_incremental_sync_at ?? item.last_full_sync_at).filter(Boolean).sort().at(-1)
  const integrationState = googleIntegrationState({ moduleReady, status, failed: statusFailed, loading: statusLoading })
  const missingRequirements = [
    ['clientIdPresent', 'ID OAuth'], ['clientSecretPresent', 'segredo OAuth'],
    ['encryptionKeyPresent', 'chave de criptografia'], ['redirectUriValid', 'callback'],
  ] as const
  const oauthMissing = status?.configurationRequirements ? missingRequirements.filter(([key]) => !status.configurationRequirements?.[key]).map(([, label]) => label) : []
  const integrationMessage = ({
    module_unavailable: 'A integração Google aguarda a inicialização das categorias. A agenda local permanece independente.',
    loading: 'Consultando a configuração da integração Google…',
    communication_failed: 'Não foi possível consultar o status Google. A agenda local continua disponível.',
    disabled: 'Integração Google desabilitada pela feature flag. A agenda local continua disponível.',
    connected_disabled: `Conta Google conectada (${status?.account?.email ?? 'conta Google'}); integração desabilitada pela feature flag.`,
    oauth_incomplete: `Configuração OAuth incompleta${oauthMissing.length ? `: faltam ${oauthMissing.join(', ')}.` : '.'}`,
    awaiting_authorization: 'Integração configurada e aguardando autorização da conta Google.',
    reauthorization_required: 'A conta Google precisa ser autorizada novamente.',
    connected: `Conta Google conectada: ${status?.account?.email ?? 'conta Google'}.`,
  } as Record<string, string>)[integrationState]
  const connectTitle = ({
    module_unavailable: 'Inicialize as categorias antes de conectar Google.',
    loading: 'Consultando o status da integração.',
    communication_failed: 'Status Google indisponível.',
    disabled: 'Integração Google desabilitada pela feature flag.',
    oauth_incomplete: 'Configuração OAuth incompleta.',
    reauthorization_required: 'Autorize novamente a conta Google.',
    awaiting_authorization: 'Conectar contatos Google.',
  } as Record<string, string>)[integrationState] ?? 'Conta Google conectada.'
  const disabledSummary = integrationState === 'disabled' && !status?.connected
  const statusUnavailable = integrationState === 'communication_failed'

  return <section className={`${styles.googlePanel} ${disabledSummary ? styles.googlePanelCompact : ''}`} aria-label="Sincronização Google Contatos">
    <div className={styles.googleHeader}><div><strong>Google Contatos</strong><span>{status?.connected ? `Conectado: ${status.account?.email ?? 'conta Google'}` : disabledSummary ? 'A agenda local está disponível.' : 'Integração independente da conexão Gmail'}</span></div>
      <div className={styles.googleActions}>
        {disabledSummary ? <span className={styles.googleStateTag}>Desabilitado</span> : statusUnavailable ? <span className={styles.googleStateTag} role="status">Status indisponível</span> : !status?.connected ? <a className={styles.googleConnect} href={canConnectGoogle(integrationState) && status?.migrationReady ? '/api/contatos/google/connect' : undefined} aria-disabled={!canConnectGoogle(integrationState) || !status?.migrationReady} title={connectTitle}>Conectar Google</a> : <>
          <button type="button" disabled={busy || !moduleReady || !status.activationReady} title={!status.activationReady ? 'Sincronização desabilitada pela feature flag' : undefined} onClick={() => void run(() => jsonRequest('/api/contatos/google/sync', { method: 'POST', body: JSON.stringify({ sources: includeOther ? ['contacts', 'other_contacts'] : ['contacts'] }) }), 'Sincronização finalizada.')}>Sincronizar agora</button>
          <label className={styles.includeOther}><input type="checkbox" checked={includeOther} onChange={event => setIncludeOther(event.target.checked)} /> Incluir Outros contatos (somente leitura)</label>
          <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Desconectar ${status.account?.email}? Isso remove apenas a autorização e o mapeamento Google deste usuário. A conexão Gmail não será alterada.`)) void run(() => jsonRequest('/api/contatos/google/disconnect', { method: 'DELETE' }), 'Contatos Google desconectados; Gmail permanece conectado.') }}>Desconectar</button>
        </>}
      </div>
    </div>
    {!status?.connected && !disabledSummary && <p className={styles.googleHint}>{integrationMessage}</p>}
    {status?.connected && <>
      <div className={styles.googleStats}><span>{status.counts?.imported ?? 0} mapeados</span><span>{status.counts?.synced ?? 0} sincronizados</span><span>{status.counts?.pending ?? 0} pendentes</span><span>{status.counts?.conflicts ?? 0} conflitos</span><span>{status.counts?.errors ?? 0} erros</span><span>Última sincronização: {latest ? new Date(latest).toLocaleString('pt-BR') : 'ainda não realizada'}</span></div>
      {!status.activationReady && <p className={styles.googleHint}>Integração Google desabilitada pela feature flag. A agenda local continua disponível.</p>}
      <div className={styles.googleActions}><button type="button" disabled={busy || !moduleReady || !status.activationReady} onClick={() => void showPreview('contacts')}>Prévia e importar contatos</button><button type="button" disabled={busy || !moduleReady || !status.activationReady || !status.account?.scopes?.includes('https://www.googleapis.com/auth/contacts.other.readonly')} onClick={() => void showPreview('other_contacts')}>Prévia de Outros contatos</button></div>
      {status.counts?.errors ? <button type="button" className={styles.reprocess} disabled={busy || !moduleReady || !status.activationReady} onClick={() => void run(() => jsonRequest('/api/contatos/google/queue/reprocess', { method: 'POST', body: '{}' }), 'Operações disponíveis foram recolocadas na fila.')}>Reprocessar operações com erro</button> : null}
      {!!status.conflicts?.length && <div className={styles.conflicts}><strong>Resolver conflitos</strong>{status.conflicts.map(conflict => <div key={conflict.id}><span>{conflict.changed_fields.join(', ')}</span><button disabled={busy} onClick={() => void resolve(conflict.id, 'keep_crm')}>Manter CRM</button><button disabled={busy} onClick={() => void resolve(conflict.id, 'keep_google')}>Manter Google</button><button disabled={busy} onClick={() => void startReview(conflict.id)}>Revisar e mesclar</button><button disabled={busy} onClick={() => void resolve(conflict.id, 'keep_separate')}>Separar</button></div>)}</div>}
      {status.history?.length ? <details className={styles.syncHistory}><summary>Histórico recente</summary>{status.history.map(run => <p key={run.id}>{new Date(run.started_at).toLocaleString('pt-BR')} · {run.source} · {run.operation} · {run.status}{run.error_code ? ` (${run.error_code})` : ''}</p>)}</details> : null}
    </>}
    {busy && <span className={styles.googleBusy} role="status">Processando…</span>}{notice && <p className={styles.googleNotice} role="status">{notice}</p>}
    {preview && <div className={styles.overlay} role="presentation"><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="google-import-title"><header><div><p>Prévia de importação</p><h2 id="google-import-title">{preview.total.toLocaleString('pt-BR')} contatos encontrados</h2></div><button type="button" onClick={() => setPreview(null)} aria-label="Fechar">×</button></header><div className={styles.detailBody}><p>Já vinculados: {preview.alreadyLinked} · Possíveis duplicidades para revisão: {preview.possibleDuplicates}</p><p>Possíveis duplicidades não serão mescladas automaticamente. Registros serão privados e não criarão clientes ou leads.</p>{preview.preview.map((item, index) => <p key={`${item.name}-${index}`}><strong>{item.name}{item.possibleDuplicate ? ' · possível duplicidade' : ''}</strong>{[item.organization, ...item.emails, ...item.phones].filter(Boolean).join(' · ')}</p>)}</div><footer><button className="btn-base btn-secondary btn-sm" type="button" onClick={() => setPreview(null)}>Cancelar</button><button className="btn-base btn-primary btn-sm" type="button" onClick={() => void confirmImport()}>Confirmar importação</button></footer></section></div>}
    {review && <div className={styles.overlay} role="presentation"><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="google-review-title"><header><div><p>Conflito · comparação revisada</p><h2 id="google-review-title">Escolha os dados finais</h2></div><button type="button" onClick={() => setReview(null)} aria-label="Fechar">×</button></header><div className={styles.reviewColumns}><section><strong>CRM</strong>{['display_name','organization_name','responsible_name','job_title','department','emails','phones'].map(field => <p key={field}><b>{field}</b><span>{Array.isArray(review.local[field]) ? (review.local[field] as string[]).join(', ') : review.local[field]}</span></p>)}</section><section><strong>Google</strong>{review.remote ? ['display_name','organization_name','responsible_name','job_title','department','emails','phones'].map(field => <p key={field}><b>{field}</b><span>{Array.isArray(review.remote?.[field]) ? (review.remote[field] as string[]).join(', ') : review.remote?.[field]}</span></p>) : <p>O registro Google não está disponível. Escolha separar ou manter os dados do CRM.</p>}</section></div>{review.remote && <div className={styles.reviewForm}>{['display_name','organization_name','responsible_name','job_title','department','emails','phones'].map(field => <label key={field}>{field}<input value={reviewValues[field] ?? ''} onChange={event => setReviewValues(current => ({ ...current, [field]: event.target.value }))} /></label>)}</div>}<footer><button className="btn-base btn-secondary btn-sm" type="button" onClick={() => setReview(null)}>Cancelar</button>{review.remote && <button className="btn-base btn-primary btn-sm" type="button" onClick={() => void saveReviewedMerge()}>Aplicar mesclagem revisada</button>}</footer></section></div>}
  </section>
}
