import { ContactsGoogleError } from '@/lib/contacts/google-integration.server'
import { previewGoogleContactsImportPage } from '@/lib/contacts/google-import-jobs.server'

const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const source = url.searchParams.get('source')
    const sessionId = url.searchParams.get('sessionId')
    const limit = Number(url.searchParams.get('limit') ?? 50)
    const filterName = url.searchParams.get('filter') ?? 'all'
    const filters = ['all', 'with_phone', 'no_phone', 'with_email', 'no_email', 'no_name', 'new', 'linked', 'possible_duplicate']
    if (source !== 'contacts') return respond({ ok: false, error: 'contacts_main_source_only' }, 400)
    if (!sessionId) return respond({ ok: false, error: 'import_session_id_required' }, 400)
    if (!filters.includes(filterName)) return respond({ ok: false, error: 'invalid_preview_filter' }, 400)
    const filter: { query?: string; hasPhone?: boolean; hasEmail?: boolean; noName?: boolean; situation?: 'new' | 'linked' | 'possible_duplicate' } = {
      query: url.searchParams.get('q') ?? '',
    }
    if (filterName === 'with_phone') filter.hasPhone = true
    else if (filterName === 'no_phone') filter.hasPhone = false
    else if (filterName === 'with_email') filter.hasEmail = true
    else if (filterName === 'no_email') filter.hasEmail = false
    else if (filterName === 'no_name') filter.noName = true
    else if (filterName === 'new') filter.situation = 'new'
    else if (filterName === 'linked') filter.situation = 'linked'
    else if (filterName === 'possible_duplicate') filter.situation = 'possible_duplicate'
    return respond({ ok: true, ...(await previewGoogleContactsImportPage({
      source, sessionId, offset: Number(url.searchParams.get('offset') ?? 0), pageSize: limit, filter,
    })) })
  } catch (error) {
    return respond({ ok: false, error: error instanceof ContactsGoogleError ? error.code : 'contacts_preview_page_failed' },
      error instanceof ContactsGoogleError ? error.status : 500)
  }
}
