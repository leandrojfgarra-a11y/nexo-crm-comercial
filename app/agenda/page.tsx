import { resolveAgendaContext } from '@/lib/agenda-context'
import { applyAgendaReadScope, isAgendaAdministrator, scopeAgendaEvents } from '@/lib/agenda-security'
import { checkAgendaSchema } from '@/lib/agenda-schema'
import { createAuthAdminClient } from '@/lib/supabase/admin-auth'
import { agendaLoadErrorMessage, agendaMemberOption } from '@/lib/agenda-load-state'
import { AGENDA_EVENT_SELECT_COLUMNS, agendaDateKey, agendaPeriodBounds } from '@/lib/agenda-calendar-data'
import { agendaCalendarInstanceKey } from '@/lib/agenda-modal-state'
import Link from 'next/link'
import AgendaCalendar from './agenda-calendar'
import agendaStyles from './agenda-calendar.module.css'

const key = agendaDateKey

type Params = { month?: string; view?: string; day?: string; notice?: string; action_error?: string; saved?: string; new?: string }
type AgendaMetrics = { total: number | null; scheduled: number | null; completed: number | null; cancelled: number | null }

async function loadAgendaMembers(companyId: string, userId: string, adminOrOwner: boolean) {
  try {
    const admin = createAuthAdminClient()
    let memberQuery = admin.from('crm_company_members')
      .select('user_id')
      .eq('company_id', companyId)
      .eq('active', true)
    if (!adminOrOwner) memberQuery = memberQuery.eq('user_id', userId)

    const { data, error } = await memberQuery
    if (error) return { members: [], error }

    const profiles = await Promise.all((data ?? []).map(async (member) => {
      const result = await admin.auth.admin.getUserById(member.user_id)
      return { userId: member.user_id, user: result.data.user, error: result.error }
    }))
    const profileError = profiles.find((profile) => profile.error)?.error
    return {
      members: profiles.map(({ userId: id, user }) => agendaMemberOption(id, user)),
      error: profileError ?? null,
    }
  } catch {
    return { members: [], error: { code: 'AGENDA_MEMBER_LOOKUP_FAILED' } }
  }
}

export default async function AgendaPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams
  const { supabase, actor } = await resolveAgendaContext()
  const { companyId, userId } = actor

  const agendaSchema = await checkAgendaSchema(supabase)
  const schemaReady = agendaSchema.ready

  const today = new Date()
  const todayStr = key(today)
  const view = sp.view && ['month', 'week', 'day'].includes(sp.view) ? (sp.view as 'month' | 'week' | 'day') : 'month'
  const selectedDay = sp.day && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) ? sp.day : todayStr
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : selectedDay.slice(0, 7)
  const { days, from, toExclusive } = agendaPeriodBounds(view, month, selectedDay)

  let events: any[] = []
  let contacts: any[] = []
  let services: any[] = []
  let members: any[] = []
  const loadErrors: string[] = []
  const emptyStates: string[] = []
  let metrics: AgendaMetrics = { total: null, scheduled: null, completed: null, cancelled: null }

  const isAdminOrOwner = isAgendaAdministrator(actor)
  if (!schemaReady) loadErrors.push(agendaLoadErrorMessage('agenda', agendaSchema.error))

  if (schemaReady) {
    // Verificar se o usuário é admin/owner da empresa
    const metricQuery = () => {
      return applyAgendaReadScope(
        supabase.from('agenda_events').select('id', { count: 'exact', head: true }), actor,
      ).lt('starts_at', toExclusive).or(`ends_at.gt.${from},and(all_day.eq.true,ends_at.gte.${from})`)
    }
    const [eventsResult, contactsResult, servicesResult, membersResult, totalMetric, scheduledMetric, completedMetric, cancelledMetric] = await Promise.all([
      applyAgendaReadScope(supabase
        .from('agenda_events')
        .select(AGENDA_EVENT_SELECT_COLUMNS), actor)
        .lt('starts_at', toExclusive)
        .or(`ends_at.gt.${from},and(all_day.eq.true,ends_at.gte.${from})`)
        .order('starts_at'),
      supabase
        .from('people')
        .select('id,name,phone')
        .eq('company_id', companyId)
        .order('name'),
      supabase.from('products').select('id,name').eq('company_id', companyId).eq('active', true).order('name'),
      loadAgendaMembers(companyId, userId, isAdminOrOwner),
      metricQuery(),
      metricQuery().eq('status', 'scheduled'),
      metricQuery().eq('status', 'completed'),
      metricQuery().eq('status', 'cancelled'),
    ])

    metrics = {
      total: totalMetric.error ? null : totalMetric.count ?? 0,
      scheduled: scheduledMetric.error ? null : scheduledMetric.count ?? 0,
      completed: completedMetric.error ? null : completedMetric.count ?? 0,
      cancelled: cancelledMetric.error ? null : cancelledMetric.count ?? 0,
    }

    if (eventsResult.error) loadErrors.push(agendaLoadErrorMessage('agenda', eventsResult.error))
    if (contactsResult.error) loadErrors.push(agendaLoadErrorMessage('contacts', contactsResult.error))
    else if ((contactsResult.data ?? []).length === 0) emptyStates.push('Nenhum cliente ou contato foi cadastrado para esta empresa.')
    if (servicesResult.error) loadErrors.push(agendaLoadErrorMessage('services', servicesResult.error))
    else if ((servicesResult.data ?? []).length === 0) emptyStates.push('Nenhum produto ou serviço ativo foi cadastrado para esta empresa.')
    if (membersResult.error) loadErrors.push(agendaLoadErrorMessage('members', membersResult.error))
    else if (membersResult.members.length === 0) emptyStates.push('Nenhum responsável ativo foi encontrado para esta empresa.')
    const metricResults = [totalMetric, scheduledMetric, completedMetric, cancelledMetric]
    if (metricResults.some((result) => result.error)) {
      loadErrors.push(agendaLoadErrorMessage('metrics', metricResults.find((result) => result.error)?.error))
    }
    events = scopeAgendaEvents((eventsResult.data ?? []) as any[], actor)
    contacts = (contactsResult.data ?? []) as any[]
    services = (servicesResult.data ?? []) as any[]
    members = membersResult.members

    // Vendedores só veem compromissos próprios
  }

  const contactOptions = contacts.map((x) => ({
    id: String(x.id),
    name: String(x.name),
    phone: x.phone ? String(x.phone) : null,
  }))
  const serviceOptions = services.map((x) => ({ id: String(x.id), name: String(x.name) }))
  const memberOptions = members.map((x) => ({
    user_id: String(x.user_id),
    full_name: String(x.full_name ?? `Usuário ${String(x.user_id).slice(0, 8)}`),
    email: String(x.email ?? ''),
  }))

  return (
    <div className="space-y-2">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[.12em] text-blue">Relacionamento</p>
          <h1 className="text-xl font-bold tracking-tight text-ink">Agenda</h1>
          <p className="mt-0.5 text-xs text-muted">Acompanhe compromissos, contatos e serviços da empresa ativa.</p>
        </div>
        {schemaReady && <Link href={`/agenda?view=${view}&month=${month}&day=${selectedDay}&new=1`} className={`btn-base btn-primary btn-sm ${agendaStyles.touchButton} ${view === 'month' || view === 'week' ? agendaStyles.desktopAgendaCreate : ''}`}><span aria-hidden="true">+</span> Novo agendamento</Link>}
      </header>
      {loadErrors.map((message, index) => <p key={`${index}-${message}`} role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{message}</p>)}
      {emptyStates.map((message) => <p key={message} role="status" className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">{message}</p>)}
      {sp.notice && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {sp.notice}
        </p>
      )}
      {sp.saved && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {sp.saved === 'created'
            ? 'Compromisso criado com sucesso.'
            : sp.saved === 'updated'
              ? 'Compromisso atualizado com sucesso.'
              : sp.saved === 'completed'
                ? 'Compromisso concluído.'
                : sp.saved === 'cancelled'
                  ? 'Compromisso cancelado.'
                  : sp.saved === 'reopened'
                    ? 'Compromisso reaberto.'
                    : sp.saved === 'deleted'
                      ? 'Compromisso excluído.'
                      : undefined}
        </p>
      )}
      <AgendaCalendar
        key={agendaCalendarInstanceKey(view, selectedDay, sp.new === '1' && schemaReady)}
        month={month}
        view={view as 'month' | 'week' | 'day'}
        selectedDay={selectedDay}
        days={days}
        events={events}
        contacts={contactOptions}
        services={serviceOptions}
        members={memberOptions}
        canCreate={schemaReady && isAdminOrOwner}
        canEdit={schemaReady && isAdminOrOwner}
        canDelete={schemaReady && isAdminOrOwner}
        today={todayStr}
        error={sp.action_error}
        saved={sp.saved}
        userId={userId}
        isAdminOrOwner={isAdminOrOwner}
        metrics={metrics}
        initialOpen={sp.new === '1' && schemaReady}
      />
    </div>
  )
}
