import { getGmailContext } from '@/lib/gmail/server'

const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

function safeSearch(value: string) { return value.slice(0, 80).replace(/[,%()_*]/g, ' ').trim() }
const isContactsSchemaMissing = (error: { code?: string } | null | undefined) => Boolean(error && ['42P01', 'PGRST204', 'PGRST205'].includes(error.code ?? ''))
const normalizeEmail = (value: unknown) => typeof value === 'string' ? value.trim().toLocaleLowerCase('en-US') : ''

function mergeRecipientSuggestions(groups: Array<Array<{ email: string; name?: string; phone?: string; source?: string; sources?: string[] }>>, limit: number) {
  const merged = new Map<string, { email: string; normalizedEmail: string; name: string; phone: string; sources: string[] }>()
  for (const group of groups) for (const item of group) {
    const normalizedEmail = normalizeEmail(item.email)
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalizedEmail) || normalizedEmail.length > 254) continue
    const current = merged.get(normalizedEmail)
    const sources = new Set([...(current?.sources ?? []), ...(item.sources ?? []), ...(item.source ? [item.source] : [])])
    merged.set(normalizedEmail, {
      email: current?.email ?? item.email.trim(), normalizedEmail,
      name: current?.name || item.name?.trim() || '', phone: current?.phone || item.phone?.trim() || '',
      sources: [...sources],
    })
  }
  return [...merged.values()].slice(0, limit)
}

export async function GET(request: Request) {
  try {
    const context = await getGmailContext()
    const query = safeSearch(new URL(request.url).searchParams.get('q') ?? '')
    if (query.length < 2) return response({ ok: true, suggestions: [] })
    const pattern = `%${query}%`
    // Search the independent contacts agenda under the caller's RLS context;
    // suggestions remain private and are never loaded as a full address book.
    const contactTerms = query.replace(/[\\%_(),]/g, ' ')
    const contactByName = await context.supabase.from('crm_contacts')
      .select('id,display_name,organization_name,responsible_name,source,crm_contact_methods(kind,value,is_primary)')
      .eq('company_id', context.companyId).is('deleted_at', null)
      .or(`display_name.ilike.%${contactTerms}%,organization_name.ilike.%${contactTerms}%,responsible_name.ilike.%${contactTerms}%`)
      .order('display_name').limit(12)
    const contactMethodMatches = await context.supabase.from('crm_contact_methods').select('contact_id')
      .eq('company_id', context.companyId).eq('kind', 'email').ilike('value', pattern).limit(24)
    if ((contactByName.error || contactMethodMatches.error) && !isContactsSchemaMissing(contactByName.error ?? contactMethodMatches.error)) throw new Error('crm_recipients_unavailable')
    const emailContactIds = [...new Set((contactMethodMatches.data ?? []).map(row => row.contact_id))]
    const contactsByEmail = emailContactIds.length ? await context.supabase.from('crm_contacts')
      .select('id,display_name,organization_name,responsible_name,source,crm_contact_methods(kind,value,is_primary)')
      .eq('company_id', context.companyId).is('deleted_at', null).in('id', emailContactIds).limit(24) : { data: [], error: null }
    if (contactsByEmail.error && !isContactsSchemaMissing(contactsByEmail.error)) throw new Error('crm_recipients_unavailable')
    const agendaContacts = [...new Map([...(contactByName.data ?? []), ...(contactsByEmail.data ?? [])].map(row => [row.id, row])).values()]
    const agendaCandidates = agendaContacts.flatMap(contact => {
      const source = contact.source === 'google' ? 'Contato Google (agenda local)' : 'Contato CRM'
      const name = [contact.display_name, contact.organization_name, contact.responsible_name].filter(Boolean).join(' · ')
      return (contact.crm_contact_methods ?? []).filter(method => method.kind === 'email').map(method => ({ email: method.value, name, source }))
    })
    const peopleSearch = context.supabase.from('people').select('id,name,trade_name,email,phone,mobile_phone,whatsapp').eq('company_id', context.companyId)
      .or(`name.ilike.${pattern},trade_name.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern},mobile_phone.ilike.${pattern},whatsapp.ilike.${pattern}`).limit(16)
    const directLeadSearch = context.supabase.from('leads').select('person_id').eq('company_id', context.companyId)
      .or(`company_name.ilike.${pattern},contact_name.ilike.${pattern}`).limit(12)
    const [peopleSearchResult, directLeadResult] = await Promise.all([peopleSearch, directLeadSearch])
    if (peopleSearchResult.error || directLeadResult.error) throw new Error('crm_recipients_unavailable')
    const directLeadIds = new Set((directLeadResult.data ?? []).map(row => row.person_id).filter(Boolean))
    const missingLeadIds = [...directLeadIds].filter(id => !(peopleSearchResult.data ?? []).some(person => person.id === id))
    const directLeadPeople = missingLeadIds.length ? await context.supabase.from('people').select('id,name,trade_name,email,phone,mobile_phone,whatsapp').eq('company_id', context.companyId).in('id', missingLeadIds).limit(12) : { data: [], error: null }
    if (directLeadPeople.error) throw new Error('crm_recipients_unavailable')
    const people = [...new Map([...(peopleSearchResult.data ?? []), ...(directLeadPeople.data ?? [])].map(person => [person.id, person])).values()]
    const ids = people.map(person => person.id)
    const [customers, leads] = ids.length ? await Promise.all([
      context.supabase.from('customers').select('person_id').eq('company_id', context.companyId).in('person_id', ids),
      context.supabase.from('leads').select('person_id').eq('company_id', context.companyId).in('person_id', ids),
    ]) : [{ data: [] }, { data: [] }]
    if (customers.error || leads.error) throw new Error('crm_recipients_unavailable')
    const customerIds = new Set((customers.data ?? []).map((item: { person_id: string }) => item.person_id))
    const leadIds = new Set((leads.data ?? []).map((item: { person_id: string }) => item.person_id))
    const crmCandidates = people.flatMap(person => {
      const sources = [customerIds.has(person.id) && 'Cliente', (leadIds.has(person.id) || directLeadIds.has(person.id)) && 'Lead'].filter(Boolean) as string[]
      const name = [person.name, person.trade_name].filter(Boolean).join(' · ')
      return person.email && sources.length ? [{ email: person.email, name, phone: person.whatsapp ?? person.mobile_phone ?? person.phone, sources }] : []
    })

    const accountantSearch = await context.supabase.from('accountants').select('id,name,trade_name,contact_name,email,phone,mobile_phone,whatsapp')
      .eq('company_id', context.companyId).or(`name.ilike.${pattern},trade_name.ilike.${pattern},contact_name.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern},mobile_phone.ilike.${pattern},whatsapp.ilike.${pattern}`).limit(16)
    if (accountantSearch.error) throw new Error('crm_recipients_unavailable')
    const accountants = (accountantSearch.data ?? []).flatMap(person => person.email ? [{ email: person.email, name: [person.name, person.trade_name, person.contact_name].filter(Boolean).join(' · '), phone: person.whatsapp ?? person.mobile_phone ?? person.phone, source: 'Contador' }] : [])

    return response({ ok: true, suggestions: mergeRecipientSuggestions([agendaCandidates, crmCandidates, accountants], 20) })
  } catch {
    return response({ ok: false, error: 'recipients_unavailable' }, 500)
  }
}
