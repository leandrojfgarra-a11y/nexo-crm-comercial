const STAGE_TABLE = Object.freeze({
  status_gate: null,
  request_failure: null,
  session_tenant_context: null,
  service_client_init: null,
  storage_probe: 'google_contacts_accounts',
  account_lookup: 'google_contacts_accounts',
  mapping_counts: 'google_contact_mappings',
  mapped_contact_counts: 'google_contact_mappings',
  pending_queue: 'google_contact_sync_queue',
  failed_queue: 'google_contact_sync_queue',
  conflict_counts: 'google_contact_conflicts',
  conflict_rows: 'google_contact_conflicts',
  sync_states: 'google_contact_sync_states',
  sync_history: 'google_contact_sync_runs',
})

const SAFE_DATABASE_CODE = /^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/

function safeDatabaseCode(error) {
  const code = typeof error?.code === 'string' ? error.code.toUpperCase() : ''
  return SAFE_DATABASE_CODE.test(code) ? code : null
}

function safeHttpStatus(error) {
  const candidate = error?.status ?? error?.statusCode
  return Number.isInteger(candidate) && candidate >= 100 && candidate <= 599 ? candidate : null
}

/** Emits an allow-listed server log record. Never serializes the error object. */
export function createContactsGoogleStatusDiagnostics({
  correlationId,
  activationEnabled,
  configurationAvailable,
  logger = console,
}) {
  return {
    /** @param {string} stage @param {unknown} [error] */
    record(stage, error = null) {
      if (!Object.prototype.hasOwnProperty.call(STAGE_TABLE, stage)) return
      const failed = error !== null && error !== undefined
      const record = {
        correlationId,
        stage,
        table: STAGE_TABLE[stage],
        code: failed ? safeDatabaseCode(error) : null,
        httpStatus: failed ? safeHttpStatus(error) : null,
        result: failed ? 'error' : 'ok',
        activationEnabled: Boolean(activationEnabled),
        configurationAvailable: Boolean(configurationAvailable),
      }
      const write = failed ? logger.error : logger.info
      write.call(logger, 'contacts.google-status.diagnostic', record)
    },
  }
}
