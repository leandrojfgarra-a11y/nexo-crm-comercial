import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext, TenantContextError } from '@/lib/tenant/context'
import { validateContactMethods } from '@/lib/contacts/contact-utils.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const normalized = (value: string) => value.trim().toLocaleLowerCase('pt-BR')

async function readJsonLimited(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  if (!request.body) return {}
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let total = 0
  while (true) {
    const result = await reader.read()
    if (result.done) break
    total += result.value.byteLength
    if (total > maxBytes) { await reader.cancel(); throw new RangeError('payload_too_large') }
    chunks.push(result.value)
  }
  const bytes = new Uint8Array(total); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Record<string, unknown>
}

function cleanRecord(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const maxLengths: Record<string, number> = { displayName: 180, organizationName: 180, responsibleName: 180, jobTitle: 120, department: 120, notes: 10000 }
  if (Object.entries(maxLengths).some(([key, limit]) => typeof row[key] === 'string' && (row[key] as string).trim().length > limit)) return null
  if (row.methods !== undefined && !Array.isArray(row.methods)) return null
  if (row.tags !== undefined && !Array.isArray(row.tags)) return null
  if ((Array.isArray(row.methods) && row.methods.length > 40) || (Array.isArray(row.tags) && row.tags.length > 20)) return null
  const text = (key: string, limit: number) => typeof row[key] === 'string' ? (row[key] as string).trim().slice(0, limit) : ''
  const methods = Array.isArray(row.methods) ? row.methods.map(item => {
    const method = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {}
    return { kind: method.kind === 'email' ? 'email' : method.kind === 'phone' ? 'phone' : 'invalid', value: typeof method.value === 'string' ? method.value.trim() : '', label: typeof method.label === 'string' ? method.label.slice(0, 40) : '', primary: method.primary === true, whatsapp: method.whatsapp === true }
  }) : []
  if (Array.isArray(row.tags) && row.tags.some(tag => typeof tag !== 'string' || tag.trim().length > 40)) return null
  const tags = Array.isArray(row.tags) ? [...new Set(row.tags.filter((tag): tag is string => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean))] : []
  const displayName = text('displayName', 180)
  if (!displayName || methods.some(method => method.kind === 'invalid')) return null
  const validation = validateContactMethods(methods)
  if (!validation.ok) return null
  return { displayName, organizationName: text('organizationName', 180), responsibleName: text('responsibleName', 180), jobTitle: text('jobTitle', 120), department: text('department', 120), notes: text('notes', 10000), favorite: row.favorite === true, tags, methods, syncPreference: row.syncPreference === 'bidirectional' ? 'bidirectional' : 'local_only' }
}

export async function POST(request: Request) {
  try {
    const tenant = await requireTenantContext()
    const requestLength = Number(request.headers.get('content-length') ?? 0)
    if (requestLength > 2 * 1024 * 1024) return NextResponse.json({ error: 'Lote de importação acima do limite.' }, { status: 413 })
    const body = await readJsonLimited(request, 2 * 1024 * 1024)
    const supabase = await createClient()
    if (body.action === 'preview') {
      if (!Array.isArray(body.records) || body.records.length > 2000) return NextResponse.json({ error: 'Arquivo excede o limite de prévia.' }, { status: 400 })
      const previewRows = body.records.map((item, index) => {
        const row = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {}
        return { rowNumber: Number(row.rowNumber) || index + 1, fields: cleanRecord(row.fields) }
      }).filter((item): item is { rowNumber: number; fields: NonNullable<typeof item.fields> } => Boolean(item.fields))
      const records = previewRows.map(item => item.fields)
      const emails = [...new Set(records.flatMap(record => record.methods.filter(item => item.kind === 'email').map(item => normalized(item.value))))]
      const phones = [...new Set(records.flatMap(record => record.methods.filter(item => item.kind === 'phone').map(item => item.value.replace(/\D/g, ''))))]
      if (emails.length + phones.length > 5000) return NextResponse.json({ error: 'Há canais demais para conferir duplicidades com segurança. Divida o arquivo em partes menores.' }, { status: 413 })
      const hits: Array<{ contact_id: string; value: string; kind: string }> = []
      for (let offset = 0; offset < emails.length; offset += 100) {
        const result = await supabase.from('crm_contact_methods').select('contact_id,normalized_value,kind').eq('company_id', tenant.companyId).in('normalized_value', emails.slice(offset, offset + 100)).limit(5000)
        if (result.error) throw new Error('duplicates_unavailable')
        hits.push(...(result.data ?? []).map(row => ({ contact_id: row.contact_id, value: row.normalized_value, kind: row.kind })))
      }
      for (let offset = 0; offset < phones.length; offset += 100) {
        const result = await supabase.from('crm_contact_methods').select('contact_id,normalized_value,kind').eq('company_id', tenant.companyId).in('normalized_value', phones.slice(offset, offset + 100)).limit(5000)
        if (result.error) throw new Error('duplicates_unavailable')
        hits.push(...(result.data ?? []).map(row => ({ contact_id: row.contact_id, value: row.normalized_value, kind: row.kind })))
      }
      const ids = [...new Set(hits.map(hit => hit.contact_id))]
      const contacts: Array<{ id: string; display_name: string; organization_name: string | null }> = []
      for (let offset = 0; offset < ids.length; offset += 100) {
        const result = await supabase.from('crm_contacts').select('id,display_name,organization_name').eq('company_id', tenant.companyId).is('deleted_at', null).in('id', ids.slice(offset, offset + 100)).limit(100)
        if (result.error) throw new Error('duplicates_unavailable')
        contacts.push(...(result.data ?? []))
      }
      const names = new Map(contacts.map(item => [item.id, item]))
      const matches = previewRows.map(({ rowNumber, fields: record }) => {
        const keys = new Set(record.methods.map(item => item.kind === 'email' ? normalized(item.value) : item.value.replace(/\D/g, '')))
        return { rowNumber, contacts: [...new Set(hits.filter(hit => keys.has(hit.value)).map(hit => hit.contact_id))].flatMap(id => names.get(id) ? [{ id, name: names.get(id)!.display_name, organization: names.get(id)!.organization_name }] : []).slice(0,10) }
      })
      return NextResponse.json({ matches }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (body.action !== 'import' || typeof body.runId !== 'string' || !uuidPattern.test(body.runId) || !Array.isArray(body.records) || body.records.length > 50) {
      return NextResponse.json({ error: 'Lote de importação inválido.' }, { status: 400 })
    }
    const categoryId = typeof body.categoryId === 'string' && uuidPattern.test(body.categoryId) ? body.categoryId : ''
    const category = await supabase.from('crm_contact_categories').select('id').eq('company_id', tenant.companyId).eq('id', categoryId).eq('is_active', true).maybeSingle()
    if (category.error || !category.data) return NextResponse.json({ error: 'Selecione uma categoria disponível.' }, { status: 400 })
    const results = []
    for (const item of body.records) {
      const row = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {}
      const rowNumber = Number(row.rowNumber)
      const record = cleanRecord(row.fields)
      if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > 2000 || !record) {
        results.push({ rowNumber, status: 'rejected' }); continue
      }
      const updateId = row.updateContactId === undefined || row.updateContactId === null ? null : typeof row.updateContactId === 'string' && uuidPattern.test(row.updateContactId) ? row.updateContactId : 'invalid'
      const rowCategoryId = row.categoryId === undefined || row.categoryId === null ? categoryId : typeof row.categoryId === 'string' && uuidPattern.test(row.categoryId) ? row.categoryId : ''
      if (updateId === 'invalid' || !rowCategoryId) { results.push({ rowNumber, status: 'rejected' }); continue }
      const payloadHash = createHash('sha256').update(JSON.stringify({ record, updateId, rowCategoryId })).digest('hex')
      const rpc = await supabase.rpc('import_crm_contact_row', { p_run_id: body.runId, p_row_number: rowNumber, p_payload_hash: payloadHash, p_category_id: rowCategoryId, p_contact: record, p_update_contact_id: updateId })
      if (rpc.error) {
        console.error('contacts.import-row failed', { code: rpc.error.code })
        results.push({ rowNumber, status: 'failed' })
      } else results.push({ rowNumber, status: (rpc.data as { status?: string }).status ?? 'imported', replayed: Boolean((rpc.data as { replayed?: boolean }).replayed) })
    }
    return NextResponse.json({ results }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    let status = error instanceof TenantContextError ? (error.code === 'unauthenticated' ? 401 : 403) : 500
    if (error instanceof RangeError && error.message === 'payload_too_large') status = 413
    else if (error instanceof SyntaxError || error instanceof TypeError) status = 400
    return NextResponse.json({ error: status === 500 ? 'Não foi possível processar a importação.' : 'Acesso não autorizado.' }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
