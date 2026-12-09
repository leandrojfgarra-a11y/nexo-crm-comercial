const SAFE_CODE = /^[A-Z0-9]{3,10}$/

export function getContactsErrorCode(error) {
  const code = typeof error?.code === 'string' ? error.code.toUpperCase() : ''
  return SAFE_CODE.test(code) ? code : 'UNKNOWN'
}

export function classifyContactsQueryError(error) {
  const code = getContactsErrorCode(error)
  if (code === 'P0C01') return 'contacts_google_history_conflict'
  if (code === 'P0C02') return 'contacts_sync_in_progress'
  if (code === 'P0C03') return 'contacts_google_read_only'
  if (code === 'P0C04') return 'contacts_contact_unavailable'
  if (code === 'P0C05') return 'contacts_related_record_unavailable'
  if (code === 'P0C06') return 'contacts_history_unavailable'
  if (['42P01', 'PGRST202', 'PGRST205'].includes(code)) return 'contacts_structure_unavailable'
  if (['42703', 'PGRST204'].includes(code)) return 'contacts_column_unavailable'
  if (['PGRST200', 'PGRST201'].includes(code)) return 'contacts_relationship_unavailable'
  if (code === 'PGRST203') return 'contacts_rpc_ambiguous'
  if (code === '22P02') return 'contacts_invalid_identifier'
  if (code === '23503') return 'contacts_related_record_unavailable'
  if (code === '23514') return 'contacts_invalid_data'
  if (code === '23505') return 'contacts_duplicate_value'
  if (code === '42501') return 'contacts_permission_denied'
  if (['PGRST000', 'PGRST001', 'PGRST002'].includes(code) || code.startsWith('08')) return 'contacts_communication_failed'
  return code === 'UNKNOWN' ? 'contacts_communication_failed' : 'contacts_query_failed'
}

export function contactsErrorMessage(code) {
  return ({
    contacts_structure_unavailable: 'A estrutura de Contatos está indisponível no banco. Tente novamente mais tarde.',
    contacts_column_unavailable: 'Uma coluna necessária para Contatos não está disponível. A equipe técnica foi informada.',
    contacts_relationship_unavailable: 'Um vínculo entre tabelas de Contatos não pôde ser resolvido. A equipe técnica foi informada.',
    contacts_rpc_ambiguous: 'A operação de gravação de Contatos está ambígua no banco. A equipe técnica foi informada.',
    contacts_invalid_identifier: 'Selecione novamente a categoria ou o cadastro relacionado e tente salvar.',
    contacts_related_record_unavailable: 'A categoria ou o cadastro relacionado não está disponível para esta empresa.',
    contacts_invalid_data: 'Confira os dados informados e tente salvar novamente.',
    contacts_duplicate_value: 'Este contato contém um telefone ou e-mail duplicado.',
    contacts_history_unavailable: 'Não foi possível confirmar o histórico Google deste contato. Nenhum dado foi alterado; tente novamente mais tarde.',
    contacts_google_history_conflict: 'Este contato possui histórico Google ou sincronização ativa e não pode ser alterado nesta operação.',
    contacts_sync_in_progress: 'Uma sincronização deste contato está em andamento. Aguarde e tente novamente.',
    contacts_google_read_only: 'Este contato está vinculado a uma origem Google somente para leitura.',
    contacts_contact_unavailable: 'Contato não encontrado ou sem permissão para alterá-lo.',
    contacts_permission_denied: 'Seu acesso não permite consultar estes contatos.',
    contacts_communication_failed: 'Não foi possível comunicar com o serviço de dados. Tente novamente.',
    contacts_query_failed: 'Não foi possível consultar os contatos. Tente novamente.',
    contacts_search_unavailable: 'Não foi possível pesquisar os canais dos contatos. Tente novamente.',
    contacts_initialization_failed: 'Não foi possível inicializar as categorias de contatos.',
    contacts_access_denied: 'Seu acesso não está autorizado para Contatos.',
    contacts_authentication_required: 'Entre novamente para acessar Contatos.',
    contacts_storage_unavailable: 'Não foi possível consultar o armazenamento da integração Google. A agenda local continua disponível.',
    contacts_server_storage_unavailable: 'O armazenamento da integração Google está indisponível. A agenda local continua disponível.',
    contacts_sync_disabled: 'A integração Google está desabilitada pela configuração. A agenda local continua disponível.',
    google_oauth_configuration_required: 'A configuração OAuth está incompleta. A agenda local continua disponível.',
    migration_required: 'A estrutura da integração Google está indisponível. A agenda local continua disponível.',
  }[code] ?? 'Não foi possível concluir a operação de Contatos.')
}

export function contactsTenantErrorCode(code) {
  if (code === 'unauthenticated') return 'contacts_authentication_required'
  if (['unauthorized', 'membership_missing', 'company_unavailable'].includes(code)) return 'contacts_access_denied'
  if (['membership_lookup_failed', 'company_lookup_failed'].includes(code)) return 'contacts_communication_failed'
  return 'contacts_query_failed'
}

export function normalizeContactRelation(value) {
  return Array.isArray(value) ? value[0] ?? null : value ?? null
}

export function relatedPersonName(value) {
  const person = normalizeContactRelation(value)
  return person?.trade_name || person?.name || null
}

export function contactCommercialLinkName(link) {
  if (link?.customer_id) return relatedPersonName(normalizeContactRelation(link.customers)?.people)
  if (link?.lead_id) return relatedPersonName(normalizeContactRelation(link.leads)?.people)
  if (link?.accountant_id) return normalizeContactRelation(link.accountants)?.name || null
  return null
}

/** @param {{ moduleReady?: boolean, status?: { connected?: boolean, activationReady?: boolean, configurationReady?: boolean, account?: { status?: string } | null } | null, failed?: boolean, loading?: boolean }} options */
export function googleIntegrationState({ moduleReady = true, status = null, failed = false, loading = false } = {}) {
  if (!moduleReady) return 'module_unavailable'
  if (loading) return 'loading'
  if (failed || !status) return 'communication_failed'
  if (status.connected && !status.activationReady) return 'connected_disabled'
  if (status.connected) return 'connected'
  if (status.account?.status === 'reauthorization_required' && status.activationReady && status.configurationReady) return 'reauthorization_required'
  if (!status.activationReady) return 'disabled'
  if (!status.configurationReady) return 'oauth_incomplete'
  return 'awaiting_authorization'
}

export function canConnectGoogle(state) {
  return state === 'awaiting_authorization' || state === 'reauthorization_required'
}
