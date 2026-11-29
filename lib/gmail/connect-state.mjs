/** @typedef {'ready' | 'schema-unavailable' | 'lookup-failed' | 'unauthorized'} GmailLookupState */

/**
 * @param {{ email: string | null, configured: boolean, lookupState: GmailLookupState }} input
 * @returns {{ kind: 'available' | 'connected' } | { kind: 'blocked', reason: string }}
 */
export function getGmailConnectState({ email, configured, lookupState }) {
  if (lookupState === 'unauthorized') {
    return { kind: 'blocked', reason: 'A conexão Gmail exige um administrador com vínculo ativo a uma empresa.' }
  }

  if (lookupState === 'schema-unavailable') {
    return { kind: 'blocked', reason: 'A estrutura Gmail não está disponível. Solicite a verificação da tabela de conexões.' }
  }

  if (lookupState === 'lookup-failed') {
    return { kind: 'blocked', reason: 'Não foi possível confirmar a conexão da empresa atual. Atualize a página; a conexão foi bloqueada por segurança.' }
  }

  if (!configured) {
    return { kind: 'blocked', reason: 'A configuração OAuth Gmail está incompleta no servidor.' }
  }

  return email ? { kind: 'connected' } : { kind: 'available' }
}
