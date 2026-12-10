export const GOOGLE_OAUTH_RETURN_MESSAGES = Object.freeze({
  'authorization-cancelled': 'A autorização Google foi cancelada. Você pode conectar a conta quando quiser.',
  'session-expired': 'Sua sessão expirou antes de concluir a conexão. Entre novamente e tente depois.',
  'state-error': 'Não foi possível validar esta autorização. Inicie uma nova conexão pelo painel de Contatos.',
  'contacts-permission-denied': 'A conta Google não concedeu as permissões necessárias para Contatos.',
  contacts_permission_denied: 'O servidor não tem acesso efetivo ao armazenamento da integração. Nenhuma conta foi confirmada.',
  'authorization-failed': 'O Google não concluiu a troca de autorização por tokens. Tente novamente mais tarde.',
  'offline-consent-required': 'O Google não forneceu uma autorização offline válida. Nenhuma conexão foi confirmada.',
  'identity-verification-failed': 'Não foi possível confirmar a identidade da conta Google autorizada.',
  contacts_storage_unavailable: 'Não foi possível salvar ou confirmar a conta Google no armazenamento.',
  contacts_server_storage_unavailable: 'O cliente seguro do armazenamento não pôde ser inicializado ou autenticado.',
  'migration-required': 'A estrutura do armazenamento Google está indisponível. Contate o suporte.',
  'oauth-configuration-required': 'A configuração da conexão Google está incompleta.',
  'contacts-sync-disabled': 'A integração Google está desabilitada no momento.',
  'authorization-unavailable': 'Não foi possível iniciar a autorização Google por um erro inesperado.',
  'contacts-authorization-unavailable': 'Não foi possível iniciar a autorização Google por um erro inesperado.',
  unexpected: 'Ocorreu um erro inesperado ao concluir a conexão Google. Nenhuma confirmação foi recebida.',
})

export const GOOGLE_OAUTH_RETURN_CODES = Object.freeze(Object.keys(GOOGLE_OAUTH_RETURN_MESSAGES).concat('connected'))

export function parseGoogleOAuthReturn(search) {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(search)
  const result = params.get('google')
  if (!result || !GOOGLE_OAUTH_RETURN_CODES.includes(result)) return null
  const candidate = params.get('google_diagnostic_id') ?? ''
  const correlationId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate) ? candidate : null
  return { result, correlationId, message: GOOGLE_OAUTH_RETURN_MESSAGES[result] ?? null }
}

export function removeProcessedGoogleOAuthReturn(url) {
  const next = new URL(url)
  const parsed = parseGoogleOAuthReturn(next.searchParams)
  if (!parsed) return { url: next, processed: false }
  next.searchParams.delete('google')
  next.searchParams.delete('google_diagnostic_id')
  return { url: next, processed: true, ...parsed }
}
