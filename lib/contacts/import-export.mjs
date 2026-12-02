export const CONTACT_IMPORT_LIMITS = Object.freeze({ bytes: 5 * 1024 * 1024, rows: 2000, batch: 50 })

const FIELD_ALIASES = {
  displayName: ['nome', 'nome do contato', 'contact name', 'name', 'full name', 'formatted name'],
  organizationName: ['empresa', 'nome da empresa', 'organizacao', 'organização', 'organization', 'company', 'company name', 'nome fantasia', 'trade name'],
  responsibleName: ['responsavel', 'responsável', 'pessoa responsavel', 'contact person', 'responsible', 'contact name'],
  jobTitle: ['cargo', 'job title', 'title'], department: ['departamento', 'department'],
  phone: ['telefone', 'telefone principal', 'phone', 'phone 1 - value', 'phone 1 - value'],
  phones: ['telefones adicionais', 'additional phones', 'phone 2 - value', 'phone 3 - value'],
  whatsapp: ['whatsapp', 'whats app', 'mobile phone'], email: ['email', 'e-mail', 'email principal', 'email 1 - value'],
  emails: ['emails adicionais', 'e-mails adicionais', 'additional emails', 'email 2 - value', 'email 3 - value'],
  category: ['categoria', 'category', 'group membership'], tags: ['etiquetas', 'tags', 'labels'],
  notes: ['observacoes', 'observações', 'notes', 'description'], favorite: ['favorito', 'favorite', 'starred'],
}

const normalizeHeader = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/[^a-z0-9]/g, '')
export function detectContactColumns(headers = []) {
  const normalized = headers.map(normalizeHeader)
  const mapping = {}
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    const aliasSet = aliases.map(normalizeHeader)
    const index = normalized.findIndex(header => aliasSet.includes(header))
    if (index >= 0) mapping[field] = index
  }
  const emailColumns = normalized.flatMap((header, index) => /^(e)?mail\d*value$/.test(header) ? [index] : [])
  const phoneColumns = normalized.flatMap((header, index) => /^phone\d*value$/.test(header) ? [index] : [])
  if (emailColumns.length) { mapping.email = emailColumns[0]; if (emailColumns.length > 1) mapping.emails = emailColumns.slice(1) }
  if (phoneColumns.length) { mapping.phone = phoneColumns[0]; if (phoneColumns.length > 1) mapping.phones = phoneColumns.slice(1) }
  const organizationColumn = normalized.findIndex(header => /^organization\d*name$/.test(header))
  if (organizationColumn >= 0) mapping.organizationName = organizationColumn
  const titleColumn = normalized.findIndex(header => /^organization\d*title$/.test(header))
  if (titleColumn >= 0) mapping.jobTitle = titleColumn
  const responsibleColumn = normalized.findIndex(header => /^(nomedo)?responsavel$|^pessoaresponsavel$/.test(header))
  if (responsibleColumn >= 0) mapping.responsibleName = responsibleColumn
  if (mapping.displayName === undefined) { const givenName = normalized.findIndex(header => header === 'givenname'); if (givenName >= 0) mapping.displayName = givenName }
  return mapping
}

function validateZipWorkbook(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50) throw new Error('O conteúdo não corresponde a um arquivo XLSX válido.')
  const start = Math.max(0, bytes.length - 65557)
  let eocd = -1
  for (let offset = bytes.length - 22; offset >= start; offset--) if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break }
  if (eocd < 0) throw new Error('A estrutura do XLSX está incompleta.')
  const entries = view.getUint16(eocd + 10, true)
  const centralSize = view.getUint32(eocd + 12, true)
  let cursor = view.getUint32(eocd + 16, true)
  if (!entries || entries > 500 || cursor + centralSize > bytes.length) throw new Error('A planilha tem estrutura fora dos limites permitidos.')
  let totalExpanded = 0; let hasContentTypes = false
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('A estrutura compactada da planilha é inválida.')
    const flags = view.getUint16(cursor + 8, true); const expanded = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true); const extraLength = view.getUint16(cursor + 30, true); const commentLength = view.getUint16(cursor + 32, true)
    if (flags & 1 || expanded > 10 * 1024 * 1024) throw new Error('A planilha contém conteúdo protegido ou excede os limites de descompactação.')
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    if (name === '[Content_Types].xml') hasContentTypes = true
    totalExpanded += expanded
    cursor += 46 + nameLength + extraLength + commentLength
  }
  if (!hasContentTypes || totalExpanded > 30 * 1024 * 1024) throw new Error('A planilha excede os limites seguros de processamento.')
}

function splitValues(value) {
  return String(value ?? '').split(/[;\n|]/).map(item => item.trim()).filter(Boolean)
}
function truthy(value) { return /^(1|sim|yes|true|x|favorito)$/i.test(String(value ?? '').trim()) }
function readMappedRow(values, mapping, rowNumber) {
  const read = key => mapping[key] === undefined ? '' : (Array.isArray(mapping[key]) ? mapping[key] : [mapping[key]]).map(index => String(values[index] ?? '').trim()).filter(Boolean).join(';')
  const emails = [...splitValues(read('email')), ...splitValues(read('emails'))]
  const phones = [...splitValues(read('phone')), ...splitValues(read('phones'))]
  const whatsapp = splitValues(read('whatsapp'))
  const methods = []
  for (const [index, value] of [...new Set(emails.map(value => value.trim()))].entries()) methods.push({ kind: 'email', value, primary: index === 0, whatsapp: false })
  for (const [index, value] of [...new Set([...phones, ...whatsapp])].entries()) methods.push({ kind: 'phone', value, primary: index === 0, whatsapp: whatsapp.includes(value) })
  const displayName = read('displayName') || read('organizationName')
  const errors = []
  if (!displayName) errors.push('Informe o nome do contato ou da empresa.')
  if (methods.length > 40) errors.push('Mais de 40 telefones/e-mails nesta linha.')
  if (methods.some(method => method.kind === 'email' && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(method.value))) errors.push('Há um endereço de e-mail inválido.')
  if (methods.some(method => method.kind === 'phone' && (method.value.replace(/\D/g, '').length < 7 || method.value.replace(/\D/g, '').length > 15))) errors.push('Há um telefone inválido.')
  const tags = splitValues(read('tags')).slice(0, 20)
  return { rowNumber, errors, fields: { displayName: displayName.slice(0, 180), organizationName: read('organizationName').slice(0, 180), responsibleName: read('responsibleName').slice(0, 180), jobTitle: read('jobTitle').slice(0, 120), department: read('department').slice(0, 120), notes: read('notes').slice(0, 10000), categoryName: read('category').slice(0, 60), tags, favorite: truthy(read('favorite')), methods } }
}

function parseVcard(text) {
  const unfolded = text.replace(/=\r?\n/g, '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const cards = []; let card = null
  for (const line of unfolded) {
    if (/^BEGIN:VCARD/i.test(line)) { card = {}; continue }
    if (/^END:VCARD/i.test(line)) { if (card) cards.push(card); card = null; continue }
    if (!card) continue
    const colon = line.indexOf(':'); if (colon < 0) continue
    const header = line.slice(0, colon); const key = header.split(';')[0].toUpperCase(); let value = line.slice(colon + 1)
    const params = header.split(';').slice(1).join(';')
    if (/ENCODING=QUOTED-PRINTABLE/i.test(params)) {
      const bytes = []
      for (let index = 0; index < value.length; index++) {
        const hex = value.slice(index + 1, index + 3)
        if (value[index] === '=' && /^[0-9a-f]{2}$/i.test(hex)) { bytes.push(Number.parseInt(hex, 16)); index += 2 }
        else bytes.push(...new TextEncoder().encode(value[index]))
      }
      const charset = /CHARSET=([^;]+)/i.exec(params)?.[1]?.trim() || 'utf-8'
      try { value = new TextDecoder(charset, { fatal: false }).decode(new Uint8Array(bytes)) } catch { value = new TextDecoder().decode(new Uint8Array(bytes)) }
    }
    value = value.replace(/\\([,;\\n])/g, (_, char) => char === 'n' ? '\n' : char)
    ;(card[key] ??= []).push(value)
  }
  return cards.map((vcard, index) => {
    const name = vcard.FN?.[0] || [vcard.N?.[0]?.split(';').filter(Boolean).reverse().join(' ')].filter(Boolean).join('') || vcard.ORG?.[0] || ''
    const values = [name, vcard.ORG?.[0] ?? '', vcard['X-ABLabel']?.[0] ?? '', vcard.TITLE?.[0] ?? '', '', [...(vcard.TEL ?? [])].join(';'), '', [...(vcard.EMAIL ?? [])].join(';'), '', [...(vcard.CATEGORIES ?? [])].join(';'), '', vcard.NOTE?.[0] ?? '', '']
    return readMappedRow(values, { displayName: 0, organizationName: 1, responsibleName: 2, jobTitle: 3, phone: 5, email: 7, tags: 9, notes: 11 }, index + 1)
  })
}

export async function parseContactImport(bytes, filename, manualMapping) {
  const size = bytes?.byteLength ?? bytes?.length ?? 0
  if (!size || size > CONTACT_IMPORT_LIMITS.bytes) throw new Error('O arquivo deve ter conteúdo e no máximo 5 MB.')
  const ext = String(filename).split('.').pop()?.toLowerCase()
  if (!['xlsx', 'xls', 'csv', 'vcf', 'vcard'].includes(ext)) throw new Error('Formato não suportado. Use XLSX, XLS, CSV ou VCF.')
  if (ext === 'vcf' || ext === 'vcard') {
    const rows = parseVcard(new TextDecoder('utf-8', { fatal: false }).decode(bytes))
    if (!rows.length || rows.length > CONTACT_IMPORT_LIMITS.rows) throw new Error('O arquivo VCF não contém cartões ou excede 2.000 registros.')
    return { headers: ['Nome', 'Empresa', 'Responsável', 'Cargo', 'Departamento', 'Telefone', 'Telefones adicionais', 'E-mail', 'E-mails adicionais', 'Categoria', 'Etiquetas', 'Observações', 'Favorito'], mapping: {}, rows }
  }
  if (ext === 'xlsx') validateZipWorkbook(bytes)
  if (ext === 'xls' && ![0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((value,index)=>bytes[index]===value)) throw new Error('O conteúdo não corresponde a um arquivo XLS válido.')
  if (ext === 'csv') {
    if (bytes.includes(0) || bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error('O conteúdo não corresponde a um CSV UTF-8 válido.')
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new Error('O CSV deve estar codificado em UTF-8.') }
  }
  const XLSX = await import('xlsx')
  if (ext === 'xls') {
    const codepages = await import('xlsx/dist/cpexcel.full.mjs')
    XLSX.set_cptable(codepages)
  }
  let workbook
  try { workbook = XLSX.read(bytes, { type: 'array', raw: true, cellFormula: true, cellDates: false, codepage: 65001, sheetRows: CONTACT_IMPORT_LIMITS.rows + 2 }) } catch { throw new Error('Não foi possível ler a planilha. Confira o arquivo e tente novamente.') }
  let selected
  let selectedScore = -1
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false })
    const headerIndex = matrix.slice(0, 12).findIndex(line => detectContactColumns(line).displayName !== undefined || Object.keys(detectContactColumns(line)).length >= 2)
    const index = headerIndex >= 0 ? headerIndex : matrix.findIndex(line => line.some(value => String(value ?? '').trim()))
    if (index < 0) continue
    const score = Object.keys(detectContactColumns(matrix[index])).length
    if (!selected || score > selectedScore) { selected = { sheetName, sheet, matrix, headerIndex: index }; selectedScore = score }
  }
  if (!selected) throw new Error('A planilha não contém cabeçalho.')
  const range = selected.sheet['!fullref'] ?? selected.sheet['!ref']
  if (range) { const bounds = XLSX.utils.decode_range(range); if (bounds.e.r + 1 > CONTACT_IMPORT_LIMITS.rows + 1 || bounds.e.c + 1 > 100) throw new Error('A planilha excede 2.000 linhas ou 100 colunas.') }
  if (Object.entries(selected.sheet).some(([address, cell]) => !address.startsWith('!') && cell?.f)) throw new Error('A planilha contém fórmulas. Substitua-as pelos valores antes de importar.')
  const headers = selected.matrix[selected.headerIndex].map(value => String(value ?? '').trim())
  const mapping = manualMapping ?? detectContactColumns(headers)
  const rows = selected.matrix.slice(selected.headerIndex + 1).map((values, index) => readMappedRow(values, mapping, index + selected.headerIndex + 2)).filter(row => Object.values(row.fields).some(value => Array.isArray(value) ? value.length : Boolean(value)))
  if (!rows.length) throw new Error('Não há registros para importar.')
  if (rows.length > CONTACT_IMPORT_LIMITS.rows) throw new Error('O arquivo excede o limite de 2.000 registros.')
  return { sheetName: selected.sheetName, headers, mapping, rows }
}

export function normalizeImportMatchValues(fields) {
  const emails = fields.methods.filter(item => item.kind === 'email').map(item => item.value.trim().toLocaleLowerCase('pt-BR'))
  const phones = fields.methods.filter(item => item.kind === 'phone').map(item => item.value.replace(/\D/g, ''))
  return { emails: [...new Set(emails)], phones: [...new Set(phones)] }
}

export function spreadsheetSafeText(value) {
  const text = String(value ?? '')
  return /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? `'${text}` : text
}

export function quoteCsv(value) { return `"${spreadsheetSafeText(value).replace(/"/g, '""')}"` }
export function buildContactCsv(rows, headers, delimiter = ',') { return `\uFEFF${headers.map(quoteCsv).join(delimiter)}\r\n${rows.map(row => row.map(quoteCsv).join(delimiter)).join('\r\n')}` }

export function buildVcard(contact) {
  const esc = value => String(value ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${esc(contact.name)}`]
  if (contact.organization) lines.push(`ORG:${esc(contact.organization)}`)
  if (contact.title) lines.push(`TITLE:${esc(contact.title)}`)
  if (contact.categories?.length) lines.push(`CATEGORIES:${contact.categories.map(esc).join(',')}`)
  for (const email of contact.emails ?? []) lines.push(`EMAIL;TYPE=INTERNET:${esc(email)}`)
  for (const phone of contact.phones ?? []) lines.push(`TEL;TYPE=VOICE:${esc(phone)}`)
  if (contact.notes) lines.push(`NOTE:${esc(contact.notes)}`)
  lines.push('END:VCARD')
  return lines.join('\r\n')
}
