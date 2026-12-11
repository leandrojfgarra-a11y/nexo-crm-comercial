import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { setGoogleContactsImportSelection } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
const OPERATIONS = new Set(['page', 'filtered', 'all', 'clear'])

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({})) as {
      operation?: string; resourceNames?: unknown; selected?: boolean
      filter?: { query?: string; hasPhone?: boolean; hasEmail?: boolean; noName?: boolean; situation?: string }
    }
    if (!body.operation || !OPERATIONS.has(body.operation)) return respond({ ok: false, error: 'invalid_import_selection' }, 400)
    if (body.resourceNames !== undefined && (!Array.isArray(body.resourceNames) || body.resourceNames.some(value => typeof value !== 'string'))) {
      return respond({ ok: false, error: 'invalid_import_selection' }, 400)
    }
    const operation = body.operation as 'page' | 'filtered' | 'all' | 'clear'
    const filter = body.filter ?? {}
    if (filter.query !== undefined && typeof filter.query !== 'string') return respond({ ok: false, error: 'invalid_import_filter' }, 400)
    for (const value of [filter.hasPhone, filter.hasEmail, filter.noName]) {
      if (value !== undefined && typeof value !== 'boolean') return respond({ ok: false, error: 'invalid_import_filter' }, 400)
    }
    if (filter.situation !== undefined && !['new', 'linked', 'possible_duplicate', 'ignored'].includes(filter.situation)) {
      return respond({ ok: false, error: 'invalid_import_filter' }, 400)
    }
    return respond({ ok: true, ...(await setGoogleContactsImportSelection({
      sessionId: id, operation, resourceNames: body.resourceNames as string[] | undefined,
      selected: body.selected, filter: filter as Parameters<typeof setGoogleContactsImportSelection>[0]['filter'],
    })) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'import_selection_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
