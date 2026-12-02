'use client'

import { useCallback, useEffect, useState } from 'react'
import styles from './contacts-workspace.module.css'

type Status = {
  connected: boolean; configurationReady: boolean; migrationReady: boolean; activationReady: boolean
  account?: { id: string; email: string; status: string; scopes?: string[] } | null
  counts?: { imported: number; synced: number; pending: number; errors: number; conflicts: number } | null
  states?: Array<{ source: string; status: string; last_full_sync_at?: string | null; last_incremental_sync_at?: string | null }>
  history?: Array<{ id: string; source: string; operation: string; status: string; created_count: number; updated_count: number; error_code?: string | null; started_at: string }>
  conflicts?: Array<{ id: string; contact_id: string; changed_fields: string[]; created_at: string }>
}
type Preview = { source: 'contacts' | 'other_contacts'; total: number; alreadyLinked: number; possibleDuplicates: number; preview: Array<{ name: string; organization?: string; emails: string[]; phones: string[]; possibleDuplicate: boolean }> }
type Review = { conflict: { id: string; changedFields: string[] }; local: Record<string, string | string[]>; remote: Record<string, string | string[]> | null }

async function jsonRequest(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? 'contacts_google_unavailable')
  return body
}

const messageFor = (code: string) => ({
  migration_required: 'A migração local ainda não foi aplicada. A sincronização permanece bloqueada.',
  google_oauth_configuration_required: 'A autorização ainda depende de configuração própria no Google Cloud.',
  contacts_permission_missing: 'A conta não concedeu a permissão necessária para esta origem.',
  reauthorization_required: 'A autorização Google expirou. Conecte novamente para continuar.',
  sync_already_running: 'Já existe uma sincronização em andamento.',
  quota_limited: 'A cota Google foi atingida. Aguarde e tente novamente.',
}[code] ?? 'Não foi possível concluir a operação Google. Os dados locais foram preservados.')

export function ContactsGoogleSync({ enabled }: { enabled: boolean }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [reviewValues, setReviewValues] = useState<Record<string, string>>({})
  const [includeOther, setIncludeOther] = useState(false)

  const refresh = useCallback(async () => {
    if (!enabled) return
    try { setStatus(await jsonRequest('/api/contatos/google/status')) }
    catch (error) { setNotice(messageFor(error instanceof Error ? error.message : '')) }
  }, [enabled])
  useEffect(() => { void refresh() }, [refresh])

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

  return <section className={styles.googlePanel} aria-label="Sincronização Google Contatos">
    <div className={styles.googleHeader}><div><strong>Google Contatos</strong><span>{status?.connected ? `Conectado: ${status.account?.email ?? 'conta Google'}` : 'Integração independente da conexão Gmail'}</span></div>
      <div className={styles.googleActions}>
        {!status?.connected ? <a className={styles.googleConnect} href={enabled && status?.configurationReady && status.migrationReady ? '/api/contatos/google/connect' : undefined} aria-disabled={!enabled || !status?.configurationReady || !status?.migrationReady} title={!enabled || !status?.migrationReady ? 'Aguardar aplicação e homologação da migration' : !status?.configurationReady ? 'Configuração OAuth pendente' : 'Conectar contatos Google'}>Conectar Google</a> : <>
          <button type="button" disabled={busy || !enabled || !status.activationReady} title={!status.activationReady ? 'A sincronização aguarda aplicação e homologação da migration' : undefined} onClick={() => void run(() => jsonRequest('/api/contatos/google/sync', { method: 'POST', body: JSON.stringify({ sources: includeOther ? ['contacts', 'other_contacts'] : ['contacts'] }) }), 'Sincronização finalizada.')}>Sincronizar agora</button>
          <label className={styles.includeOther}><input type="checkbox" checked={includeOther} onChange={event => setIncludeOther(event.target.checked)} /> Incluir Outros contatos (somente leitura)</label>
          <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Desconectar ${status.account?.email}? Isso remove apenas a autorização e o mapeamento Google deste usuário. A conexão Gmail não será alterada.`)) void run(() => jsonRequest('/api/contatos/google/disconnect', { method: 'DELETE' }), 'Contatos Google desconectados; Gmail permanece conectado.') }}>Desconectar</button>
        </>}
      </div>
    </div>
    {!status?.connected && <p className={styles.googleHint}>{!enabled || status?.migrationReady === false ? 'Sincronização bloqueada até aplicar e homologar a migration definitiva.' : !status?.configurationReady ? 'Falta configurar a callback dedicada e a autorização Google. Nenhuma configuração foi alterada nesta etapa.' : 'A autorização de contatos é opcional e não interfere no Gmail.'}</p>}
    {status?.connected && <>
      <div className={styles.googleStats}><span>{status.counts?.imported ?? 0} mapeados</span><span>{status.counts?.synced ?? 0} sincronizados</span><span>{status.counts?.pending ?? 0} pendentes</span><span>{status.counts?.conflicts ?? 0} conflitos</span><span>{status.counts?.errors ?? 0} erros</span><span>Última sincronização: {latest ? new Date(latest).toLocaleString('pt-BR') : 'ainda não realizada'}</span></div>
      {!status.activationReady && <p className={styles.googleHint}>Sincronização, prévia e importação estão bloqueadas até aplicar e homologar a migration definitiva.</p>}
      <div className={styles.googleActions}><button type="button" disabled={busy || !enabled || !status.activationReady} onClick={() => void showPreview('contacts')}>Prévia e importar contatos</button><button type="button" disabled={busy || !enabled || !status.activationReady || !status.account?.scopes?.includes('https://www.googleapis.com/auth/contacts.other.readonly')} onClick={() => void showPreview('other_contacts')}>Prévia de Outros contatos</button></div>
      {status.counts?.errors ? <button type="button" className={styles.reprocess} disabled={busy || !enabled || !status.activationReady} onClick={() => void run(() => jsonRequest('/api/contatos/google/queue/reprocess', { method: 'POST', body: '{}' }), 'Operações disponíveis foram recolocadas na fila.')}>Reprocessar operações com erro</button> : null}
      {!!status.conflicts?.length && <div className={styles.conflicts}><strong>Resolver conflitos</strong>{status.conflicts.map(conflict => <div key={conflict.id}><span>{conflict.changed_fields.join(', ')}</span><button disabled={busy} onClick={() => void resolve(conflict.id, 'keep_crm')}>Manter CRM</button><button disabled={busy} onClick={() => void resolve(conflict.id, 'keep_google')}>Manter Google</button><button disabled={busy} onClick={() => void startReview(conflict.id)}>Revisar e mesclar</button><button disabled={busy} onClick={() => void resolve(conflict.id, 'keep_separate')}>Separar</button></div>)}</div>}
      {status.history?.length ? <details className={styles.syncHistory}><summary>Histórico recente</summary>{status.history.map(run => <p key={run.id}>{new Date(run.started_at).toLocaleString('pt-BR')} · {run.source} · {run.operation} · {run.status}{run.error_code ? ` (${run.error_code})` : ''}</p>)}</details> : null}
    </>}
    {busy && <span className={styles.googleBusy} role="status">Processando…</span>}{notice && <p className={styles.googleNotice} role="status">{notice}</p>}
    {preview && <div className={styles.overlay} role="presentation"><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="google-import-title"><header><div><p>Prévia de importação</p><h2 id="google-import-title">{preview.total.toLocaleString('pt-BR')} contatos encontrados</h2></div><button type="button" onClick={() => setPreview(null)} aria-label="Fechar">×</button></header><div className={styles.detailBody}><p>Já vinculados: {preview.alreadyLinked} · Possíveis duplicidades para revisão: {preview.possibleDuplicates}</p><p>Possíveis duplicidades não serão mescladas automaticamente. Registros serão privados e não criarão clientes ou leads.</p>{preview.preview.map((item, index) => <p key={`${item.name}-${index}`}><strong>{item.name}{item.possibleDuplicate ? ' · possível duplicidade' : ''}</strong>{[item.organization, ...item.emails, ...item.phones].filter(Boolean).join(' · ')}</p>)}</div><footer><button className="btn-base btn-secondary btn-sm" type="button" onClick={() => setPreview(null)}>Cancelar</button><button className="btn-base btn-primary btn-sm" type="button" onClick={() => void confirmImport()}>Confirmar importação</button></footer></section></div>}
    {review && <div className={styles.overlay} role="presentation"><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="google-review-title"><header><div><p>Conflito · comparação revisada</p><h2 id="google-review-title">Escolha os dados finais</h2></div><button type="button" onClick={() => setReview(null)} aria-label="Fechar">×</button></header><div className={styles.reviewColumns}><section><strong>CRM</strong>{['display_name','organization_name','responsible_name','job_title','department','emails','phones'].map(field => <p key={field}><b>{field}</b><span>{Array.isArray(review.local[field]) ? (review.local[field] as string[]).join(', ') : review.local[field]}</span></p>)}</section><section><strong>Google</strong>{review.remote ? ['display_name','organization_name','responsible_name','job_title','department','emails','phones'].map(field => <p key={field}><b>{field}</b><span>{Array.isArray(review.remote?.[field]) ? (review.remote[field] as string[]).join(', ') : review.remote?.[field]}</span></p>) : <p>O registro Google não está disponível. Escolha separar ou manter os dados do CRM.</p>}</section></div>{review.remote && <div className={styles.reviewForm}>{['display_name','organization_name','responsible_name','job_title','department','emails','phones'].map(field => <label key={field}>{field}<input value={reviewValues[field] ?? ''} onChange={event => setReviewValues(current => ({ ...current, [field]: event.target.value }))} /></label>)}</div>}<footer><button className="btn-base btn-secondary btn-sm" type="button" onClick={() => setReview(null)}>Cancelar</button>{review.remote && <button className="btn-base btn-primary btn-sm" type="button" onClick={() => void saveReviewedMerge()}>Aplicar mesclagem revisada</button>}</footer></section></div>}
  </section>
}
