import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext, TenantContextError } from '@/lib/tenant/context'
import { buildContactCsv, buildVcard, spreadsheetSafeText } from '@/lib/contacts/import-export.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const TEMPLATE_HEADERS = ['Nome do contato', 'Nome da empresa', 'Nome fantasia', 'Nome do responsável', 'Cargo', 'Departamento', 'Telefone principal', 'Telefones adicionais', 'WhatsApp', 'E-mail principal', 'E-mails adicionais', 'Categoria', 'Etiquetas', 'Observações', 'Favorito']
const TEMPLATE_GUIDE = [
  ['Modelo de contatos Nexo CRM'],
  ['Preencha uma linha por contato. Mantenha telefones como texto para preservar zeros, DDD e DDI.'],
  ['Separe telefones, e-mails e etiquetas adicionais por ponto e vírgula. Não use fórmulas.'],
]
type ContactExportRecord = { id: string; display_name: string; organization_name: string | null; responsible_name: string | null; job_title: string | null; department: string | null; notes: string | null; is_favorite: boolean; source: string; sync_status: string; crm_contact_categories: { name: string } | Array<{ name: string }> | null; crm_contact_methods: Array<{ kind: string; value: string; is_primary: boolean; is_whatsapp: boolean; position: number }> | null; crm_contact_tag_links: Array<{ crm_contact_tags: { name: string } | Array<{ name: string }> | null }> | null }

function fileResponse(content: Uint8Array | string, format: 'xlsx' | 'csv' | 'vcf' | 'txt', filename: string) {
  const type = format === 'xlsx' ? XLSX_TYPE : format === 'vcf' ? 'text/vcard; charset=utf-8' : format === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8'
  const body = typeof content === 'string' ? content : Uint8Array.from(content).buffer as ArrayBuffer
  return new Response(body, { headers: { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
}

export async function GET(request: Request) {
  try {
    await requireTenantContext()
    const format = new URL(request.url).searchParams.get('template')
    if (!['csv', 'xlsx', 'txt'].includes(format ?? '')) return NextResponse.json({ error: 'Modelo inválido.' }, { status: 400 })
    if (format === 'txt') return fileResponse('Telefones devem permanecer como texto. Separe canais adicionais com ponto e vírgula. O arquivo não pode conter fórmulas.\n', 'txt', 'instrucoes_modelo_contatos.txt')
    if (format === 'csv') {
      const lines = ['# Modelo de importação de contatos Nexo CRM', '# Uma linha por contato. Telefones como texto; canais adicionais separados por ponto e vírgula; não use fórmulas.', TEMPLATE_HEADERS.map(value => `"${value}"`).join(';')]
      return fileResponse(`\uFEFF${lines.join('\r\n')}\r\n`, 'csv', 'modelo_contatos_nexo.csv')
    }
    const XLSX = await import('xlsx')
    const workbook = XLSX.utils.book_new()
    const instructions = XLSX.utils.aoa_to_sheet(TEMPLATE_GUIDE)
    const sheet = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS])
    sheet['!cols'] = TEMPLATE_HEADERS.map(() => ({ wch: 22 }))
    for (let row = 1; row <= 500; row++) for (const column of [6, 7, 8]) {
      const address = XLSX.utils.encode_cell({ r: row, c: column })
      sheet[address] = { t: 's', v: '', z: '@' }
    }
    sheet['!ref'] = 'A1:O501'
    XLSX.utils.book_append_sheet(workbook, instructions, 'Instruções')
    XLSX.utils.book_append_sheet(workbook, sheet, 'Contatos')
    return fileResponse(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })), 'xlsx', 'modelo_contatos_nexo.xlsx')
  } catch (error) {
    const status = error instanceof TenantContextError ? (error.code === 'unauthenticated' ? 401 : 403) : 500
    return NextResponse.json({ error: 'Acesso não autorizado.' }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  }
}

export async function POST(request: Request) {
  try {
    const tenant = await requireTenantContext()
    const body = await request.json() as Record<string, unknown>
    const format = body.format
    if (!['xlsx', 'csv', 'vcf'].includes(String(format))) return NextResponse.json({ error: 'Formato inválido.' }, { status: 400 })
    const scope = body.scope
    if (!['all', 'selected', 'current'].includes(String(scope))) return NextResponse.json({ error: 'Escopo inválido.' }, { status: 400 })
    const filters = body.filters && typeof body.filters === 'object' ? body.filters as Record<string, unknown> : {}
    const selectedIds = Array.isArray(body.selectedIds) ? body.selectedIds.filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 5000) : []
    if (scope === 'selected' && (!selectedIds.length || selectedIds.length !== (body.selectedIds as unknown[]).length)) return NextResponse.json({ error: 'Selecione contatos válidos.' }, { status: 400 })
    const supabase = await createClient()
    let query = supabase.from('crm_contacts').select('id,display_name,organization_name,responsible_name,job_title,department,notes,is_favorite,visibility,source,sync_preference,sync_status,category_id,crm_contact_categories(name),crm_contact_methods(kind,value,is_primary,is_whatsapp,position),crm_contact_tag_links(crm_contact_tags(name))', { count: 'exact' }).eq('company_id', tenant.companyId).is('deleted_at', null)
    if (scope === 'selected') query = query.in('id', selectedIds)
    if (scope === 'current' || scope === 'all') {
      const term = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : ''
      if (term) {
        const safeTerm = term.replace(/[,%()]/g, ' ')
        const methodMatches = await supabase.from('crm_contact_methods').select('contact_id').eq('company_id', tenant.companyId).ilike('value', `%${safeTerm}%`).limit(500)
        if (methodMatches.error) throw new Error('export_search_failed')
        const clauses = [`display_name.ilike.%${safeTerm}%`,`organization_name.ilike.%${safeTerm}%`,`responsible_name.ilike.%${safeTerm}%`]
        const ids = [...new Set((methodMatches.data ?? []).map(item => item.contact_id))]
        if (ids.length) clauses.push(`id.in.(${ids.join(',')})`)
        query = query.or(clauses.join(','))
      }
      if (typeof filters.category === 'string' && filters.category) query = query.eq('category_id', filters.category)
      if (filters.favorites === true) query = query.eq('is_favorite', true)
      if (filters.sync === 'synced') query = query.eq('sync_status', 'synced')
      if (filters.sync === 'local_only') query = query.eq('sync_preference', 'local_only')
      if (filters.sync === 'pending' || filters.sync === 'conflict' || filters.sync === 'error') query = query.eq('sync_status', filters.sync)
      if (filters.source === 'google' || filters.source === 'import' || filters.source === 'crm') query = query.eq('source', filters.source)
    }
    const result = await query.order('display_name').order('id').range(0, 4999)
    if (result.error) throw new Error('export_query_failed')
    if ((result.count ?? 0) > 5000) return NextResponse.json({ error: 'O resultado ultrapassa 5.000 contatos. Aplique filtros para exportar em partes.' }, { status: 413 })
    const records = (result.data ?? []) as unknown as ContactExportRecord[]
    if (format === 'csv') {
      const maxEmails = Math.min(20, Math.max(0, ...records.map(contact => (contact.crm_contact_methods ?? []).filter(item => item.kind === 'email').length)))
      const maxPhones = Math.min(20, Math.max(0, ...records.map(contact => (contact.crm_contact_methods ?? []).filter(item => item.kind === 'phone').length)))
      const googleHeaders = ['Name','Organization 1 - Name','Organization 1 - Title','Notes','Labels', ...Array.from({length:maxEmails},(_,i)=>[`E-mail ${i+1} - Type`,`E-mail ${i+1} - Value`]).flat(), ...Array.from({length:maxPhones},(_,i)=>[`Phone ${i+1} - Type`,`Phone ${i+1} - Value`]).flat()]
      const googleRows = records.map(contact => {
        const methods = [...(contact.crm_contact_methods ?? [])].sort((a,b) => Number(Boolean(b.is_primary))-Number(Boolean(a.is_primary)) || (a.position ?? 0)-(b.position ?? 0))
        const emails = methods.filter(item=>item.kind==='email').map(item=>item.value)
        const phones = methods.filter(item=>item.kind==='phone')
        const categoryName = Array.isArray(contact.crm_contact_categories) ? contact.crm_contact_categories[0]?.name : contact.crm_contact_categories?.name
        const tags = (contact.crm_contact_tag_links ?? []).flatMap(link => Array.isArray(link.crm_contact_tags) ? link.crm_contact_tags.map(tag=>tag.name) : link.crm_contact_tags?.name ? [link.crm_contact_tags.name] : [])
        return [contact.display_name,contact.organization_name ?? '',contact.job_title ?? '',contact.notes ?? '',[categoryName,...tags].filter(Boolean).join(' ::: '),...emails.flatMap(email=>['Other',email]),...phones.flatMap(phone=>[phone.is_whatsapp ? 'Mobile' : 'Other',phone.value])].map(spreadsheetSafeText)
      })
      return fileResponse(buildContactCsv(googleRows, googleHeaders, ','), 'csv', `contatos_nexo_${new Date().toISOString().slice(0,10)}.csv`)
    }
    const headers = ['Nome do contato','Empresa','Responsável','Cargo','Departamento','Telefones','WhatsApp','E-mails','Categoria','Etiquetas','Observações','Favorito','Origem','Sincronização']
    const rows = records.map(contact => {
      const methods = [...(contact.crm_contact_methods ?? [])].sort((a,b) => Number(Boolean(b.is_primary))-Number(Boolean(a.is_primary)) || (a.position ?? 0)-(b.position ?? 0))
      const emails = methods.filter(item => item.kind === 'email').map(item => item.value)
      const phones = methods.filter(item => item.kind === 'phone')
      const category = Array.isArray(contact.crm_contact_categories) ? contact.crm_contact_categories[0]?.name : contact.crm_contact_categories?.name
      const tags = (contact.crm_contact_tag_links ?? []).flatMap(link => Array.isArray(link.crm_contact_tags) ? link.crm_contact_tags.map(tag => tag.name) : link.crm_contact_tags?.name ? [link.crm_contact_tags.name] : [])
      return [contact.display_name,contact.organization_name ?? '',contact.responsible_name ?? '',contact.job_title ?? '',contact.department ?? '',phones.map(item => item.value).join('; '),phones.filter(item => item.is_whatsapp).map(item => item.value).join('; '),emails.join('; '),category ?? '', tags.join('; '),contact.notes ?? '',contact.is_favorite ? 'Sim' : 'Não',contact.source,contact.sync_status].map(spreadsheetSafeText)
    })
    const date = new Date().toISOString().slice(0,10)
    if (format === 'vcf') {
      const vcards = records.map(contact => {
        const methods = contact.crm_contact_methods ?? []
        const categoryName = Array.isArray(contact.crm_contact_categories) ? contact.crm_contact_categories[0]?.name : contact.crm_contact_categories?.name
        const tags = (contact.crm_contact_tag_links ?? []).flatMap(link => Array.isArray(link.crm_contact_tags) ? link.crm_contact_tags.map(tag => tag.name) : link.crm_contact_tags?.name ? [link.crm_contact_tags.name] : [])
        return buildVcard({ name: contact.display_name, organization: contact.organization_name, title: contact.job_title, notes: contact.notes, categories: [categoryName, ...tags].filter(Boolean), emails: methods.filter(item => item.kind === 'email').map(item => item.value), phones: methods.filter(item => item.kind === 'phone').map(item => item.value) })
      }).join('\r\n')
      return fileResponse(vcards, 'vcf', `contatos_nexo_${date}.vcf`)
    }
    const XLSX = await import('xlsx')
    const workbook = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows])
    sheet['!cols'] = headers.map(() => ({ wch: 22 }))
    XLSX.utils.book_append_sheet(workbook, sheet, 'Contatos')
    return fileResponse(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })), 'xlsx', `contatos_nexo_${date}.xlsx`)
  } catch (error) {
    const status = error instanceof TenantContextError ? (error.code === 'unauthenticated' ? 401 : 403) : 500
    if (status === 500) console.error('contacts.export failed')
    return NextResponse.json({ error: status === 500 ? 'Não foi possível gerar a exportação.' : 'Acesso não autorizado.' }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
