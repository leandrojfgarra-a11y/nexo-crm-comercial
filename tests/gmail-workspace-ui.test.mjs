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
  assert.match(component, /onClick=\{\(\) => void loadMessages\(search, folder\)\}/)
  assert.match(component, /startReply/)
  assert.match(component, /onSubmit=\{send\}/)
  assert.match(component, /if \(!window\.confirm\(`Desconectar \$\{email\}/)
  assert.match(page, /GmailWorkspace email=\{email\} configured=\{configured\} lookupState=\{lookupState\}/)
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
  assert.match(component, /name="to" type="email" required maxLength=\{254\}/)
  assert.match(component, /name="subject" required maxLength=\{998\}/)
  assert.match(component, /maxLength=\{100000\}/)
  assert.match(component, /disabled=\{sending \|\| !body\.trim\(\)\} aria-busy=\{sending\}/)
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

test('API only exposes the current message metadata; unread and attachment UI is not invented', async () => {
  const listApi = await read('app/api/gmail/messages/route.ts')
  const detailApi = await read('app/api/gmail/messages/[id]/route.ts')
  assert.match(listApi, /from: getHeader/)
  assert.match(listApi, /subject: getHeader/)
  assert.doesNotMatch(listApi, /unread|labelIds|attachment/i)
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
  assert.match(component, /catch \{ setError\('N[aã]o foi poss[ií]vel salvar a assinatura neste navegador[\s\S]*?return \}/)
})

test('first Gmail load is deferred and guarded while manual folder, search, and refresh remain available', async () => {
  const component = await read('components/gmail-workspace.tsx')
  assert.match(component, /await Promise\.resolve\(\)[\s\S]*?fetch\(`\/api\/gmail\/messages\?/)
  assert.match(component, /let active = true[\s\S]*?Promise\.resolve\(\)\.then\(\(\) => \{ if \(active\) void loadMessages\('', 'inbox'\) \}\)[\s\S]*?return \(\) => \{ active = false \}/)
  assert.match(component, /onClick=\{\(\) => \{ setFolder\(item\.id\); setSelected\(null\); setMobileReading\(false\); void loadMessages\(search, item\.id\) \}\}/)
  assert.match(component, /onSubmit=\{event => \{ event\.preventDefault\(\); setSelected\(null\); setMobileReading\(false\); void loadMessages\(search, folder\) \}\}/)
  assert.match(component, /onClick=\{\(\) => void loadMessages\(search, folder\)\}/)
})
