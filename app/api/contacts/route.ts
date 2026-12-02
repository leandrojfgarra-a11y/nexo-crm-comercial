import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext, TenantContextError } from '@/lib/tenant/context'

const PAGE_SIZES = [10, 25, 50, 100]
const safeLike = (value: string) => value.replace(/[,%()]/g, ' ').trim().slice(0, 100)

export async function GET(request: Request) {
  try {
    const tenant = await requireTenantContext()
    const supabase = await createClient()
    const params = new URL(request.url).searchParams
    const term = safeLike(params.get('q') ?? '')
    const category = params.get('category') ?? ''
    const source = params.get('source') ?? ''
    const sync = params.get('sync') ?? ''
    const page = Math.max(1, Math.min(Number(params.get('page')) || 1, 100000))
    const requestedSize = Number(params.get('size')) || 25
    const size = PAGE_SIZES.includes(requestedSize) ? requestedSize : 25

    let matchingMethodIds: string[] = []
    if (term) {
      const methodResult = await supabase.from('crm_contact_methods').select('contact_id').eq('company_id', tenant.companyId).ilike('value', `%${term}%`).limit(500)
      if (methodResult.error) {
        console.error('contacts.method-search failed', { code: methodResult.error.code })
        return NextResponse.json({ error: 'contacts_search_unavailable' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
      }
      matchingMethodIds = [...new Set((methodResult.data ?? []).map(row => row.contact_id))]
    }
    let query = supabase.from('crm_contacts')
      .select('id,display_name,organization_name,responsible_name,job_title,department,notes,is_favorite,visibility,source,sync_preference,sync_status,category_id,created_by,updated_at,crm_contact_categories(name),crm_contact_methods(id,kind,value,label,is_primary,is_whatsapp,position),crm_contact_tag_links(crm_contact_tags(name)),crm_contact_links(customer_id,lead_id,accountant_id,customers(id,people(name,trade_name)),leads(id,company_name,contact_name),accountants(id,name)),google_contact_mappings(id,source,sync_enabled,suppressed,google_account_id)', { count: 'exact' })
      .eq('company_id', tenant.companyId).is('deleted_at', null)
    if (term) {
      const escaped = term.replace(/[%_(),]/g, ' ')
      const clauses = [`display_name.ilike.%${escaped}%`, `organization_name.ilike.%${escaped}%`, `responsible_name.ilike.%${escaped}%`, `job_title.ilike.%${escaped}%`]
      if (matchingMethodIds.length) clauses.push(`id.in.(${matchingMethodIds.join(',')})`)
      query = query.or(clauses.join(','))
    }
    if (category) query = query.eq('category_id', category)
    if (source && ['crm', 'google', 'import'].includes(source)) query = query.eq('source', source)
    if (sync && ['local_only', 'pending', 'synced', 'conflict', 'error'].includes(sync)) query = query.eq('sync_status', sync)
    const from = (page - 1) * size
    const result = await query.order('display_name', { ascending: true }).order('id', { ascending: true }).range(from, from + size - 1)
    if (result.error) {
      console.error('contacts.list failed', { code: result.error.code })
      return NextResponse.json({ error: 'contacts_schema_unavailable' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
    }
    const rows = result.data ?? []
    const [allCount, syncedCount, localCount, pendingCount, favoriteCount] = await Promise.all([
      supabase.from('crm_contacts').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).is('deleted_at', null),
      supabase.from('crm_contacts').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).is('deleted_at', null).eq('sync_status', 'synced'),
      supabase.from('crm_contacts').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).is('deleted_at', null).eq('source', 'crm').eq('sync_preference', 'local_only'),
      supabase.from('crm_contacts').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).is('deleted_at', null).eq('sync_status', 'pending'),
      supabase.from('crm_contacts').select('id', { count: 'exact', head: true }).eq('company_id', tenant.companyId).is('deleted_at', null).eq('is_favorite', true),
    ])
    const countsUnavailable = [allCount, syncedCount, localCount, pendingCount, favoriteCount].some(item => item.error)
    return NextResponse.json({
      rows, total: result.count ?? null, page, size,
      pages: result.count === null ? null : Math.max(1, Math.ceil(result.count / size)),
      metrics: countsUnavailable ? null : { total: allCount.count ?? 0, synced: syncedCount.count ?? 0, local: localCount.count ?? 0, pending: pendingCount.count ?? 0, favorites: favoriteCount.count ?? 0 },
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  } catch (error) {
    const status = error instanceof TenantContextError ? (error.code === 'unauthenticated' ? 401 : 403) : 500
    return NextResponse.json({ error: 'unauthorized' }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
