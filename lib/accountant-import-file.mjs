import * as XLSX from 'xlsx'
import { findDuplicateAccountantRows, normalizeAccountantImportRow, validateAccountantImportFile } from './accountant-import-core.mjs'

export function parseAccountantWorkbook(bytes, fileName, allowedColumns, maxRows = 2000) {
  const fileError = validateAccountantImportFile(fileName, bytes?.byteLength ?? bytes?.length ?? -1)
  if (fileError) throw new Error(fileError)
  let workbook
  try {
    workbook = XLSX.read(bytes, { type: 'array', raw: false, cellFormula: true, cellDates: false })
  } catch {
    throw new Error('Não foi possível interpretar o arquivo. Baixe o modelo XLSX ou salve novamente como CSV.')
  }
  let selected = null
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet) continue
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true })
    const headers = (matrix[0] ?? []).map(value => String(value ?? '').trim().toLowerCase())
    if (headers.includes('tipo_pessoa') && headers.includes('nome_razao_social')) { selected = { name, sheet, matrix, headers }; break }
  }
  if (!selected) throw new Error('A planilha precisa ter os cabeçalhos tipo_pessoa e nome_razao_social na primeira linha da aba de dados.')
  const formulaCell = Object.entries(selected.sheet).find(([address, cell]) => !address.startsWith('!') && Boolean(cell?.f))
  if (formulaCell) throw new Error('Remova as fórmulas da planilha e informe os valores diretamente.')
  const duplicateHeaders = selected.headers.filter((value, index) => value && selected.headers.indexOf(value) !== index)
  if (duplicateHeaders.length) throw new Error('A planilha possui cabeçalhos repetidos.')
  const unsupported = selected.headers.filter(header => header && !allowedColumns.includes(header))
  if (unsupported.length) throw new Error(`Cabeçalho não disponível nesta versão do cadastro: ${unsupported.join(', ')}.`)
  const dataRows = selected.matrix.slice(1).map((values, index) => ({ values, rowNumber: index + 2 }))
    .filter(({ values }) => values.some(value => String(value ?? '').trim() !== ''))
  if (!dataRows.length) throw new Error('A planilha não contém linhas para importar.')
  if (dataRows.length > maxRows) throw new Error(`A planilha excede o limite de ${maxRows} linhas.`)
  const rows = dataRows.map(({ values, rowNumber }) => normalizeAccountantImportRow(values, selected.headers, rowNumber))
  for (const row of rows) {
    if (row.fields.tax_id && !/^\d+$/.test(row.fields.tax_id) && row.fields.kind === 'individual') row.errors.push('CPF deve conter somente números.')
  }
  const fileDuplicateRows = findDuplicateAccountantRows(rows)
  for (const row of rows) if (fileDuplicateRows.has(row.rowNumber)) row.errors.push('Documento repetido em outra linha deste arquivo.')
  return { sheetName: selected.name, rows }
}
