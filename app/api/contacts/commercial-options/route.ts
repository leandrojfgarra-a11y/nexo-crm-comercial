import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext, TenantContextError } from '@/lib/tenant/context'
import { classifyContactsQueryError, contactsTenantErrorCode, getContactsErrorCode } from '@/lib/contacts/diagnostics.mjs'
import { normalizeContactRelation, relatedPersonName } from '@/lib/contacts/diagnostics.mjs'

const noStore = { 'Cache-Control': 'private, no-store' }

function queryFailure(operation: string, error: { code?: string }) {
  const kind = classifyContactsQueryError(error)
  const diagnosticCode = getContactsErrorCode(error)
  console.error(`contacts.commercial-options.${operation}.failed`, { error: kind, diagnosticCode })
  return NextResponse.json({ error: kind, diagnosticCode }, { status: kind === 'contacts_permission_denied' ? 403 : 503, headers: noStore })
}

export async function GET(request: Request) {
  try {
    const tenant = await requireTenantContext()
    const supabase = await createClient()
    const term = new URL(request.url).searchParams.get('q')?.trim().replace(/[%,()_*]/g, ' ').slice(0, 80) ?? ''
    if (term.length < 2) return NextResponse.json({ options: [] }, { headers: noStore })

    const like = `%${term}%`
    const [people, accountants] = await Promise.all([
      supabase.from('people').select('id,name,trade_name').eq('company_id', tenant.companyId)
        .or(`name.ilike.${like},trade_name.ilike.${like},email.ilike.${like},phone.ilike.${like},mobile_phone.ilike.${like},whatsapp.ilike.${like}`).limit(40),
      supabase.from('accountants').select('id,name').eq('company_id', tenant.companyId)
        .or(`name.ilike.${like},email.ilike.${like}`).limit(8),
    ])
    if (people.error) return queryFailure('people', people.error)
    if (accountants.error) return queryFailure('accountants', accountants.error)

    const personIds = [...new Set((people.data ?? []).map(row => row.id))]
    const [customers, leads] = await Promise.all([
      personIds.length
        ? supabase.from('customers').select('id,person_id').eq('company_id', tenant.companyId).in('person_id', personIds).limit(12)
        : Promise.resolve({ data: [], error: null }),
      personIds.length
        ? supabase.from('leads').select('id,person_id,people(name,trade_name)').eq('company_id', tenant.companyId).in('person_id', personIds).limit(8)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (customers.error) return queryFailure('customers', customers.error)
    if (leads.error) return queryFailure('leads', leads.error)

    const peopleById = new Map((people.data ?? []).map(row => [row.id, row]))
    const options = [
      ...(customers.data ?? []).flatMap(row => {
        const person = peopleById.get(row.person_id)
        return person ? [{ type: 'customer', id: row.id, label: person.trade_name || person.name || 'Cliente' }] : []
      }),
      ...(leads.data ?? []).map(row => ({
        type: 'lead', id: row.id,
        label: relatedPersonName(normalizeContactRelation(row.people)) || 'Lead',
      })),
      ...(accountants.data ?? []).map(row => ({ type: 'accountant', id: row.id, label: row.name || 'Contador' })),
    ].slice(0, 24)
    return NextResponse.json({ options }, { headers: noStore })
  } catch (error) {
    if (error instanceof TenantContextError) {
      const code = contactsTenantErrorCode(error.code)
      if (code === 'contacts_communication_failed') console.error('contacts.commercial-options.tenant-context.failed', { error: code, contextCode: error.code })
      return NextResponse.json({ error: code }, { status: code === 'contacts_authentication_required' ? 401 : code === 'contacts_access_denied' ? 403 : 503, headers: noStore })
    }
    const diagnosticCode = getContactsErrorCode(error)
    console.error('contacts.commercial-options.unexpected', { error: 'contacts_communication_failed', diagnosticCode })
    return NextResponse.json({ error: 'contacts_communication_failed', diagnosticCode }, { status: 503, headers: noStore })
  }
}
