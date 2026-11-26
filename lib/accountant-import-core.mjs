export const ACCOUNTANT_IMPORT_COLUMN_GROUPS = {
  base: [
    ['tipo_pessoa', 'Tipo de pessoa: individual ou office.', true],
    ['nome_razao_social', 'Nome do contador ou razão social do escritório.', true],
    ['cpf_cnpj', 'CPF (opcional para individual) ou CNPJ (obrigatório para office). Digite como texto.', false],
    ['email', 'E-mail de contato.', false],
    ['telefone', 'Telefone com DDD.', false],
    ['observacoes', 'Observações internas.', false],
    ['ativo', 'Ativo ou inativo. Padrão: ativo.', false],
  ],
  details: [
    ['nome_fantasia', 'Nome fantasia do escritório.', false],
    ['nome_contato', 'Pessoa responsável pelo contato.', false],
    ['celular', 'Celular com DDD.', false],
    ['whatsapp', 'WhatsApp com DDD.', false],
    ['cep', 'CEP. Digite como texto para preservar zeros iniciais.', false],
    ['logradouro', 'Logradouro.', false],
    ['numero', 'Número do endereço; texto permite s/n.', false],
    ['complemento', 'Complemento do endereço.', false],
    ['bairro', 'Bairro.', false],
    ['cidade', 'Cidade.', false],
    ['uf', 'UF com duas letras.', false],
  ],
  relationship: [['tipo_relacionamento', 'lead, partner ou vazio para sem classificação.', false]],
}

export function getAccountantImportColumns({ detailsReady = true, relationshipReady = true } = {}) {
  return [
    ...ACCOUNTANT_IMPORT_COLUMN_GROUPS.base,
    ...(detailsReady ? ACCOUNTANT_IMPORT_COLUMN_GROUPS.details : []),
    ...(relationshipReady ? ACCOUNTANT_IMPORT_COLUMN_GROUPS.relationship : []),
  ].map(([key]) => key)
}

const text = (value) => String(value ?? '').trim()

export function validateAccountantImportFile(name, size) {
  if (!/\.(xlsx|xls|csv)$/i.test(String(name ?? ''))) return 'Selecione um arquivo XLSX, XLS ou CSV.'
  if (!Number.isFinite(Number(size)) || Number(size) < 0 || Number(size) > 5 * 1024 * 1024) return 'O arquivo deve ter até 5 MB.'
  return null
}

export function normalizeAccountantImportRow(values, headers, rowNumber) {
  const raw = Object.fromEntries(headers.map((header, index) => [text(header).toLowerCase(), text(values[index])]))
  const kindInput = (raw.tipo_pessoa ?? '').toLowerCase()
  const kind = ['individual', 'pf', 'pessoa física', 'pessoa fisica'].includes(kindInput)
    ? 'individual'
    : ['office', 'pj', 'pessoa jurídica', 'pessoa juridica'].includes(kindInput) ? 'office' : kindInput
  const taxRaw = raw.cpf_cnpj ?? ''
  const taxId = kind === 'individual' ? taxRaw.replace(/\D/g, '') : taxRaw.replace(/[.\/-]/g, '').toUpperCase()
  const activeInput = (raw.ativo ?? '').toLowerCase()
  let active = true
  let activeError = null
  if (activeInput && ['false', '0', 'não', 'nao', 'inativo', 'inactive'].includes(activeInput)) active = false
  else if (activeInput && !['true', '1', 'sim', 'ativo', 'active'].includes(activeInput)) activeError = 'Use ativo/inativo, sim/não ou true/false.'
  const relationship = (raw.tipo_relacionamento ?? '').toLowerCase()
  const fields = {
    kind,
    name: text(raw.nome_razao_social),
    tax_id: taxId || null,
    email: text(raw.email).toLowerCase() || null,
    phone: text(raw.telefone) || null,
    notes: text(raw.observacoes) || null,
    active,
    trade_name: text(raw.nome_fantasia) || null,
    contact_name: text(raw.nome_contato) || null,
    mobile_phone: text(raw.celular) || null,
    whatsapp: text(raw.whatsapp) || null,
    postal_code: text(raw.cep).replace(/\D/g, '') || null,
    address_line: text(raw.logradouro) || null,
    address_number: text(raw.numero) || null,
    address_extra: text(raw.complemento) || null,
    district: text(raw.bairro) || null,
    city: text(raw.cidade) || null,
    state: text(raw.uf).toUpperCase() || null,
    relationship_type: relationship || null,
  }
  const errors = []
  if (!['individual', 'office'].includes(kind)) errors.push('Tipo de pessoa inválido; use individual ou office.')
  if (fields.name.length < 2) errors.push('Nome/razão social deve ter pelo menos 2 caracteres.')
  if (kind === 'office' && !fields.tax_id) errors.push('CNPJ obrigatório para escritório.')
  if (activeError) errors.push(activeError)
  if (relationship && !['lead', 'partner'].includes(relationship)) errors.push('Relacionamento inválido; use lead, partner ou deixe vazio.')
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) errors.push('E-mail inválido.')
  if (fields.name.length > 240) errors.push('Nome/razão social excede 240 caracteres.')
  if (fields.email && fields.email.length > 254) errors.push('E-mail excede 254 caracteres.')
  return { rowNumber, fields, errors }
}

const objectFieldToHeader = {
  kind: 'tipo_pessoa', name: 'nome_razao_social', tax_id: 'cpf_cnpj', email: 'email', phone: 'telefone',
  notes: 'observacoes', active: 'ativo', trade_name: 'nome_fantasia', contact_name: 'nome_contato',
  mobile_phone: 'celular', whatsapp: 'whatsapp', postal_code: 'cep', address_line: 'logradouro',
  address_number: 'numero', address_extra: 'complemento', district: 'bairro', city: 'cidade',
  state: 'uf', relationship_type: 'tipo_relacionamento',
}

export function normalizeAccountantImportObject(input, rowNumber) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const headers = Object.values(objectFieldToHeader)
  const values = Object.keys(objectFieldToHeader).map((field) => source[field])
  return normalizeAccountantImportRow(values, headers, rowNumber)
}

export function findDuplicateAccountantRows(rows) {
  const seen = new Set()
  const duplicateRows = new Set()
  for (const row of rows) {
    const taxId = row.fields.tax_id
    if (!taxId) continue
    if (seen.has(taxId)) duplicateRows.add(row.rowNumber)
    else seen.add(taxId)
  }
  return duplicateRows
}
