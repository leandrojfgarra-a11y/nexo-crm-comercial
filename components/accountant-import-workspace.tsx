'use client'

import { useMemo, useState } from 'react'
import { validCpf, validCnpj } from '@/lib/crm-validation'
import { findDuplicateAccountantRows, getAccountantImportColumns, type AccountantImportRow } from '@/lib/accountant-import-core.mjs'
import { checkAccountantImportDuplicates, importAccountantBatch, type AccountantImportResult } from '@/app/contadores/import-actions'

export type AccountantImportWorkspaceProps = { detailsReady: boolean; relationshipReady: boolean }
type PreviewRow = AccountantImportRow & { existingName?: string }
type Mode = 'ignore' | 'update'
const MAX_ROWS = 2000

function emptyRow(rowNumber: number, message: string): PreviewRow {
  return { rowNumber, fields: { kind: '', name: '', tax_id: null, email: null, phone: null, notes: null, active: true, trade_name: null, contact_name: null, mobile_phone: null, whatsapp: null, postal_code: null, address_line: null, address_number: null, address_extra: null, district: null, city: null, state: null, relationship_type: null }, errors: [message] }
}

export function AccountantImportWorkspace({ detailsReady, relationshipReady }: AccountantImportWorkspaceProps) {
  const [rows, setRows] = useState<PreviewRow[]>([])
  const [mode, setMode] = useState<Mode>('ignore')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [report, setReport] = useState<AccountantImportResult[] | null>(null)
  const allowedColumns = useMemo(() => getAccountantImportColumns({ detailsReady, relationshipReady }), [detailsReady, relationshipReady])
  const validRows = rows.filter(row => !row.errors.length)
  const duplicatesInFile = findDuplicateAccountantRows(rows)
  const duplicateCount = rows.filter(row => row.existingName || duplicatesInFile.has(row.rowNumber)).length

  async function readFile(file?: File) {
    setMessage('')
    setReport(null)
    setRows([])
    if (!file) return
    setBusy(true)
    try {
      const { parseAccountantWorkbook } = await import('@/lib/accountant-import-file.mjs')
      const { sheetName, rows: parsed } = parseAccountantWorkbook(new Uint8Array(await file.arrayBuffer()), file.name, allowedColumns, MAX_ROWS)
      for (const row of parsed) {
        if (row.fields.tax_id && !(row.fields.kind === 'individual' ? validCpf(row.fields.tax_id) : validCnpj(row.fields.tax_id))) row.errors.push('CPF/CNPJ inválido.')
      }
      const fileDuplicateRows = findDuplicateAccountantRows(parsed)
      for (const row of parsed) if (fileDuplicateRows.has(row.rowNumber)) row.errors.push('Documento repetido em outra linha deste arquivo.')
      setRows(parsed)
      const taxIds = parsed.filter(row => !row.errors.length && row.fields.tax_id).map(row => row.fields.tax_id!)
      const checked = await checkAccountantImportDuplicates(taxIds)
      if (!checked.ok) { setMessage(checked.error); return }
      const existing = new Map(checked.matches.map(match => [match.taxId, match.name]))
      setRows(parsed.map(row => ({ ...row, existingName: row.fields.tax_id ? existing.get(row.fields.tax_id) : undefined })))
      setMessage(`${parsed.length} linha(s) carregada(s) da aba “${sheetName}”. Confira a prévia antes de importar.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível ler este arquivo.')
      setRows([])
    } finally { setBusy(false) }
  }

  async function importRows() {
    if (!validRows.length || busy) return
    if (mode === 'update' && !window.confirm('Atualizar os cadastros que coincidirem exatamente por CPF/CNPJ dentro desta empresa? Campos opcionais vazios substituirão os valores existentes.')) return
    setBusy(true)
    setReport(null)
    const outcomes: AccountantImportResult[] = rows.filter(row => row.errors.length || duplicatesInFile.has(row.rowNumber)).map(row => ({
      rowNumber: row.rowNumber,
      status: duplicatesInFile.has(row.rowNumber) ? 'ignored' : 'rejected',
      reason: row.errors.join(' '),
    }))
    try {
      for (let offset = 0; offset < validRows.length; offset += 50) {
        const batch = validRows.slice(offset, offset + 50).map(row => ({ rowNumber: row.rowNumber, fields: row.fields as unknown as Record<string, unknown> }))
        const result = await importAccountantBatch(batch, mode)
        if (!result.ok) outcomes.push(...batch.map(row => ({ rowNumber: row.rowNumber, status: 'rejected' as const, reason: result.error })))
        else outcomes.push(...result.results)
      }
      outcomes.sort((a, b) => a.rowNumber - b.rowNumber)
      setReport(outcomes)
      const counts = { imported: 0, updated: 0, ignored: 0, rejected: 0 }
      for (const row of outcomes) counts[row.status]++
      setMessage(`Concluído: ${counts.imported} importado(s), ${counts.updated} atualizado(s), ${counts.ignored} ignorado(s), ${counts.rejected} rejeitado(s).`)
    } catch {
      setMessage('A importação foi interrompida. Confira o relatório parcial e atualize a tela antes de repetir.')
      setReport(outcomes.sort((a, b) => a.rowNumber - b.rowNumber))
    } finally { setBusy(false) }
  }

  return <section className="rounded-xl border border-slate-200 bg-surface p-4 shadow-sm" aria-labelledby="accountant-import-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="accountant-import-title" className="text-sm font-bold text-ink">Importação de planilha</h2><p className="mt-1 max-w-3xl text-xs text-muted">XLSX, XLS ou CSV; até {MAX_ROWS.toLocaleString('pt-BR')} linhas e 5 MB. A revisão não grava dados.</p></div>
      <div className="flex flex-wrap gap-2">
        <a href="/api/contadores/modelo" className="btn-base btn-secondary btn-sm">Baixar planilha modelo</a>
        <label className="btn-base btn-primary btn-sm cursor-pointer">{busy ? 'Processando…' : 'Importar planilha'}<input type="file" accept=".xlsx,.xls,.csv,text/csv" className="sr-only" disabled={busy} onChange={event => void readFile(event.currentTarget.files?.[0])} /></label>
      </div>
    </div>
    {message && <p className="msg-base mt-3 msg-info" role="status" aria-live="polite">{message}</p>}
    {!!rows.length && <div className="mt-4 grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3">
        <div className="text-xs text-ink">{rows.length} linha(s) · {validRows.length} válida(s) · {duplicateCount} duplicidade(s) identificada(s)</div>
        <div className="flex flex-wrap items-center gap-2 text-xs"><label htmlFor="accountant-duplicate-mode" className="font-medium">Se já existir documento:</label><select id="accountant-duplicate-mode" className="rounded-md border border-slate-300 bg-white px-2 py-1.5" value={mode} onChange={event => setMode(event.currentTarget.value as Mode)}><option value="ignore">Ignorar existente</option><option value="update">Atualizar existente</option></select><button type="button" className="btn-base btn-primary btn-sm" disabled={busy || !validRows.length} onClick={() => void importRows()}>{busy ? 'Importando…' : 'Importar válidos'}</button></div>
      </div>
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-slate-200">
        <table className="min-w-[76rem] w-full border-collapse text-left text-xs"><thead className="sticky top-0 bg-slate-50"><tr>{['Linha','Nome / tipo','CPF/CNPJ','Contato','Situação','Duplicidade','Validação'].map(label => <th key={label} className="border-b border-slate-200 px-3 py-2 font-semibold text-muted">{label}</th>)}</tr></thead><tbody>
          {rows.map(row => <tr key={row.rowNumber} className="border-b border-slate-100 align-top"><td className="px-3 py-2">{row.rowNumber}</td><td className="px-3 py-2">{row.fields.name || '—'}<span className="block text-muted">{row.fields.kind || 'tipo ausente'}</span></td><td className="px-3 py-2 font-mono">{row.fields.tax_id ? `••••${row.fields.tax_id.slice(-4)}` : 'Sem documento'}</td><td className="px-3 py-2">{row.fields.contact_name || row.fields.email || row.fields.phone || '—'}<span className="block text-muted">{row.fields.email || row.fields.phone || row.fields.whatsapp || ''}</span><span className="block text-muted">{[row.fields.city, row.fields.state].filter(Boolean).join('/')}</span></td><td className="px-3 py-2">{row.fields.active ? 'Ativo' : 'Inativo'}</td><td className="px-3 py-2">{row.existingName ? `Já existe: ${row.existingName}` : duplicatesInFile.has(row.rowNumber) ? 'Repetido no arquivo' : row.fields.tax_id ? 'Novo' : 'Conferência manual'}</td><td className={`px-3 py-2 ${row.errors.length ? 'text-red-700' : 'text-emerald-700'}`}>{row.errors.length ? row.errors.join(' ') : 'Válida'}</td></tr>)}
        </tbody></table>
      </div>
    </div>}
    {report && <div className="mt-4 rounded-lg border border-slate-200 p-3"><h3 className="text-xs font-bold text-ink">Resultado por linha</h3><ul className="mt-2 grid gap-1 text-xs">{report.map(item => <li key={item.rowNumber}>Linha {item.rowNumber}: {item.status === 'imported' ? 'importado' : item.status === 'updated' ? 'atualizado' : item.status === 'ignored' ? 'ignorado' : 'rejeitado'}{item.reason ? ` — ${item.reason}` : ''}</li>)}</ul></div>}
    {(!detailsReady || !relationshipReady) && <p className="mt-3 text-xs text-amber-800">Campos opcionais de contato/endereço ou relacionamento ainda não disponíveis no schema serão omitidos; os campos básicos continuam importáveis.</p>}
  </section>
}
