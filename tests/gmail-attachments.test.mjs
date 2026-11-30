import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  MAX_GMAIL_UPLOAD_BYTES,
  collectGmailAttachments,
  decodeAttachmentRef,
  decodeGmailBase64,
  gmailAttachmentContentFields,
  gmailAttachmentMetadataFields,
  formatAttachmentBytes,
  hasSafePreviewSignature,
  isSafeAttachmentPreview,
  sanitizeAttachmentName,
  resolveGmailAttachment,
  validateOutgoingAttachment,
} from '../lib/gmail/attachments.mjs'
import { buildGmailQuery } from '../lib/gmail/message-list.mjs'
import { buildGmailMimeMessage } from '../lib/gmail/message-mime.mjs'

test('coleta anexos em estruturas MIME aninhadas e limita a travessia', () => {
  const payload = { parts: [{ mimeType: 'multipart/mixed', parts: [{ filename: 'invoice.xml', mimeType: 'application/xml', body: { attachmentId: 'xml-1', size: 123 } }, { parts: [{ filename: 'ledger.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: { attachmentId: 'sheet-2', size: 4096 } }] }] }] }
  const files = collectGmailAttachments(payload)
  assert.deepEqual(files.map(file => file.filename), ['invoice.xml', 'ledger.xlsx'])
  assert.deepEqual(files.map(file => file.size), [123, 4096])
  assert.equal(collectGmailAttachments(null).length, 0)
  assert.equal(collectGmailAttachments({ filename: 'bad.pdf', partId: '0', body: { attachmentId: 'opaque +/ id' } }).length, 1)
})

test('attachment references preserve nested MIME ownership for external and inline parts', () => {
  const nested = { partId: '0', parts: [{ partId: '0.1', parts: [{ partId: '0.1.2', filename: 'fiscal.xml', mimeType: 'application/xml', body: { attachmentId: 'opaque+/=id', size: 3 } }] }] }
  const inline = { parts: [{ partId: '1', filename: 'small.txt', mimeType: 'text/plain', body: { data: Buffer.from('ok').toString('base64url'), size: 2 } }] }
  const externalRef = collectGmailAttachments(nested)[0]
  const inlineRef = collectGmailAttachments(inline)[0]
  assert.equal(decodeAttachmentRef(externalRef.fileRef).attachmentId, 'opaque+/=id')
  assert.equal(resolveGmailAttachment(nested, externalRef.fileRef).attachmentId, 'opaque+/=id')
  assert.equal(resolveGmailAttachment({ ...nested, parts: [] }, externalRef.fileRef), null)
  assert.equal(resolveGmailAttachment(inline, inlineRef.fileRef).inlineData, Buffer.from('ok').toString('base64url'))
  assert.equal(decodeAttachmentRef('not-a-reference'), null)
  assert.equal(decodeGmailBase64(Buffer.from('ok').toString('base64url')).toString(), 'ok')
  let deep = { partId: 'leaf', filename: 'deep.pdf', mimeType: 'application/pdf', body: { attachmentId: 'opaque-deep', size: 12 } }
  for (let index = 0; index < 12; index += 1) deep = { parts: [deep] }
  const deepFile = collectGmailAttachments(deep)[0]
  assert.equal(deepFile.extension, 'pdf')
  assert.equal(resolveGmailAttachment(deep, deepFile.fileRef).part.partId, 'leaf')
  assert.doesNotMatch(gmailAttachmentMetadataFields, /body\(data/)
  assert.match(gmailAttachmentContentFields, /body\(data,attachmentId,size\)/)
})

test('normaliza nome, tamanho e bloqueia formatos executáveis ou arquivos grandes', () => {
  assert.equal(sanitizeAttachmentName('../invoice\r\n.xml'), '.._invoice__.xml')
  assert.equal(formatAttachmentBytes(1536), '1,5 KB')
  assert.equal(validateOutgoingAttachment({ name: 'ledger.xlsx', size: 1024 }).extension, 'xlsx')
  assert.match(validateOutgoingAttachment({ name: 'run.exe', size: 10 }).error, /Formato/)
  assert.match(validateOutgoingAttachment({ name: 'huge.pdf', size: MAX_GMAIL_UPLOAD_BYTES + 1 }).error, /3 MiB/)
})

test('preview permite somente PDF e imagens raster com assinatura válida', () => {
  const pdf = { extension: 'pdf', mimeType: 'application/pdf' }
  assert.equal(isSafeAttachmentPreview(pdf), true)
  assert.equal(hasSafePreviewSignature(pdf, Buffer.from('%PDF-1.7')), true)
  assert.equal(hasSafePreviewSignature(pdf, Buffer.from('<script>')), false)
  assert.equal(isSafeAttachmentPreview({ extension: 'svg', mimeType: 'image/svg+xml' }), false)
  assert.equal(isSafeAttachmentPreview({ extension: 'xml', mimeType: 'application/xml' }), true)
  assert.equal(isSafeAttachmentPreview({ extension: 'exe', mimeType: 'application/octet-stream' }), false)
})

test('monta MIME com múltiplos anexos e preserva a conversa de uma resposta', () => {
  const raw = buildGmailMimeMessage({
    from: 'crm@example.test', to: 'cliente@example.test', subject: 'Re: Documentos', plainText: 'Segue a resposta', htmlBody: '<p>Segue</p>',
    inReplyTo: '<mail-1@example.test>', references: '<thread-1@example.test>',
    files: [{ name: 'relatorio.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-demo') }, { name: 'dados.xml', mime: 'application/xml', bytes: Buffer.from('<x/>') }],
  })
  const mime = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
  assert.match(mime, /multipart\/mixed/)
  assert.match(mime, /filename\*=UTF-8''relatorio.pdf/)
  assert.match(mime, /filename\*=UTF-8''dados.xml/)
  assert.match(mime, /In-Reply-To: <mail-1@example.test>/)
  assert.match(mime, /References: <thread-1@example.test>/)
  assert.match(mime, /multipart\/alternative/)
})

test('attachment API preserves company and exact message-part checks for received and sent mail', async () => {
  const route = await readFile(new URL('../app/api/gmail/messages/[id]/attachments/[attachmentId]/route.ts', import.meta.url), 'utf8')
  const messageRoute = await readFile(new URL('../app/api/gmail/messages/[id]/route.ts', import.meta.url), 'utf8')
  assert.match(route, /context\.connection\.company_id !== context\.companyId/)
  assert.match(route, /message\.id !== id/)
  assert.match(route, /resolveGmailAttachment\(message\.payload, reference\)/)
  assert.match(route, /if \(!resolved\) return jsonError\('Anexo n.o pertence a esta mensagem\.'/)
  assert.match(route, /if \(resolved\.attachmentId\)/)
  assert.match(route, /attachments\/\$\{encodeURIComponent\(resolved\.attachmentId\)\}/)
  assert.match(route, /resolved\.inlineData/)
  assert.match(route, /MAX_GMAIL_DOWNLOAD_BYTES/)
  assert.match(messageRoute, /context\.connection\.company_id !== context\.companyId/)
  assert.match(messageRoute, /message\.id !== id/)
})

test('large or malformed base64 payloads are rejected before transfer', () => {
  assert.equal(decodeGmailBase64('!invalid'), null)
  assert.equal(decodeGmailBase64('A'.repeat(6 * 1024 * 1024)), null)
})

test('categoria restringe somente Caixa de entrada e padrão é Principal', () => {
  assert.match(buildGmailQuery().query, /category:primary/)
  assert.doesNotMatch(buildGmailQuery({ folder: 'sent', category: 'primary' }).query, /category:/)
  assert.doesNotMatch(buildGmailQuery({ folder: 'all', category: 'social' }).query, /category:/)
  assert.match(buildGmailQuery({ folder: 'inbox', category: 'all' }).query, /in:inbox/)
})

test('UI oferece anexos múltiplos, remoção e ações de leitura; envio usa multipart', async () => {
  const component = await readFile(new URL('../components/gmail-workspace.tsx', import.meta.url), 'utf8')
  const route = await readFile(new URL('../app/api/gmail/send/route.ts', import.meta.url), 'utf8')
  const mime = await readFile(new URL('../lib/gmail/message-mime.mjs', import.meta.url), 'utf8')
  const attachmentRoute = await readFile(new URL('../app/api/gmail/messages/[id]/attachments/[attachmentId]/route.ts', import.meta.url), 'utf8')
  assert.match(component, /type="file" multiple/)
  assert.match(component, /Remover/)
  assert.match(component, /Visualizar/)
  assert.match(component, /Baixar/)
  assert.match(component, /payload\.append\('attachments'/)
  assert.match(mime, /multipart\/mixed/)
  assert.match(route, /messages\/send/)
  assert.match(attachmentRoute, /context\.connection\.company_id !== context\.companyId/)
  assert.match(attachmentRoute, /messages\/\$\{encodeURIComponent\(id\)\}\/attachments/)
})
