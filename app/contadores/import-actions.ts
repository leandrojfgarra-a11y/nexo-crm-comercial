'use server'

import { revalidatePath } from 'next/cache'
import { normalizeAccountantImportObject, findDuplicateAccountantRows } from '@/lib/accountant-import-core.mjs'
import { parseAccountantIdentity } from '@/lib/accountant-identity'
import { validCpf, validCnpj } from '@/lib/crm-validation'
import { hasAccountantRelationshipSchema, hasCompleteAccountantSchema } from '@/lib/customer-schema'
import { updateAccountantForCompany } from '@/lib/accountant-update'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAdministrativeCommercialActor } from '@/lib/tenant/commercial-authorization.server'
import { assertAdministrativeOperation } from '@/lib/tenant/commercial-authorization'

export type AccountantImportMode = 'ignore' | 'update'
export type AccountantImportInput = { rowNumber: number; fields: Record<string, unknown> }
export type AccountantImportResult = { rowNumber: number; status: 'imported' | 'updated' | 'ignored' | 'rejected'; reason?: string }

function normalizeAndValidate(input: AccountantImportInput) {
  const row = normalizeAccountantImportObject(input?.fields, input?.rowNumber)
  const errors = [...row.errors]
  const identity = parseAccountantIdentity(String(row.fields.kind), row.fields.name, String(row.fields.tax_id ?? ''))
  if ('error' in identity) {
    const message = identity.error === 'tax-required' ? 'CNPJ obrigatório para escritório.'
      : identity.error === 'tax-invalid' ? 'CPF/CNPJ inválido.'
      : identity.error === 'name-invalid' ? 'Nome/razão social inválido.' : 'Tipo de pessoa inválido.'
    if (!errors.includes(message)) errors.push(message)
  } else if (identity.value.taxId && !(identity.value.kind === 'individual' ? validCpf(identity.value.taxId) : validCnpj(identity.value.taxId))) {
    errors.push('CPF/CNPJ inválido.')
  }
  for (const [field, label] of [
    ['phone', 'Telefone'], ['notes', 'Observações'], ['trade_name', 'Nome fantasia'], ['contact_name', 'Contato'],
    ['mobile_phone', 'Celular'], ['whatsapp', 'WhatsApp'], ['postal_code', 'CEP'], ['address_line', 'Logradouro'],
    ['address_number', 'Número'], ['address_extra', 'Complemento'], ['district', 'Bairro'], ['city', 'Cidade'], ['state', 'UF'],
  ] as const) {
    const value = row.fields[field]
    if (typeof value === 'string' && value.length > 500) errors.push(`${label} excede 500 caracteres.`)
  }
  return { ...row, errors, identity: 'error' in identity ? null : identity.value }
}

export async function checkAccountantImportDuplicates(taxIds: string[]) {
  const supabase = await createAdminClient()
  const { tenant, actor } = await resolveAdministrativeCommercialActor(supabase)
  assertAdministrativeOperation(actor)
  const values = [...new Set((Array.isArray(taxIds) ? taxIds.slice(0, 2000) : []).map(value => String(value).trim()).filter(Boolean))]
  if (!values.length) return { ok: true as const, matches: [] as { taxId: string; name: string }[] }
  const matches: { taxId: string; name: string }[] = []
  for (let offset = 0; offset < values.length; offset += 200) {
    const { data, error } = await supabase.from('accountants').select('tax_id,name')
      .eq('company_id', tenant.companyId).in('tax_id', values.slice(offset, offset + 200))
    if (error) return { ok: false as const, error: 'Não foi possível verificar as duplicidades nesta empresa.' }
    for (const row of data ?? []) if (row.tax_id) matches.push({ taxId: row.tax_id, name: row.name })
  }
  return { ok: true as const, matches }
}

export async function importAccountantBatch(inputs: AccountantImportInput[], mode: AccountantImportMode) {
  const supabase = await createAdminClient()
  const { tenant, actor } = await resolveAdministrativeCommercialActor(supabase)
  assertAdministrativeOperation(actor)
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 50) {
    return { ok: false as const, error: 'Envie um lote de 1 a 50 linhas.' }
  }
  if (mode !== 'ignore' && mode !== 'update') return { ok: false as const, error: 'Estratégia de duplicidade inválida.' }

  const detailsReady = await hasCompleteAccountantSchema(supabase)
  const relationshipReady = await hasAccountantRelationshipSchema(supabase)
  const rows = inputs.map(normalizeAndValidate)
  const duplicateRows = findDuplicateAccountantRows(rows)
  const results: AccountantImportResult[] = rows.map(row => {
    if (duplicateRows.has(row.rowNumber)) return { rowNumber: row.rowNumber, status: 'ignored', reason: 'Documento repetido em outra linha do arquivo.' }
    if (row.errors.length) return { rowNumber: row.rowNumber, status: 'rejected', reason: row.errors.join(' ') }
    return { rowNumber: row.rowNumber, status: 'ignored', reason: 'Aguardando verificação.' }
  })
  const eligible = rows.filter(row => !duplicateRows.has(row.rowNumber) && row.errors.length === 0 && row.identity)
  const taxIds = [...new Set(eligible.map(row => row.identity!.taxId).filter((value): value is string => Boolean(value)))]
  const existingByTax = new Map<string, { id: string; name: string }>()
  for (let offset = 0; offset < taxIds.length; offset += 200) {
    const { data, error } = await supabase.from('accountants').select('id,tax_id,name')
      .eq('company_id', tenant.companyId).in('tax_id', taxIds.slice(offset, offset + 200))
    if (error) return { ok: false as const, error: 'Não foi possível revalidar duplicidades; nenhuma linha deste lote foi gravada.' }
    for (const row of data ?? []) if (row.tax_id) existingByTax.set(row.tax_id, { id: row.id, name: row.name })
  }

  const payloadFor = (row: (typeof eligible)[number]) => {
    const identity = row.identity!
    const fields = row.fields
    const payload: Record<string, string | boolean | null> = {
      company_id: tenant.companyId, kind: identity.kind, name: identity.name, tax_id: identity.taxId,
      email: fields.email, phone: fields.phone, notes: fields.notes, active: fields.active,
    }
    if (detailsReady) Object.assign(payload, {
      trade_name: fields.trade_name, contact_name: fields.contact_name, mobile_phone: fields.mobile_phone,
      whatsapp: fields.whatsapp, postal_code: fields.postal_code, address_line: fields.address_line,
      address_number: fields.address_number, address_extra: fields.address_extra, district: fields.district,
      city: fields.city, state: fields.state,
    })
    if (relationshipReady) payload.relationship_type = fields.relationship_type
    return payload
  }

  const inserts: typeof eligible = []
  const updates: { row: (typeof eligible)[number]; id: string }[] = []
  for (const row of eligible) {
    const existing = row.identity?.taxId ? existingByTax.get(row.identity.taxId) : undefined
    if (existing && mode === 'ignore') {
      results[rows.indexOf(row)] = { rowNumber: row.rowNumber, status: 'ignored', reason: 'Documento já cadastrado nesta empresa.' }
    } else if (existing) updates.push({ row, id: existing.id })
    else inserts.push(row)
  }

  for (let offset = 0; offset < updates.length; offset += 10) {
    const batch = updates.slice(offset, offset + 10)
    const updated = await Promise.all(batch.map(async ({ row, id }) => ({
      row,
      result: await updateAccountantForCompany(supabase, id, tenant.companyId, payloadFor(row)),
    })))
    for (const item of updated) {
      const index = rows.indexOf(item.row)
      results[index] = item.result.status === 'updated'
        ? { rowNumber: item.row.rowNumber, status: 'updated' }
        : { rowNumber: item.row.rowNumber, status: 'rejected', reason: item.result.status === 'duplicate' ? 'O documento passou a conflitar com outro cadastro.' : 'Não foi possível atualizar o cadastro desta empresa.' }
    }
  }

  if (inserts.length) {
    const { error } = await supabase.from('accountants').insert(inserts.map(payloadFor))
    if (error) {
      for (const row of inserts) {
        results[rows.indexOf(row)] = {
          rowNumber: row.rowNumber, status: 'rejected',
          reason: error.code === '23505' ? 'Documento duplicado durante a gravação; revise a planilha e tente novamente.' : 'O lote não foi gravado; revise as linhas e tente novamente.',
        }
      }
    } else {
      for (const row of inserts) results[rows.indexOf(row)] = { rowNumber: row.rowNumber, status: 'imported' }
    }
  }

  revalidatePath('/contadores')
  return { ok: true as const, results }
}
