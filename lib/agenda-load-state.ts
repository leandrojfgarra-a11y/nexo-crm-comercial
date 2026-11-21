export type AgendaLoadResource = 'agenda' | 'contacts' | 'services' | 'members' | 'metrics'

type AgendaLoadError = { code?: unknown; status?: unknown } | null | undefined

const unavailableCodes = new Set(['42P01', '42703', 'PGRST200', 'PGRST202', 'PGRST204', 'PGRST205'])

export function classifyAgendaLoadError(error: AgendaLoadError) {
  const code = typeof error?.code === 'string' ? error.code : ''
  const status = typeof error?.status === 'number' ? error.status : 0
  if (unavailableCodes.has(code)) return 'unavailable' as const
  if (code === '42501' || status === 401 || status === 403) return 'forbidden' as const
  return 'failed' as const
}

export function agendaLoadErrorMessage(resource: AgendaLoadResource, error: AgendaLoadError) {
  const label = {
    agenda: 'a Agenda',
    contacts: 'clientes e contatos',
    services: 'produtos e serviços',
    members: 'responsáveis',
    metrics: 'indicadores da Agenda',
  }[resource]
  const kind = classifyAgendaLoadError(error)
  if (kind === 'unavailable') return `A estrutura necessária para carregar ${label} ainda não está disponível neste ambiente.`
  if (kind === 'forbidden') return `Você não tem permissão para carregar ${label} da empresa atual.`
  return `Não foi possível carregar ${label} no momento. Tente novamente mais tarde.`
}

type AuthUserProfile = {
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}

export function agendaMemberOption(userId: string, profile?: AuthUserProfile | null) {
  const metadata = profile?.user_metadata ?? {}
  const displayName = ['full_name', 'name', 'display_name']
    .map((key) => metadata[key])
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim()
  const email = profile?.email?.trim() || ''
  return {
    user_id: userId,
    full_name: displayName || email.split('@')[0] || `Usuário sem nome (${userId.slice(0, 8)})`,
    email: '',
  }
}
