import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('Gmail workspace uses a dedicated responsive UI module and semantic folder navigation', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const css = await read('components/gmail-workspace.module.css')
  assert.match(component, /from '\.\/gmail-workspace\.module\.css'/)
  for (const className of ['accountHeader','accountActions','folderNav','folderTab','messageList','messageRow','readingPane','composePanel']) {
    assert.ok(css.includes(`.${className}`), `missing Gmail layout style ${className}`)
  }
  assert.match(component, /<nav className=\{styles\.folderNav\} aria-label="Pastas e marcadores do Gmail"/)
  assert.match(component, /aria-current=\{folder === item\.id \? 'page' : undefined\}/)
  assert.match(component, /styles\.folderTabActive/)
  assert.match(css, /@media \(max-width: 1050px\)/)
  assert.match(css, /@media \(max-width: 700px\)/)
  assert.match(css, /grid-template-columns: minmax\(15rem, 0\.78fr\) minmax\(0, 1\.35fr\)/)
  assert.match(css, /\.mobileReading \.messageList \{ display: none; \}/)
})

test('existing Gmail actions and OAuth/API routes remain wired', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const page = await read('app/email/page.tsx')
  for (const endpoint of ['/api/gmail/connect','/api/gmail/messages?','/api/gmail/messages/${encodeURIComponent(id)}','/api/gmail/send','/api/gmail/disconnect']) {
    assert.ok(component.includes(endpoint), `missing existing Gmail route ${endpoint}`)
  }
  assert.match(component, /async function firstPage|function firstPage/)
  assert.match(component, /const load = \(\) => \{ if \(active\) void loadCounts\(\) \}/)
  assert.match(component, /void loadCounts\(true\)/)
  assert.match(component, /startReply/)
  assert.match(component, /onSubmit=\{send\}/)
  assert.match(component, /if \(!window\.confirm\(`Desconectar \$\{email\}/)
  assert.match(page, /GmailWorkspace email=\{email\} cacheIdentity=\{cacheIdentity\} configured=\{configured\} lookupState=\{lookupState\}/)
  assert.match(page, /getGmailContext\(\)[\s\S]*?\.eq\('company_id', context\.companyId\)/)
  assert.match(component, /useSyncExternalStore\(subscribeSignature, signatureSnapshot/)
  assert.match(component, /window\.dispatchEvent\(new Event\(signatureStorageEvent\)\)/)
})

test('mail content remains plain text and compose validation/submit state is preserved', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const api = await read('app/api/gmail/messages/[id]/route.ts')
  assert.match(component, /<pre className=\{styles\.messageBody\}>\{selected\.body/)
  assert.doesNotMatch(component, /dangerouslySetInnerHTML/)
  assert.match(api, /body: extractPlainText\(message\.payload\)/)
  assert.match(component, /GmailRecipientInput field="to" label="Para" selected=\{recipients\.to\} required/)
  assert.match(component, /GmailRecipientInput field="cc" label="Cc"/)
  assert.match(component, /GmailRecipientInput field="bcc" label="Cco"/)
  assert.match(component, /name="subject" required maxLength=\{998\}/)
  assert.match(component, /maxLength=\{100000\}/)
  assert.match(component, /disabled=\{sending \|\| forwardLoadingAttachments \|\| Boolean\(forwardAttachmentError\) \|\| !body\.trim\(\)\} aria-busy=\{sending \|\| forwardLoadingAttachments\}/)
  assert.match(component, /quotedText: replyQuote, \.\.\.\(replyDraft/)
})

test('Gmail module styles use theme tokens, accessible focus and reduced-motion rules', async () => {
  const css = await read('components/gmail-workspace.module.css')
  for (const token of ['--surface','--surface-raised','--text','--text-muted','--border','--primary','--input-bg','--ring']) {
    assert.ok(css.includes(`var(${token})`), `missing theme token ${token}`)
  }
  assert.match(css, /:focus-visible/)
  assert.match(css, /:disabled/)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(css, /overflow-x: auto/)
})

test('message APIs expose list metadata and real label counts while message bodies remain separate', async () => {
  const listApi = await read('app/api/gmail/messages/route.ts')
  const detailApi = await read('app/api/gmail/messages/[id]/route.ts')
  const listHelper = await read('lib/gmail/message-list.mjs')
  assert.match(listApi, /createGmailMessagesHandler/)
  assert.match(listHelper, /from: getHeader\(message\.payload\?\.headers, 'From'\)/)
  assert.match(listHelper, /subject: getHeader\(message\.payload\?\.headers, 'Subject'\)/)
  assert.match(listHelper, /\['inbox', 'INBOX', 'unread'\]/)
  assert.doesNotMatch(listHelper, /console\.(log|info|warn|error)/)
  assert.match(detailApi, /body: extractPlainText/)
})

test('signature store subscribes to cross-tab and same-tab changes and cleans up listeners', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const block = component.match(/const signatureStorageEvent = '[^']+'[\s\S]*?function logoSnapshot\(\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(block, 'signature storage helpers must remain present')

  const listeners = new Map()
  const values = new Map([
    ['nexo-gmail-signature', 'saved signature'],
    ['nexo-gmail-signature-logo', 'data:image/png;base64,logo'],
  ])
  const windowMock = {
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: (name, callback) => {
      if (listeners.get(name) === callback) listeners.delete(name)
    },
  }
  const context = vm.createContext({
    window: windowMock,
    localStorage: { getItem: key => values.get(key) ?? null },
    defaultSignature: 'default signature',
    globalThis: {},
  })
  vm.runInContext(`${block.replace('callback: () => void', 'callback')}\nglobalThis.signatureStore = { subscribeSignature, signatureSnapshot, logoSnapshot, signatureStorageEvent }`, context)
  const store = context.globalThis.signatureStore
  let notifications = 0
  const unsubscribe = store.subscribeSignature(() => { notifications += 1 })

  assert.equal(listeners.has('storage'), true)
  assert.equal(listeners.has(store.signatureStorageEvent), true)
  assert.equal(store.signatureSnapshot(), 'saved signature')
  assert.equal(store.logoSnapshot(), 'data:image/png;base64,logo')

  values.set('nexo-gmail-signature', 'changed in another tab')
  listeners.get('storage')()
  assert.equal(notifications, 1)
  assert.equal(store.signatureSnapshot(), 'changed in another tab')

  unsubscribe()
  assert.equal(listeners.has('storage'), false)
  assert.equal(listeners.has(store.signatureStorageEvent), false)
})

test('signature save persists before notifying subscribers and drafts do not overwrite external updates', async () => {
  const component = await read('components/gmail-workspace.tsx')
  assert.match(component, /const signature = signatureDraft \?\? storedSignature/)
  assert.match(component, /const signatureLogo = signatureLogoDraft \?\? storedSignatureLogo/)
  assert.match(component, /localStorage\.setItem\('nexo-gmail-signature', signature\.trim\(\)\)/)
  assert.match(component, /if \(signatureLogo\) window\.localStorage\.setItem\('nexo-gmail-signature-logo', signatureLogo\)/)
  assert.match(component, /setSignatureDraft\(null\); setSignatureLogoDraft\(null\); window\.dispatchEvent\(new Event\(signatureStorageEvent\)\)/)
  assert.match(component, /catch \{ setError\('N(?:a|ã|Ã£)o foi poss(?:i|í|Ã­)vel salvar a assinatura neste navegador[\s\S]*?return \}/)
})

test('initial Gmail load, debounced server search, and manual controls remain available', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const helper = await read('lib/gmail/message-list.mjs')
  assert.match(component, /loadMessages\(\{ query: '', folder: 'inbox', field: 'all'.*pageSize: 10/)
  assert.match(component, /createDebouncedTask\(\(query: string\) => firstPage\(\{ query \}\), 500\)/)
  assert.match(component, /signal: controller\.signal/)
  assert.match(component, /setFolder\(item\.id\); firstPage\(\{ folder: item\.id \}\)/)
  assert.match(component, /onSubmit=\{event => \{ event\.preventDefault\(\); firstPage\(\{ query: search \}\) \}\}/)
  assert.match(component, /aria-label="Limpar pesquisa"/)
  assert.match(helper, /createLatestRequestGate/)
  assert.match(component, /nextPageToken: data\.nextPageToken/)
  assert.match(component, /category: options\.category/)
  assert.match(component, /onClick=\{\(\) => \{ setCategory\(item\.id\); firstPage\(\{ category: item\.id \}\) \}\}/)
  assert.match(component, /message\.hasAttachments && <span className=\{styles\.attachmentIndicator\}/)
})

test('Gmail caches remain scoped and are invalidated on account changes, send, disconnect, and manual refresh', async () => {
  const component = await read('components/gmail-workspace.tsx')
  assert.match(component, /gmailPageCacheKey\(cacheIdentity \|\| email \|\| ''/)
  assert.match(component, /pagesCache\.current\.clear\(\); detailsCache\.current\.clear\(\); countsCache\.current\.clear\(\)/)
  assert.match(component, /invalidateGmailSessionCaches\(\)[\s\S]*?void loadCounts\(true\)/)
  assert.match(component, /onClick=\{\(\) => \{ invalidateGmailSessionCaches\(\); firstPage\(\{\}, true\); void loadCounts\(true\) \}\}/)
  assert.match(component, /loadMessages\(options, \{ force \}\)/)
  assert.match(component, /detailAbort\.current\?\.abort\(\)/)
  assert.match(component, /listAbort\.current\?\.abort\(\)/)
  assert.match(component, /countsAbort\.current\?\.abort\(\)/)
  assert.match(component, /settledListScope !== \(cacheIdentity \|\| email \|\| ''\)/)
})

test('homologation restores full folder names, count badges, one compose action and dynamic avatar classes', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const css = await read('components/gmail-workspace.module.css')
  const globalCss = await read('app/globals.css')
  for (const label of ['Caixa de entrada', 'Todos os e-mails', 'Importantes']) assert.ok(component.includes(`label: '${label}'`))
  assert.match(component, /styles\.folderLabel/)
  assert.match(css, /\.folderLabel \{[^}]*text-overflow: clip; white-space: normal/s)
  assert.match(component, /styles\.folderCount/)
  assert.match(css, /\.folderCount \{[^}]*min-width: 2\.7rem[^}]*text-align: right/s)
  assert.match(css, /\.folderTabspam \.folderCount/)
  assert.match(css, /\.folderTabActive \{[^}]*inset 3px 0/s)
  assert.match(css, /\.mailPanel \{ grid-template-columns: 16\.25rem/)
  assert.match(css, /\.mailToolbar \{ display: grid/)
  assert.match(component, /aria-label="Categorias do Gmail"/)
  assert.match(css, /\.categoryNav \{ display: flex/)
  assert.match(css, /\.attachmentIndicator/)
  assert.match(css, /\.mailLayout \{ height: 100%; min-height: 0/)
  assert.match(component, /senderAvatarClass\(getAvatarContact\(message, folder\)\)/)
  assert.match(component, /\[`folderIcon\$\{item\.id\}`\]/)
  for (const color of ['Blue','Purple','Green','Orange','Pink','Cyan','Wine','Indigo']) {
    assert.match(css, new RegExp(`senderAvatar\\.avatar${color}`))
    assert.match(css, new RegExp(`readerSenderAvatar\\.avatar${color}`))
  }
  assert.match(css, /\.senderAvatar,\s*\.readerSenderAvatar \{[^}]*width: 2\.25rem[^}]*font-size: 0\.9rem/s)
  assert.doesNotMatch(globalCss, /\.gmail-workspace[^\n]*\.senderAvatar/)
  assert.equal((component.match(/styles\.composeButton/g) ?? []).length, 1, 'the compose action must not be duplicated')
  assert.match(component, /\[`folderTab\$\{item\.id\}`\]/)
  assert.match(component, /new Worker\('\/gmail-spreadsheet-preview\.worker\.js', \{ type: 'module' \}\)/)
  assert.match(component, /role="dialog" aria-modal="true"/)
  assert.match(component, /openAttachmentPreview\(file\)/)
  assert.match(component, /file\.fileRef/)
  assert.match(component, /attachmentCount/)
  assert.match(component, /function AttachmentTypeIcon/)
  assert.match(component, /function formatXmlText/)
  assert.match(component, /attachmentSelectionSummary/)
  assert.match(css, /\.attachmentTrigger \{[^}]*min-height: 2\.35rem/s)
  assert.match(css, /\.previewBackdrop/)
  assert.match(css, /\.previewTable/)
  assert.match(css, /\.attachmentKindPdf/)
  assert.match(css, /\.attachmentKindSheet/)
  assert.match(css, /\.categoryTabpromotions \.categoryIcon/)
})

test('forward, editor navigation, lazy DOCX preview and compact reader actions are available', async () => {
  const component = await read('components/gmail-workspace.tsx')
  const worker = await read('components/gmail-spreadsheet-preview.worker.ts')
  const css = await read('components/gmail-workspace.module.css')
  const forwarding = await read('lib/gmail/forwarding.mjs')
  assert.match(component, /onClick=\{\(\) => void startForward\(\)\}/)
  assert.match(component, /anexos originais/)
  assert.match(component, /window\.confirm/)
  assert.match(component, /composeNavBack/)
  assert.match(component, /composeNavClose/)
  assert.match(component, /docx: extension === 'docx'/)
  assert.match(component, /event\.key !== 'Escape'/)
  assert.match(worker, /word\/document\.xml/)
  assert.match(worker, /2 \* 1024 \* 1024/)
  assert.match(worker, /<!DOCTYPE\|<!ENTITY/i)
  assert.match(forwarding, /Mensagem encaminhada/)
  assert.match(css, /\.messageActions \{[^}]*gap: 6px/s)
  assert.match(css, /\.messageActions \.replyButton, \.messageActions \.forwardButton, \.messageActions \.readerBackButton \{[^}]*height: 28px[^}]*font-size: 12px/s)
  assert.match(css, /\.messageActions \.icon \{[^}]*width: 13px[^}]*height: 13px/s)
  assert.match(css, /\.messageActions \.forwardButton \{[^}]*background: #dcfce7[^}]*color: #166534/s)
  assert.match(css, /\.messageActions \.readerBackButton \{[^}]*background: #e2e8f0[^}]*color: #475569/s)
  assert.match(css, /:global\(\.dark-theme\) \.messageActions \.forwardButton/)
  assert.match(css, /:global\(\.dark-theme\) \.messageActions \.readerBackButton/)
})
