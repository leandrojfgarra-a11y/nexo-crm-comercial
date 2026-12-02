'use client'

import { useMemo, useState } from 'react'
import styles from './contacts-workspace.module.css'
import { CONTACT_IMPORT_LIMITS, normalizeImportMatchValues, parseContactImport } from '@/lib/contacts/import-export.mjs'

type Category = { id: string; name: string }
type ParsedRow = { rowNumber: number; errors: string[]; fields: Record<string, any> }
const FIELD_LABELS: Record<string, string> = { displayName: 'Nome do contato', organizationName: 'Empresa / nome fantasia', responsibleName: 'Responsável', jobTitle: 'Cargo', department: 'Departamento', phone: 'Telefone principal', phones: 'Telefones adicionais', whatsapp: 'WhatsApp', email: 'E-mail principal', emails: 'E-mails adicionais', category: 'Categoria', tags: 'Etiquetas', notes: 'Observações', favorite: 'Favorito' }
const FIELD_KEYS = Object.keys(FIELD_LABELS)
const IMPORT_STATUSES = ['imported', 'updated', 'failed', 'ignored', 'rejected']

export function ContactsImportExport({ categories, setupReady, query, category, source, sync, selectedIds, onImported }: { categories: Category[]; setupReady: boolean; query: string; category: string; source: string; sync: string; selectedIds: string[]; onImported: () => void }) {
  const [mode, setMode] = useState<'import' | 'export' | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  const [headers, setHeaders] = useState<string[]>([])
  const [mapping, setMapping] = useState<Record<string, number | number[]>>({})
  const [rows, setRows] = useState<ParsedRow[]>([])
  const [matches, setMatches] = useState<Record<number, Array<{ id: string; name: string; organization: string | null }>>>({})
  const [duplicateChoices, setDuplicateChoices] = useState<Record<number, { mode: 'ignore' | 'update' | 'separate'; contactId: string }>>({})
  const [defaultCategory, setDefaultCategory] = useState(categories[0]?.id ?? '')
  const [syncPreference, setSyncPreference] = useState<'local_only' | 'bidirectional'>('local_only')
  const [format, setFormat] = useState<'xlsx' | 'csv' | 'vcf'>('xlsx')
  const [scope, setScope] = useState<'all' | 'current' | 'selected'>(selectedIds.length ? 'selected' : 'current')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [exportSync, setExportSync] = useState('')
  const [exportCategory, setExportCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<Array<{ rowNumber: number; status: string }>>([])
  const [runId, setRunId] = useState('')

  const validRows = useMemo(() => rows.filter(row => row.errors.length === 0), [rows])
  const internalDuplicates = useMemo(() => {
    const seen = new Map<string, number[]>()
    for (const row of validRows) for (const key of [...normalizeImportMatchValues(row.fields).emails, ...normalizeImportMatchValues(row.fields).phones]) seen.set(key, [...(seen.get(key) ?? []), row.rowNumber])
    return new Set([...seen.values()].filter(items => items.length > 1).flat())
  }, [validRows])
  const duplicateCount = new Set([...Object.keys(matches).map(Number), ...internalDuplicates]).size

  function close() {
    if (busy && !window.confirm('A operação atual será interrompida. Os lotes já confirmados permanecerão registrados e poderão ser repetidos com segurança. Fechar?')) return
    setMode(null); setFile(null); setBytes(null); setRows([]); setMatches({}); setResult([]); setMessage(''); setProgress(0); setRunId('')
  }

  async function parseFile(selected: File, chosenMapping?: Record<string, number | number[]>) {
    setMessage('')
    setMatches({}); setDuplicateChoices({})
    if (selected.size > CONTACT_IMPORT_LIMITS.bytes) { setMessage('O arquivo ultrapassa o limite de 5 MB.'); return }
    setBusy(true)
    try {
      const contents = bytes ?? new Uint8Array(await selected.arrayBuffer())
      const parsed = await parseContactImport(contents, selected.name, chosenMapping)
      setBytes(contents); setFile(selected); setHeaders(parsed.headers); setMapping(parsed.mapping); setRows(parsed.rows)
      const valid = parsed.rows.filter(row => !row.errors.length)
      if (valid.length) {
        const duplicateMap: Record<number, Array<{ id: string; name: string; organization: string | null }>> = {}
        for (let offset = 0; offset < valid.length; offset += 100) {
          const response = await fetch('/api/contacts/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ action: 'preview', records: valid.slice(offset, offset + 100).map(row => ({ rowNumber: row.rowNumber, fields: row.fields })) }) })
          const data = await response.json()
          if (!response.ok) throw new Error(data.error ?? 'Não foi possível conferir duplicidades.')
          for (const match of data.matches ?? []) if (match.contacts?.length) duplicateMap[match.rowNumber] = match.contacts
        }
        setMatches(duplicateMap)
        setDuplicateChoices(Object.fromEntries(Object.entries(duplicateMap).map(([rowNumber, contacts]) => [rowNumber, { mode: 'ignore', contactId: contacts[0]?.id ?? '' }])))
      } else { setMatches({}); setDuplicateChoices({}) }
      setMessage(`${parsed.rows.length} registros encontrados. ${valid.length} válidos e ${parsed.rows.length - valid.length} inválidos.`)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível ler o arquivo.'); setRows([]) }
    finally { setBusy(false) }
  }

  async function changeMapping(field: string, index: number) {
    const next: Record<string, number | number[]> = { ...mapping }
    if (index < 0) delete next[field]; else next[field] = index
    setMapping(next)
    if (file && bytes) await parseFile(file, next)
  }

  async function changeMultiMapping(field: string, indexes: number[]) {
    const next: Record<string, number | number[]> = { ...mapping }
    if (indexes.length) next[field] = indexes; else delete next[field]
    setMapping(next)
    if (file && bytes) await parseFile(file, next)
  }

  async function importRows() {
    if (!validRows.length || !defaultCategory || busy) return
    const selectedRows = validRows.filter(row => {
      const choice = duplicateChoices[row.rowNumber]
      if (internalDuplicates.has(row.rowNumber) && (!choice || choice.mode !== 'separate')) return false
      if (!matches[row.rowNumber]?.length) return true
      return choice?.mode !== 'ignore'
    })
    if (!selectedRows.length) { setMessage('Escolha manter separados os registros que deseja importar; duplicidades ignoradas não serão gravadas.'); return }
    if (!window.confirm(`Confirmar a gravação de ${selectedRows.length} contato(s)? Os novos registros serão privados. Nenhuma chamada será feita ao Google.`)) return
    const operationId = runId || crypto.randomUUID()
    setRunId(operationId); setBusy(true); setMessage(''); setProgress(0)
    const outcomeMap = new Map(result.map(item => [item.rowNumber, item]))
    for (const row of rows) {
      if (row.errors.length) outcomeMap.set(row.rowNumber, { rowNumber: row.rowNumber, status: 'rejected' })
      else if ((matches[row.rowNumber]?.length || internalDuplicates.has(row.rowNumber)) && duplicateChoices[row.rowNumber]?.mode !== 'separate' && duplicateChoices[row.rowNumber]?.mode !== 'update') outcomeMap.set(row.rowNumber, { rowNumber: row.rowNumber, status: 'ignored' })
    }
    setResult([...outcomeMap.values()])
    try {
      for (let offset = 0; offset < selectedRows.length; offset += CONTACT_IMPORT_LIMITS.batch) {
        const batch = selectedRows.slice(offset, offset + CONTACT_IMPORT_LIMITS.batch).map(row => {
          const choice = duplicateChoices[row.rowNumber]
          const importedCategory = categories.find(item => item.name.trim().toLocaleLowerCase('pt-BR') === String(row.fields.categoryName || '').trim().toLocaleLowerCase('pt-BR'))
          return { rowNumber: row.rowNumber, categoryId: importedCategory?.id ?? defaultCategory, fields: { ...row.fields, syncPreference }, updateContactId: choice?.mode === 'update' ? choice.contactId : null }
        })
        const response = await fetch('/api/contacts/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ action: 'import', runId: operationId, categoryId: defaultCategory, records: batch }) })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error ?? 'Falha ao gravar o lote.')
        for (const outcome of (data.results ?? [])) outcomeMap.set(outcome.rowNumber, outcome)
        setResult([...outcomeMap.values()]); setProgress(Math.min(100, Math.round((offset + batch.length) / selectedRows.length * 100)))
      }
      const outcomes = [...outcomeMap.values()]
      const successful = outcomes.filter(row => row.status === 'imported' || row.status === 'updated').length
      const failures = outcomes.filter(row => row.status === 'failed' || row.status === 'rejected').length
      setMessage(`Concluído: ${successful} contato(s) importado(s)/atualizado(s), ${failures} falha(s).`)
      onImported()
    } catch (error) { setMessage(error instanceof Error ? `${error.message} A operação pode ser repetida sem duplicar linhas já confirmadas.` : 'Importação interrompida; você pode repetir com segurança.'); setResult([...outcomeMap.values()]) }
    finally { setBusy(false) }
  }

  async function exportContacts() {
    if (scope === 'selected' && !selectedIds.length) { setMessage('Selecione contatos na lista antes de exportar.'); return }
    setBusy(true); setMessage('Gerando arquivo…')
    try {
      const response = await fetch('/api/contacts/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ format, scope, selectedIds, filters: { q: scope === 'current' ? query : '', category: scope === 'current' ? category : exportCategory, source: scope === 'current' ? source : '', sync: exportSync || (scope === 'current' ? sync : ''), favorites: favoritesOnly } }) })
      if (!response.ok) { const body = await response.json(); throw new Error(body.error ?? 'Não foi possível exportar.') }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? `contatos.${format}`; link.click(); URL.revokeObjectURL(url); setMessage('Arquivo exportado.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao exportar.') }
    finally { setBusy(false) }
  }

  return <>
    <button type="button" className="btn-base btn-secondary btn-sm" disabled={!setupReady} onClick={() => { setMode('import'); setMessage('') }}>Importar</button>
    <button type="button" className="btn-base btn-secondary btn-sm" disabled={!setupReady} onClick={() => { setMode('export'); setMessage(''); setScope(selectedIds.length ? 'selected' : 'current') }}>Exportar{selectedIds.length ? ` (${selectedIds.length})` : ''}</button>
    {mode && <div className={styles.overlay}><section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="contacts-io-title">
      <header><div><p>Agenda de contatos</p><h2 id="contacts-io-title">{mode === 'import' ? 'Importar contatos' : 'Exportar contatos'}</h2></div><button type="button" onClick={close} aria-label="Fechar" disabled={busy}>×</button></header>
      <div className={styles.ioBody}>
        {mode === 'import' ? <>
          <div className={styles.ioActions}><a className="btn-base btn-secondary btn-xs" href="/api/contacts/export?template=xlsx">Baixar modelo Excel</a><a className="btn-base btn-secondary btn-xs" href="/api/contacts/export?template=csv">Baixar modelo CSV</a><a className="btn-base btn-secondary btn-xs" href="/api/contacts/export?template=txt">Instruções</a></div>
          <p className={styles.ioHint}>XLSX, XLS, CSV (inclui Google Contatos) e VCF · até 5 MB e 2.000 registros. A leitura de planilhas é carregada somente ao selecionar um arquivo. Modelos usam telefones como texto.</p>
          <label className={styles.ioUpload}>Selecionar arquivo<input type="file" accept=".xlsx,.xls,.csv,.vcf,.vcard,text/csv,text/vcard" disabled={busy} onChange={event => { const nextFile = event.currentTarget.files?.[0]; if (nextFile) { setBytes(null); void parseFile(nextFile) } }} /></label>
          {!!headers.length && <>
            <div className={styles.ioStats}><span>{rows.length} encontrados</span><span>{validRows.length} válidos</span><span>{Math.max(0,validRows.length-duplicateCount)} novos estimados</span><span>{duplicateCount} possíveis duplicidades</span><span>{rows.length-validRows.length} inválidos</span></div>
            <div className={styles.ioSettings}><label>Categoria padrão<select value={defaultCategory} onChange={event => setDefaultCategory(event.target.value)}>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Sincronização futura<select value={syncPreference} onChange={event => setSyncPreference(event.target.value as 'local_only'|'bidirectional')}><option value="local_only">Manter somente no CRM</option><option value="bidirectional">Marcar para futura sincronização Google</option></select></label></div>
            <details className={styles.ioMapping}><summary>Revisar mapeamento de colunas</summary><div>{FIELD_KEYS.map(key => <label key={key}>{FIELD_LABELS[key]}{key === 'phones' || key === 'emails' ? <select multiple value={Array.isArray(mapping[key]) ? mapping[key].map(String) : mapping[key] === undefined ? [] : [String(mapping[key])]} onChange={event => void changeMultiMapping(key, [...event.currentTarget.selectedOptions].map(option => Number(option.value)))}>{headers.map((header,index) => <option key={`${header}-${index}`} value={index}>{header || `Coluna ${index+1}`}</option>)}</select> : <select value={Number(mapping[key] ?? -1)} onChange={event => void changeMapping(key, Number(event.target.value))}><option value={-1}>Não importar</option>{headers.map((header,index) => <option key={`${header}-${index}`} value={index}>{header || `Coluna ${index+1}`}</option>)}</select>}</label>)}</div></details>
            <div className={styles.ioPreview}><table><thead><tr><th>Linha</th><th>Contato</th><th>Canais</th><th>Validação / duplicidade</th><th>Ação</th></tr></thead><tbody>{rows.slice(0,300).map(row => { const candidates = matches[row.rowNumber] ?? []; const choice = duplicateChoices[row.rowNumber]; return <tr key={row.rowNumber}><td>{row.rowNumber}</td><td>{row.fields.displayName}<small>{row.fields.organizationName}</small></td><td>{row.fields.methods.map((item: any) => item.value).join(' · ')}</td><td>{row.errors.length ? row.errors.join(' ') : candidates.length ? candidates.map(item => item.name).join(', ') : internalDuplicates.has(row.rowNumber) ? 'Possível duplicidade no arquivo' : 'Válido'}</td><td>{(candidates.length || internalDuplicates.has(row.rowNumber)) && <select aria-label={`Ação para linha ${row.rowNumber}`} value={choice?.mode ?? 'ignore'} onChange={event => setDuplicateChoices(current => ({ ...current, [row.rowNumber]: { mode: event.target.value as any, contactId: choice?.contactId || candidates[0]?.id || '' } }))}><option value="ignore">Ignorar</option><option value="separate">Manter separado</option>{candidates.length > 0 && <option value="update">Atualizar existente</option>}</select>}{choice?.mode === 'update' && candidates.length > 1 && <select aria-label={`Contato existente da linha ${row.rowNumber}`} value={choice.contactId} onChange={event => setDuplicateChoices(current => ({ ...current, [row.rowNumber]: { ...choice, contactId: event.target.value } }))}>{candidates.map(item => <option key={item.id} value={item.id}>{item.name}{item.organization ? ` · ${item.organization}` : ''}</option>)}</select>}</td></tr> })}</tbody></table>{rows.length>300 && <p>Prévia limitada às primeiras 300 linhas; a confirmação considera o arquivo inteiro.</p>}</div>
            {!!result.length && <div className={styles.ioStats}>{IMPORT_STATUSES.map(status => <span key={status}>{status}: {result.filter(row => row.status===status).length}</span>)}</div>}
            {busy && <progress className={styles.ioProgress} max={100} value={progress} aria-label="Progresso da importação" />}
          </>}
        </> : <>
          <p className={styles.ioHint}>A exportação considera somente registros que sua sessão pode consultar. Contatos privados de outros usuários, tokens e identificadores internos não são incluídos.</p>
          <div className={styles.ioSettings}><label>Escopo<select value={scope} onChange={event => setScope(event.target.value as any)}><option value="all">Todos os contatos autorizados</option><option value="current">Pesquisa e filtros atuais</option><option value="selected" disabled={!selectedIds.length}>Contatos selecionados ({selectedIds.length})</option></select></label><label>Formato<select value={format} onChange={event => setFormat(event.target.value as any)}><option value="xlsx">Excel XLSX</option><option value="csv">CSV (compatível com Google Contatos)</option><option value="vcf">VCF / vCard</option></select></label></div>
          {scope === 'all' && <label className={styles.exportCategory}>Categoria<select value={exportCategory} onChange={event => setExportCategory(event.target.value)}><option value="">Todas as categorias</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          <div className={styles.ioSettings}><label className={styles.ioCheck}><input type="checkbox" checked={favoritesOnly} onChange={event => setFavoritesOnly(event.target.checked)} />Somente favoritos</label><label>Sincronização<select value={exportSync} onChange={event => setExportSync(event.target.value)}><option value="">Qualquer situação</option><option value="synced">Sincronizados</option><option value="local_only">Somente CRM</option></select></label></div>
          {format === 'csv' && <p className={styles.ioHint}>CSV usa UTF-8 com BOM e separador ponto e vírgula. Os campos com caracteres que podem iniciar fórmulas são escapados.</p>}
        </>}
        {message && <p className={styles.ioMessage} role="status">{message}</p>}
      </div>
      <footer><button className="btn-base btn-secondary btn-sm" type="button" disabled={busy} onClick={close}>Cancelar</button>{mode === 'export' ? <button className="btn-base btn-primary btn-sm" type="button" disabled={busy || !setupReady} onClick={() => void exportContacts()}>{busy?'Preparando…':'Exportar'}</button> : <button className="btn-base btn-primary btn-sm" type="button" disabled={busy || !validRows.length || !defaultCategory} onClick={() => void importRows()}>{busy?`Importando ${progress}%…`:'Validar e importar'}</button>}</footer>
    </section></div>}
  </>
}
