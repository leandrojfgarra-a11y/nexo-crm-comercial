const folderQueries = {
  inbox: 'in:inbox',
  sent: 'in:sent',
  starred: 'is:starred',
  important: 'is:important',
  all: '-in:spam -in:trash',
  spam: 'in:spam',
}

const searchFields = new Set(['all', 'from', 'to', 'subject', 'attachments'])
const datePeriods = new Set(['any', '7d', '30d', '90d', 'custom'])
const pageSizes = new Set([10, 25, 50, 100])
const gmailCategories = new Set(['all', 'primary', 'social', 'promotions', 'updates', 'forums'])
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

const categoryLabels = new Map([
  ['CATEGORY_PERSONAL', 'primary'],
  ['CATEGORY_SOCIAL', 'social'],
  ['CATEGORY_PROMOTIONS', 'promotions'],
  ['CATEGORY_UPDATES', 'updates'],
  ['CATEGORY_FORUMS', 'forums'],
])

function nestedPartFields(depth = 20, includeHeaders = true) {
  const headers = includeHeaders ? ',headers(name,value)' : ''
  let fields = `partId,filename,mimeType${headers},body(attachmentId,size)`
  for (let level = 0; level < depth; level += 1) fields = `partId,filename,mimeType,headers(name,value),body(attachmentId,size),parts(${fields})`
  return fields
}

export const gmailMessageSummaryFields = `id,threadId,snippet,internalDate,labelIds,payload(headers(name,value),${nestedPartFields(20, false)})`

function attachmentHeader(payload, name) {
  return (Array.isArray(payload?.headers) ? payload.headers : []).find(header => String(header?.name || '').toLowerCase() === name.toLowerCase())?.value?.trim() || ''
}

function isMessageAttachment(payload) {
  const filename = String(payload?.filename ?? '').trim()
  const mimeType = String(payload?.mimeType ?? '').split(';')[0].toLowerCase()
  const body = payload?.body ?? {}
  if (!filename || mimeType.startsWith('multipart/') || !(body.attachmentId || Number.isFinite(body.size))) return false
  const disposition = attachmentHeader(payload, 'Content-Disposition').toLowerCase()
  const contentId = attachmentHeader(payload, 'Content-ID')
  if (contentId && (disposition.startsWith('inline') || (mimeType.startsWith('image/') && !disposition.startsWith('attachment')))) return false
  return true
}

export function hasAttachmentPart(payload, depth = 0) {
  if (!payload || depth > 20) return false
  if (isMessageAttachment(payload)) return true
  return Array.isArray(payload.parts) && payload.parts.some(part => hasAttachmentPart(part, depth + 1))
}

export function countAttachmentParts(payload, depth = 0) {
  if (!payload || depth > 20) return 0
  const self = isMessageAttachment(payload) ? 1 : 0
  return self + (Array.isArray(payload.parts) ? payload.parts.reduce((count, part) => count + countAttachmentParts(part, depth + 1), 0) : 0)
}

export function getGmailCategory(labelIds = []) {
  for (const labelId of labelIds) {
    const category = categoryLabels.get(labelId)
    if (category) return category
  }
  return null
}

function customDateQuery(after, before) {
  if (!after || !before || !/^\d{4}-\d{2}-\d{2}$/.test(after) || !/^\d{4}-\d{2}-\d{2}$/.test(before)) {
    return { query: '', error: 'Informe as duas datas do período personalizado.' }
  }
  const start = new Date(`${after}T00:00:00.000Z`)
  const end = new Date(`${before}T00:00:00.000Z`)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start.toISOString().slice(0, 10) !== after || end.toISOString().slice(0, 10) !== before || start > end) {
    return { query: '', error: 'O período personalizado é inválido.' }
  }
  end.setUTCDate(end.getUTCDate() + 1)
  const format = date => date.toISOString().slice(0, 10).replaceAll('-', '/')
  return { query: `after:${format(start)} before:${format(end)}`, error: null }
}

export function buildGmailQuery({ folder = 'inbox', q = '', field = 'all', period = 'any', after = '', before = '', category = 'primary' } = {}) {
  if (!Object.hasOwn(folderQueries, folder)) return { query: '', error: 'Pasta Gmail inválida.' }
  if (!searchFields.has(field)) return { query: '', error: 'Filtro de pesquisa inválido.' }
  if (!datePeriods.has(period)) return { query: '', error: 'Período de pesquisa inválido.' }
  if (!gmailCategories.has(category)) return { query: '', error: 'Categoria Gmail inválida.' }

  const term = String(q).trim().slice(0, 200)
  let termQuery = term
  if (term && field === 'from') termQuery = `from:(${term})`
  if (term && field === 'to') termQuery = `to:(${term})`
  if (term && field === 'subject') termQuery = `subject:(${term})`
  if (field === 'attachments') termQuery = ['has:attachment', term].filter(Boolean).join(' ')
  if (term && field === 'all' && emailPattern.test(term)) termQuery = `{from:${term} to:${term}}`

  let periodQuery = ''
  if (period === '7d' || period === '30d' || period === '90d') periodQuery = `newer_than:${period}`
  if (period === 'custom') {
    const range = customDateQuery(after, before)
    if (range.error) return range
    periodQuery = range.query
  }

  const categoryQuery = folder === 'inbox' && category !== 'all' ? `category:${category}` : ''
  return { query: [folderQueries[folder], categoryQuery, termQuery, periodQuery].filter(Boolean).join(' '), error: null }
}

export function normalizePageSize(value) {
  const size = Number(value)
  return pageSizes.has(size) ? size : 10
}

export function createPageLedger(pageSize = 10) {
  return { pageSize: normalizePageSize(pageSize), pageIndex: 0, tokens: [null], nextPageToken: null, totalEstimate: null }
}

/** @param {{ pageSize: number, pageIndex: number, tokens: Array<string | null>, nextPageToken: string | null, totalEstimate: number | null }} ledger
 *  @param {number} pageIndex
 *  @param {{ nextPageToken?: string | null, totalEstimate?: number | null }} response
 *  @returns {{ pageSize: number, pageIndex: number, tokens: Array<string | null>, nextPageToken: string | null, totalEstimate: number | null }}
 */
export function recordPageResponse(ledger, pageIndex, { nextPageToken = null, totalEstimate = null } = {}) {
  const tokens = ledger.tokens.slice(0, pageIndex + 1)
  if (nextPageToken) tokens[pageIndex + 1] = nextPageToken
  return {
    ...ledger,
    pageIndex,
    tokens,
    nextPageToken: nextPageToken || null,
    totalEstimate: Number.isFinite(totalEstimate) ? totalEstimate : null,
  }
}

/** @param {{ pageSize: number, pageIndex: number, tokens: Array<string | null>, nextPageToken: string | null, totalEstimate: number | null }} ledger
 *  @param {number} [pageSize]
 *  @returns {{ pageSize: number, pageIndex: number, tokens: Array<string | null>, nextPageToken: string | null, totalEstimate: number | null }}
 */
export function resetPageLedger(ledger, pageSize = ledger.pageSize) {
  return createPageLedger(pageSize)
}

export function getKnownPage(ledger, pageIndex) {
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= ledger.tokens.length) return null
  return { pageIndex, pageToken: ledger.tokens[pageIndex], ledger: { ...ledger, pageIndex } }
}

export function createDebouncedTask(task, delay = 500) {
  let timer = null
  let latestArgs = []
  const cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  return {
    schedule(...args) {
      latestArgs = args
      cancel()
      timer = setTimeout(() => {
        timer = null
        void task(...latestArgs)
      }, delay)
    },
    flush() {
      if (timer === null) return false
      cancel()
      void task(...latestArgs)
      return true
    },
    cancel,
    dispose: cancel,
  }
}

export function createLatestRequestGate() {
  let sequence = 0
  return {
    begin() { sequence += 1; return sequence },
    isCurrent(requestId) { return requestId === sequence },
    invalidate() { sequence += 1; return sequence },
  }
}

export async function mapWithConcurrency(items, concurrency, mapper, { signal } = {}) {
  const results = new Array(items.length)
  let nextIndex = 0
  const workerCount = Math.max(1, Math.min(items.length || 1, Math.floor(concurrency) || 1))
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      if (signal?.aborted) return
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      results[index] = await mapper(items[index], index)
    }
  }))
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Request aborted', 'AbortError')
  return results
}

export function getAvatarContact(message, folder = 'inbox') {
  const preferred = folder === 'sent' ? message?.to : message?.from
  const fallback = folder === 'sent' ? message?.from : message?.to
  const value = preferred || fallback || ''
  const address = value.match(/[^\s<>;,]+@[^\s<>;,]+\.[^\s<>;,]+/)?.[0]
  return (address || value).trim().toLocaleLowerCase('pt-BR')
}

const avatarPalette = ['blue', 'purple', 'green', 'orange', 'pink', 'cyan', 'wine', 'indigo']
export function getAvatarColor(contact) {
  const key = String(contact || '').trim().toLocaleLowerCase('pt-BR')
  let hash = 2166136261
  for (const character of key) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return avatarPalette[(hash >>> 0) % avatarPalette.length]
}

function noStoreJson(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store, private' } })
}

export function createGmailMessagesHandler({ loadConnection, gmailFetch, gmailBatchFetch, getHeader, jsonError }) {
  async function loadFolderCounts(context, signal) {
    const labels = [
      ['inbox', 'INBOX', 'unread'],
      ['sent', 'SENT', 'total'],
      ['starred', 'STARRED', 'total'],
      ['important', 'IMPORTANT', 'total'],
      ['spam', 'SPAM', 'total'],
    ]
    const allPath = `messages?${new URLSearchParams({ maxResults: '1', q: folderQueries.all, fields: 'resultSizeEstimate' })}`
    if (gmailBatchFetch) {
      try {
        const requests = [...labels.map(([, labelId]) => ({ id: labelId, path: `labels/${labelId}?fields=id,messagesTotal,messagesUnread` })), { id: 'all-count', path: allPath }]
        const results = await gmailBatchFetch(context, requests, signal)
        const labelCounts = labels.map(([key, , kind], index) => {
          const label = results[index]?.ok ? results[index].data : null
          const rawValue = kind === 'unread' ? label?.messagesUnread : label?.messagesTotal
          return [key, Number.isFinite(rawValue) ? { value: rawValue, kind, estimated: false } : null]
        })
        const all = results[labels.length]?.ok ? results[labels.length].data : null
        const allCount = Number.isFinite(all?.resultSizeEstimate) ? { value: all.resultSizeEstimate, kind: 'total', estimated: true } : null
        return { ...Object.fromEntries(labelCounts), all: allCount }
      } catch {
        if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Request aborted', 'AbortError')
        return { ...Object.fromEntries(labels.map(([key]) => [key, null])), all: null }
      }
    }

    const labelCounts = await mapWithConcurrency(labels, 3, async ([key, labelId, kind]) => {
      try {
        const label = await gmailFetch(context, `labels/${labelId}?fields=id,messagesTotal,messagesUnread`, { signal })
        const rawValue = kind === 'unread' ? label.messagesUnread : label.messagesTotal
        const count = Number.isFinite(rawValue) ? { value: rawValue, kind, estimated: false } : null
        return [key, count]
      } catch {
        return [key, null]
      }
    }, { signal })

    let allCount = null
    try {
      const all = await gmailFetch(context, allPath, { signal })
      if (Number.isFinite(all.resultSizeEstimate)) allCount = { value: all.resultSizeEstimate, kind: 'total', estimated: true }
    } catch {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Request aborted', 'AbortError')
      /* An unavailable count stays absent in the menu. */
    }

    return { ...Object.fromEntries(labelCounts), all: allCount }
  }

  return async function GET(request) {
    try {
      const context = await loadConnection()
      if (!context.connection) return jsonError('Conecte uma conta Gmail para ver a caixa de entrada.', 409)
      const url = new URL(request.url)

      if (url.searchParams.get('counts') === '1') {
        return noStoreJson({ ok: true, counts: await loadFolderCounts(context, request.signal) })
      }

      const pageSize = normalizePageSize(url.searchParams.get('pageSize'))
      const pageToken = url.searchParams.get('pageToken')
      if (pageToken && pageToken.length > 4096) return jsonError('O marcador da página é inválido.', 400)
      const builtQuery = buildGmailQuery({
        folder: url.searchParams.get('folder') ?? 'inbox',
        q: url.searchParams.get('q') ?? '',
        field: url.searchParams.get('field') ?? 'all',
        period: url.searchParams.get('period') ?? 'any',
        after: url.searchParams.get('after') ?? '',
        before: url.searchParams.get('before') ?? '',
        category: url.searchParams.get('category') ?? 'primary',
      })
      if (builtQuery.error) return jsonError(builtQuery.error, 400)

      const params = new URLSearchParams({ maxResults: String(pageSize), q: builtQuery.query, fields: 'messages(id,threadId),nextPageToken,resultSizeEstimate' })
      if (pageToken) params.set('pageToken', pageToken)
      const page = await gmailFetch(context, `messages?${params.toString()}`, { signal: request.signal })
      const refs = page.messages ?? []
      const toSummary = message => ({
        id: message.id,
        threadId: message.threadId,
        snippet: message.snippet ?? '',
        from: getHeader(message.payload?.headers, 'From'),
        to: getHeader(message.payload?.headers, 'To'),
        subject: getHeader(message.payload?.headers, 'Subject') || '(sem assunto)',
        date: getHeader(message.payload?.headers, 'Date') || (message.internalDate ? new Date(Number(message.internalDate)).toISOString() : ''),
        hasAttachments: hasAttachmentPart(message.payload),
        attachmentCount: countAttachmentParts(message.payload),
        category: getGmailCategory(message.labelIds),
      })
      let messages
      if (gmailBatchFetch && refs.length) {
        const requests = refs.map((ref, index) => {
          const messageParams = new URLSearchParams({ format: 'full', fields: gmailMessageSummaryFields })
          return { id: String(index), path: `messages/${encodeURIComponent(ref.id)}?${messageParams.toString()}` }
        })
        const chunks = Array.from({ length: Math.ceil(requests.length / 25) }, (_, index) => requests.slice(index * 25, (index + 1) * 25))
        const responses = await mapWithConcurrency(chunks, 2, chunk => gmailBatchFetch(context, chunk, request.signal), { signal: request.signal })
        const summaries = new Array(refs.length)
        let offset = 0
        for (const responseBatch of responses) {
          for (const result of responseBatch) {
            if (!result.ok || !result.data) {
              const status = result.status
              if (status === 401 || status === 403) throw new Error('O Gmail recusou a autorização. Verifique o consentimento e os escopos autorizados.')
              throw new Error(`Falha ao consultar o Gmail (HTTP ${status}).`)
            }
            summaries[offset] = toSummary(result.data)
            offset += 1
          }
        }
        messages = summaries
      } else {
        messages = await mapWithConcurrency(refs, 4, async ref => {
          const messageParams = new URLSearchParams({ format: 'full', fields: gmailMessageSummaryFields })
          const message = await gmailFetch(context, `messages/${encodeURIComponent(ref.id)}?${messageParams.toString()}`, { signal: request.signal })
          return toSummary(message)
        }, { signal: request.signal })
      }
      return noStoreJson({
        ok: true,
        messages,
        pageSize,
        nextPageToken: page.nextPageToken ?? null,
        totalEstimate: Number.isFinite(page.resultSizeEstimate) ? page.resultSizeEstimate : null,
      })
    } catch (error) {
      if (request.signal.aborted) return new Response(null, { status: 499, headers: { 'Cache-Control': 'no-store, private' } })
      return jsonError(error instanceof Error ? error.message : 'Não foi possível carregar os e-mails.', 502)
    }
  }
}
