import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  buildGmailQuery,
  createDebouncedTask,
  createGmailMessagesHandler,
  createLatestRequestGate,
  createPageLedger,
  getAvatarColor,
  getAvatarContact,
  getGmailCategory,
  hasAttachmentPart,
  getKnownPage,
  gmailMessageSummaryFields,
  mapWithConcurrency,
  normalizePageSize,
  recordPageResponse,
  resetPageLedger,
} from '../lib/gmail/message-list.mjs'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')
const header = (headers, key) => headers?.find(item => item.name.toLowerCase() === key.toLowerCase())?.value ?? ''

function createHarness({ total = 30, unavailableLabels = [], failList = false, failMetadata = false } = {}) {
  const records = Array.from({ length: total }, (_, index) => ({
    id: `mail-${index}`,
    threadId: `thread-${index}`,
    snippet: `Snippet ${index}`,
    from: `Cliente ${index} <client${index}@example.test>`,
    to: 'CRM <crm@example.test>',
    subject: `Proposta ${index}`,
    date: new Date(Date.UTC(2026, 0, 1 + (index % 27))).toUTCString(),
    hasAttachments: index % 2 === 0,
    category: ['primary', 'social', 'promotions', 'updates', 'forums'][index % 5],
  }))
  const requests = []
  let activeMetadata = 0
  let maxMetadata = 0
  let activeLabels = 0
  let maxLabels = 0
  const labels = {
    INBOX: { messagesTotal: 40, messagesUnread: 7 },
    SENT: { messagesTotal: 21, messagesUnread: 0 },
    STARRED: { messagesTotal: 5, messagesUnread: 0 },
    IMPORTANT: { messagesTotal: 8, messagesUnread: 2 },
    SPAM: { messagesTotal: 3, messagesUnread: 1 },
  }
  const gmailFetch = async (_context, path) => {
    requests.push(path)
    if (path.startsWith('messages?')) {
      if (failList) throw new Error('simulated Gmail list failure')
      const params = new URLSearchParams(path.slice(path.indexOf('?') + 1))
      const maxResults = Number(params.get('maxResults'))
      const start = Number((params.get('pageToken') ?? '').replace('token-', '') || 0)
      return {
        messages: records.slice(start, start + maxResults).map(({ id, threadId }) => ({ id, threadId })),
        nextPageToken: start + maxResults < records.length ? `token-${start + maxResults}` : undefined,
        resultSizeEstimate: records.length,
      }
    }
    if (path.startsWith('messages/')) {
      activeMetadata += 1
      maxMetadata = Math.max(maxMetadata, activeMetadata)
      await new Promise(resolve => setTimeout(resolve, 1))
      activeMetadata -= 1
      if (failMetadata) throw new Error('simulated metadata failure')
      const id = decodeURIComponent(path.split('/')[1].split('?')[0])
      const item = records.find(record => record.id === id)
      return { id, threadId: item.threadId, snippet: item.snippet, internalDate: String(Date.parse(item.date)), labelIds: [`CATEGORY_${item.category.toUpperCase() === 'PRIMARY' ? 'PERSONAL' : item.category.toUpperCase()}`], payload: { parts: item.hasAttachments ? [{ filename: 'contrato.pdf', mimeType: 'application/pdf', body: { attachmentId: 'fake-attachment-id' } }] : [{ mimeType: 'text/plain', body: { data: 'omitted-by-field-mask' } }], headers: [
        { name: 'From', value: item.from }, { name: 'To', value: item.to }, { name: 'Subject', value: item.subject }, { name: 'Date', value: item.date },
      ] } }
    }
    if (path.startsWith('labels/')) {
      activeLabels += 1
      maxLabels = Math.max(maxLabels, activeLabels)
      await new Promise(resolve => setTimeout(resolve, 1))
      activeLabels -= 1
      const id = path.split('/')[1].split('?')[0]
      if (unavailableLabels.includes(id)) throw new Error('label unavailable')
      return labels[id]
    }
    throw new Error('unexpected Gmail API path')
  }
  const handler = createGmailMessagesHandler({
    loadConnection: async () => ({ connection: { company_id: 'company-fixture' } }),
    gmailFetch,
    getHeader: header,
    jsonError: (message, status = 400) => Response.json({ ok: false, error: message }, { status, headers: { 'Cache-Control': 'no-store' } }),
  })
  return { handler, requests, records, labels, get maxMetadata() { return maxMetadata }, get maxLabels() { return maxLabels } }
}

async function readJson(response) {
  return { status: response.status, body: await response.json() }
}

test('dynamic debounce replaces earlier input and clearing submits an empty Gmail query', async () => {
  const calls = []
  const debounced = createDebouncedTask(value => calls.push(value), 20)
  debounced.schedule('conta')
  debounced.schedule('cliente@example.test')
  await new Promise(resolve => setTimeout(resolve, 35))
  assert.deepEqual(calls, ['cliente@example.test'])
  debounced.schedule('cliente@example.test')
  debounced.schedule('')
  await new Promise(resolve => setTimeout(resolve, 35))
  assert.deepEqual(calls, ['cliente@example.test', ''])
  debounced.dispose()
})

test('latest request gate ignores responses that resolve out of order', async () => {
  const gate = createLatestRequestGate()
  const output = []
  let finishOld
  let finishNew
  const old = new Promise(resolve => { finishOld = resolve })
  const newer = new Promise(resolve => { finishNew = resolve })
  const oldId = gate.begin()
  const newId = gate.begin()
  const apply = async (promise, requestId) => {
    const value = await promise
    if (gate.isCurrent(requestId)) output.push(value)
  }
  const olderWork = apply(old, oldId)
  const newerWork = apply(newer, newId)
  finishNew('new results')
  await newerWork
  finishOld('stale results')
  await olderWork
  assert.deepEqual(output, ['new results'])
})

test('Gmail query builder supports sender, recipient, subject, attachments, dates, and native operators', () => {
  assert.match(buildGmailQuery({ q: 'cliente@example.test' }).query, /\{from:cliente@example\.test to:cliente@example\.test\}/)
  assert.match(buildGmailQuery({ q: 'cliente@example.test', field: 'from' }).query, /from:\(cliente@example\.test\)/)
  assert.match(buildGmailQuery({ q: 'cliente@example.test', field: 'to' }).query, /to:\(cliente@example\.test\)/)
  assert.match(buildGmailQuery({ q: 'Reunião', field: 'subject' }).query, /subject:\(Reunião\)/)
  assert.match(buildGmailQuery({ q: 'contrato', field: 'attachments' }).query, /has:attachment contrato/)
  assert.match(buildGmailQuery({ q: 'from:cliente@example.test newer_than:2d' }).query, /from:cliente@example\.test newer_than:2d/)
  assert.match(buildGmailQuery({ period: '7d' }).query, /newer_than:7d/)
  assert.match(buildGmailQuery({ period: '30d' }).query, /newer_than:30d/)
  assert.match(buildGmailQuery({ period: '90d' }).query, /newer_than:90d/)
  assert.equal(buildGmailQuery({ period: 'custom', after: '2026-02-01', before: '2026-02-03' }).query.includes('after:2026/02/01 before:2026/02/04'), true)
  assert.ok(buildGmailQuery({ period: 'custom', after: '', before: '' }).error)
  assert.equal(buildGmailQuery({ category: 'promotions', q: 'cliente' }).query, 'in:inbox category:promotions cliente')
  assert.ok(buildGmailQuery({ category: 'unknown' }).error)
})

test('attachment summaries and categories use Gmail metadata without returning message or attachment bodies', async () => {
  assert.equal(hasAttachmentPart({ parts: [{ parts: [{ filename: 'proposal.pdf', body: { size: 20 } }] }] }), true)
  assert.equal(hasAttachmentPart({ parts: [{ mimeType: 'text/plain', body: { data: 'private body' } }] }), false)
  assert.equal(getGmailCategory(['INBOX', 'CATEGORY_SOCIAL']), 'social')
  assert.equal(getGmailCategory(['INBOX']), null)
  assert.doesNotMatch(gmailMessageSummaryFields, /body\(data\)/)
  const { handler, requests } = createHarness({ total: 2 })
  const { body } = await readJson(await handler(new Request('https://crm.test/api/gmail/messages?pageSize=10')))
  assert.equal(body.messages[0].hasAttachments, true)
  assert.equal(body.messages[1].hasAttachments, false)
  assert.equal(body.messages[0].category, 'primary')
  assert.equal(body.messages[1].category, 'social')
  assert.ok(requests.filter(path => path.startsWith('messages/')).every(path => path.includes('format=full') && path.includes('fields=') && !path.includes('body%28data%29')))
})

test('all-mail and spam map to Gmail system searches and all-mail excludes spam and trash', () => {
  assert.equal(buildGmailQuery({ folder: 'all', q: 'cliente' }).query, '-in:spam -in:trash cliente')
  assert.equal(buildGmailQuery({ folder: 'spam' }).query, 'in:spam')
  assert.equal(buildGmailQuery({ folder: 'sent' }).query, 'in:sent')
})

test('real Gmail page tokens return 30 messages in three pages of 10', async () => {
  const { handler, requests, maxMetadata } = createHarness({ total: 30 })
  const all = []
  let pageToken = null
  let pages = 0
  do {
    const params = new URLSearchParams({ pageSize: '10', q: 'from:(cliente)', field: 'from', period: '30d', folder: 'inbox' })
    if (pageToken) params.set('pageToken', pageToken)
    const result = await readJson(await handler(new Request(`https://crm.test/api/gmail/messages?${params}`)))
    assert.equal(result.status, 200)
    assert.equal(result.body.pageSize, 10)
    all.push(...result.body.messages)
    pageToken = result.body.nextPageToken
    pages += 1
  } while (pageToken)
  assert.equal(pages, 3)
  assert.equal(all.length, 30)
  assert.ok(requests.filter(path => path.startsWith('messages?')).every(path => path.includes('maxResults=10') && path.includes('from%3A%28cliente%29')))
  assert.ok(maxMetadata <= 4)
})

test('batched metadata queries reduce HTTP calls and preserve Gmail list order', async () => {
  const records = Array.from({ length: 55 }, (_, index) => ({ id: `batch-${index}`, threadId: `thread-${index}` }))
  const requestLog = []
  const handler = createGmailMessagesHandler({
    loadConnection: async () => ({ connection: { company_id: 'company-a' } }),
    gmailFetch: async (_context, path) => {
      requestLog.push(`single:${path}`)
      if (!path.startsWith('messages?')) throw new Error('metadata should use the batch transport')
      const params = new URLSearchParams(path.slice(path.indexOf('?') + 1))
      return { messages: records.slice(0, Number(params.get('maxResults'))).map(({ id, threadId }) => ({ id, threadId })), resultSizeEstimate: records.length }
    },
    gmailBatchFetch: async (_context, requests) => {
      requestLog.push(`batch:${requests.length}`)
      return requests.map(request => {
        const index = Number(request.id)
        return { status: 200, ok: true, data: { id: records[index].id, threadId: records[index].threadId, payload: { headers: [
          { name: 'From', value: `contact${index}@example.test` }, { name: 'Subject', value: `Subject ${index}` },
        ] } } }
      })
    },
    getHeader: header,
    jsonError: (message, status = 400) => Response.json({ ok: false, error: message }, { status }),
  })
  const response = await readJson(await handler(new Request('https://crm.test/api/gmail/messages?pageSize=55')))
  assert.equal(response.status, 200)
  assert.equal(response.body.messages.length, 10)
  assert.deepEqual(response.body.messages.map(message => message.id), records.slice(0, 10).map(record => record.id))
  assert.equal(requestLog.length, 2)
  assert.ok(requestLog[0].startsWith('single:messages?'))
  assert.equal(requestLog[1], 'batch:10')
  assert.ok(requestLog.every(entry => !entry.startsWith('single:messages/batch-')))
})

test('partial batch metadata failures return an explicit error instead of a success with missing messages', async () => {
  let batchAttempts = 0
  const handler = createGmailMessagesHandler({
    loadConnection: async () => ({ connection: { company_id: 'company-fixture' } }),
    gmailFetch: async (_context, path) => path.startsWith('messages?') ? { messages: [{ id: 'mail-a', threadId: 'thread-a' }, { id: 'mail-b', threadId: 'thread-b' }] } : null,
    gmailBatchFetch: async () => {
      batchAttempts += 1
      return [
        { status: 200, ok: true, data: { id: 'mail-a', payload: { headers: [] } } },
        { status: 429, ok: false, data: { error: 'rate limit' } },
      ]
    },
    getHeader: header,
    jsonError: (message, status = 400) => Response.json({ ok: false, error: message }, { status }),
  })
  const result = await readJson(await handler(new Request('https://crm.test/api/gmail/messages')))
  assert.equal(result.status, 502)
  assert.equal(result.body.ok, false)
  assert.match(result.body.error, /429/)
  assert.equal('messages' in result.body, false)
  assert.equal(batchAttempts, 1)
})

test('batch authentication and transient failures are surfaced without retrying Gmail reads', async () => {
  for (const status of [401, 403, 429, 503]) {
    let attempts = 0
    const handler = createGmailMessagesHandler({
      loadConnection: async () => ({ connection: { company_id: 'company-fixture' } }),
      gmailFetch: async (_context, path) => path.startsWith('messages?') ? { messages: [{ id: 'mail-a', threadId: 'thread-a' }] } : null,
      gmailBatchFetch: async () => { attempts += 1; return [{ status, ok: false, data: { error: 'simulated failure' } }] },
      getHeader: header,
      jsonError: (message, code = 400) => Response.json({ ok: false, error: message }, { status: code }),
    })
    const result = await readJson(await handler(new Request('https://crm.test/api/gmail/messages')))
    assert.equal(result.status, 502, `HTTP ${status}`)
    assert.equal(result.body.ok, false)
    assert.equal(attempts, 1, `HTTP ${status} was not retried`)
    if ([401, 403].includes(status)) assert.match(result.body.error, /recusou a autorização/)
    else assert.match(result.body.error, new RegExp(`HTTP ${status}`))
  }
})

test('pagination continues through more than 100 messages only with Gmail page tokens', async () => {
  const { handler, requests } = createHarness({ total: 137 })
  let token = null
  let pages = 0
  let total = 0
  while (true) {
    const params = new URLSearchParams({ pageSize: '10', folder: 'all', q: 'cliente@example.test' })
    if (token) params.set('pageToken', token)
    const { body } = await readJson(await handler(new Request(`https://crm.test/api/gmail/messages?${params}`)))
    total += body.messages.length
    token = body.nextPageToken
    pages += 1
    if (!token) break
  }
  assert.equal(total, 137)
  assert.equal(pages, 14)
  assert.ok(requests.some(path => path.includes('pageToken=token-100')))
})

test('page size changes are bounded and search filters remain on later pages', async () => {
  const { handler, requests } = createHarness({ total: 60 })
  const first = new URLSearchParams({ pageSize: '25', q: 'cliente@example.test', field: 'to', period: '90d', folder: 'all', category: 'social' })
  const firstResult = await readJson(await handler(new Request(`https://crm.test/api/gmail/messages?${first}`)))
  assert.equal(firstResult.body.messages.length, 25)
  const next = new URLSearchParams({ pageSize: '25', q: 'cliente@example.test', field: 'to', period: '90d', folder: 'all', category: 'social', pageToken: firstResult.body.nextPageToken })
  const nextResult = await readJson(await handler(new Request(`https://crm.test/api/gmail/messages?${next}`)))
  assert.equal(nextResult.body.messages.length, 25)
  assert.equal(normalizePageSize('100'), 100)
  const listQueries = requests.filter(path => path.startsWith('messages?'))
  assert.ok(listQueries.every(path => path.includes('maxResults=25') && path.includes('to%3A%28cliente%40example.test%29') && path.includes('newer_than%3A90d') && !path.includes('category%3Asocial')))
})

test('page ledger exposes only known Gmail token pages and resets when page size changes', () => {
  let ledger = createPageLedger(10)
  ledger = recordPageResponse(ledger, 0, { nextPageToken: 'token-10', totalEstimate: 38 })
  const pageTwo = getKnownPage(ledger, 1)
  assert.equal(pageTwo.pageToken, 'token-10')
  assert.equal(getKnownPage(ledger, 2), null)
  ledger = pageTwo.ledger
  ledger = recordPageResponse(ledger, 1, { nextPageToken: 'token-20', totalEstimate: 38 })
  assert.equal(ledger.tokens.length, 3)
  assert.equal(getKnownPage(ledger, 2).pageToken, 'token-20')
  const resized = resetPageLedger(ledger, 25)
  assert.deepEqual(resized, { pageSize: 25, pageIndex: 0, tokens: [null], nextPageToken: null, totalEstimate: null })
})

test('empty results and Gmail failures are surfaced without fetching a local-only search', async () => {
  const empty = createHarness({ total: 0 })
  const emptyResult = await readJson(await empty.handler(new Request('https://crm.test/api/gmail/messages?q=none')))
  assert.equal(emptyResult.body.messages.length, 0)
  assert.equal(emptyResult.body.nextPageToken, null)
  const failed = createHarness({ failList: true })
  const failure = await readJson(await failed.handler(new Request('https://crm.test/api/gmail/messages?q=cliente')))
  assert.equal(failure.status, 502)
  const badMetadata = createHarness({ failMetadata: true })
  assert.equal((await readJson(await badMetadata.handler(new Request('https://crm.test/api/gmail/messages')))).status, 502)
})

test('folder counts come from Gmail label resources and estimates, with unavailable counts omitted', async () => {
  const { handler, maxLabels } = createHarness({ unavailableLabels: ['STARRED'] })
  const { body } = await readJson(await handler(new Request('https://crm.test/api/gmail/messages?counts=1')))
  assert.deepEqual(body.counts.inbox, { value: 7, kind: 'unread', estimated: false })
  assert.deepEqual(body.counts.sent, { value: 21, kind: 'total', estimated: false })
  assert.equal(body.counts.starred, null)
  assert.deepEqual(body.counts.all, { value: 30, kind: 'total', estimated: true })
  assert.ok(maxLabels <= 3)
})

test('folder counts use one Gmail batch transport while retaining independent real label totals', async () => {
  let batchCalls = 0
  let fetchedSubrequests = []
  const handler = createGmailMessagesHandler({
    loadConnection: async () => ({ connection: { company_id: 'company-fixture' } }),
    gmailFetch: async () => { throw new Error('counts should use the batch path') },
    gmailBatchFetch: async (_context, requests) => {
      batchCalls += 1
      fetchedSubrequests = requests
      return requests.map(request => ({
        status: 200,
        ok: true,
        data: request.id === 'INBOX' ? { messagesUnread: 3 } : request.id === 'all-count' ? { resultSizeEstimate: 42 } : { messagesTotal: 9 },
      }))
    },
    getHeader: header,
    jsonError: (message, status = 400) => Response.json({ ok: false, error: message }, { status }),
  })
  const { body } = await readJson(await handler(new Request('https://crm.test/api/gmail/messages?counts=1')))
  assert.equal(batchCalls, 1)
  assert.equal(fetchedSubrequests.length, 6)
  assert.deepEqual(body.counts.inbox, { value: 3, kind: 'unread', estimated: false })
  assert.deepEqual(body.counts.sent, { value: 9, kind: 'total', estimated: false })
  assert.deepEqual(body.counts.all, { value: 42, kind: 'total', estimated: true })
})

test('mailbox access remains company-scoped and no-connection results do not call Gmail', async () => {
  let gmailCalled = false
  const handler = createGmailMessagesHandler({
    loadConnection: async () => ({ connection: null }),
    gmailFetch: async () => { gmailCalled = true; throw new Error('must not run') },
    getHeader: header,
    jsonError: (message, status = 400) => Response.json({ ok: false, error: message }, { status }),
  })
  assert.equal((await handler(new Request('https://crm.test/api/gmail/messages'))).status, 409)
  assert.equal(gmailCalled, false)
  const route = await read('app/api/gmail/messages/route.ts')
  const server = await read('lib/gmail/server.ts')
  assert.match(route, /loadConnection: loadGmailConnection/)
  assert.match(server, /resolveTenantContext\(supabase\)/)
  assert.match(server, /\.eq\('company_id', context\.companyId\)/)
})

test('contact avatar colors are stable, use the sent recipient, and cover the full palette', () => {
  const message = { from: 'CRM <crm@example.test>', to: 'Cliente <cliente@example.test>' }
  assert.equal(getAvatarContact(message, 'sent'), 'cliente@example.test')
  assert.equal(getAvatarContact(message, 'inbox'), 'crm@example.test')
  assert.equal(getAvatarColor('cliente@example.test'), getAvatarColor('CLIENTE@example.test'))
  const colors = new Set(Array.from({ length: 500 }, (_, index) => getAvatarColor(`cliente${index}@example.test`)))
  assert.equal(colors.size, 8)
})

test('light and dark avatar colors preserve readable contrast and layout remains responsive', async () => {
  const css = await read('components/gmail-workspace.module.css')
  const contrast = (foreground, background) => {
    const luminance = color => {
      const rgb = color.match(/[0-9a-f]{2}/gi).map(part => parseInt(part, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
    }
    const a = luminance(foreground), b = luminance(background)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }
  const pairs = [['#1d4ed8','#dbeafe'],['#7e22ce','#f3e8ff'],['#15803d','#dcfce7'],['#b45309','#fef3c7'],['#be185d','#fce7f3'],['#0e7490','#cffafe'],['#9f1239','#fee2e2'],['#4338ca','#e0e7ff'],['#93c5fd','#193451'],['#d8b4fe','#3b2b52'],['#86efac','#163c32'],['#fbbf24','#3d3220'],['#f9a8d4','#482337'],['#67e8f9','#16404b'],['#fda4af','#48242f'],['#a5b4fc','#2b315a']]
  assert.ok(pairs.every(([foreground, background]) => contrast(foreground, background) >= 4.5))
  const buttonPairs = [['#ffffff','#2563eb'],['#1d4ed8','#dbeafe'],['#7e22ce','#f3e8ff'],['#b91c1c','#fee2e2'],['#93c5fd','#193451'],['#d8b4fe','#3b2b52'],['#fca5a5','#432b31']]
  assert.ok(buttonPairs.every(([foreground, background]) => contrast(foreground, background) >= 4.5))
  assert.match(css, /\.refreshButton:hover:not\(:disabled\)/)
  assert.match(css, /\.signatureButton:hover:not\(:disabled\)/)
  assert.match(css, /\.accountActions \.dangerButton:hover:not\(:disabled\)/)
  assert.match(css, /\.pageControls button:disabled/)
  assert.match(css, /:focus-visible/)
  for (const color of ['Blue','Purple','Green','Orange','Pink','Cyan','Wine','Indigo']) {
    assert.match(css, new RegExp(`\\.avatar${color} \\{`))
    assert.match(css, new RegExp(`dark-theme\\) \\.avatar${color}`))
  }
  assert.match(css, /@media \(max-width: 700px\)/)
  assert.match(css, /\.messageRows \{ min-height: 0; overflow: auto;/)
  assert.match(css, /\.pageFooter \{/)
})
