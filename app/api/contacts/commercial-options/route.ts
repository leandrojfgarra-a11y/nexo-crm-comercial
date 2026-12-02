import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext, TenantContextError } from '@/lib/tenant/context'

export async function GET(request: Request) {
  try {
    const tenant = await requireTenantContext()
    const supabase = await createClient()
    const term = new URL(request.url).searchParams.get('q')?.trim().replace(/[%,()_*]/g, ' ').slice(0, 80) ?? ''
    if (term.length < 2) return NextResponse.json({ options: [] }, { headers: { 'Cache-Control': 'private, no-store' } })
    const like = `%${term}%`
    const [people, leads, accountants] = await Promise.all([
      supabase.from('people').select('id,name,trade_name,email,phone,mobile_phone,whatsapp').eq('company_id', tenant.companyId).or(`name.ilike.${like},trade_name.ilike.${like},email.ilike.${like}`).limit(12),
      supabase.from('leads').select('id,company_name,contact_name,person_id').eq('company_id', tenant.companyId).or(`company_name.ilike.${like},contact_name.ilike.${like}`).limit(8),
      supabase.from('accountants').select('id,name,email,phone,mobile_phone').eq('company_id', tenant.companyId).or(`name.ilike.${like},email.ilike.${like}`).limit(8),
    ])
    if (people.error || leads.error || accountants.error) return NextResponse.json({ error: 'lookup_unavailable' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
    const personIds = (people.data ?? []).map(row => row.id)
    const customers = personIds.length ? await supabase.from('customers').select('id,person_id').eq('company_id', tenant.companyId).in('person_id', personIds).limit(12) : { data: [], error: null }
    if (customers.error) return NextResponse.json({ error: 'lookup_unavailable' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
    const personById = new Map((people.data ?? []).map(row => [row.id, row]))
    const options = [
      ...(customers.data ?? []).flatMap(row => { const person = personById.get(row.person_id); return person ? [{ type: 'customer', id: row.id, label: person.trade_name || person.name || 'Cliente' }] : [] }),
      ...(leads.data ?? []).map(row => ({ type: 'lead', id: row.id, label: row.company_name || row.contact_name || 'Lead' })),
      ...(accountants.data ?? []).map(row => ({ type: 'accountant', id: row.id, label: row.name || 'Contador' })),
    ].slice(0, 24)
    return NextResponse.json({ options }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const status = error instanceof TenantContextError ? (error.code === 'unauthenticated' ? 401 : 403) : 500
    return NextResponse.json({ error: 'unauthorized' }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
