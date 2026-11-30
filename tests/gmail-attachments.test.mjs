import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  MAX_GMAIL_UPLOAD_BYTES,
  collectGmailAttachments,
  formatAttachmentBytes,
  hasSafePreviewSignature,
  isSafeAttachmentPreview,
  sanitizeAttachmentName,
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
  assert.equal(collectGmailAttachments({ filename: 'bad.pdf', body: { attachmentId: 'has space' } }).length, 0)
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
