import { decodeAttachmentRef, decodeGmailBase64, gmailAttachmentContentFields, gmailAttachmentMetadataFields, hasSafePreviewSignature, isSafeAttachmentPreview, MAX_GMAIL_DOWNLOAD_BYTES, resolveGmailAttachment, sanitizeAttachmentName } from '@/lib/gmail/attachments.mjs'
import { gmailFetch, jsonError, loadGmailConnection } from '@/lib/gmail/server'

type GmailMessage = { id: string; payload?: any }
type GmailAttachment = { data?: string; size?: number }

export async function GET(request: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  try {
    const { id, attachmentId } = await params
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id) || !decodeAttachmentRef(attachmentId)) return jsonError('Identificador Gmail inválido.', 400)
    const context = await loadGmailConnection()
    if (!context.connection || context.connection.company_id !== context.companyId) return jsonError('Conexão Gmail indisponível para a empresa atual.', 403)

    const query = new URLSearchParams({ format: 'full', fields: gmailAttachmentMetadataFields })
    const message = await gmailFetch<GmailMessage>(context, `messages/${encodeURIComponent(id)}?${query}`, { signal: request.signal })
    if (message.id !== id) return jsonError('Mensagem não encontrada.', 404)
    const reference = decodeAttachmentRef(attachmentId)!
    if (reference.messageId && reference.messageId !== id) return jsonError('Referência do anexo não pertence a esta mensagem.', 404)
    const resolved = resolveGmailAttachment(message.payload, reference, id)
    if (!resolved) return jsonError('Anexo não pertence a esta mensagem.', 404)
    const filename = sanitizeAttachmentName(resolved.part.filename)
    const extension = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : ''
    const file = { filename, extension, mimeType: String(resolved.part.mimeType || 'application/octet-stream').split(';')[0].toLowerCase() }
    if (Number.isFinite(resolved.part.body?.size) && resolved.part.body.size > MAX_GMAIL_DOWNLOAD_BYTES) return jsonError('Este anexo excede o limite de 4 MiB da transferência segura atual.', 413)
    let attachment: GmailAttachment
    if (resolved.attachmentId) {
      attachment = await gmailFetch<GmailAttachment>(context, `messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(resolved.attachmentId)}?fields=size,data`, { signal: request.signal })
    } else {
      let inlineData = resolved.inlineData
      let inlineSize = resolved.part.body?.size
      if (!inlineData) {
        const content = await gmailFetch<GmailMessage>(context, `messages/${encodeURIComponent(id)}?format=full&fields=${encodeURIComponent(gmailAttachmentContentFields)}`, { signal: request.signal })
        if (content.id !== id) return jsonError('Mensagem não encontrada.', 404)
        const contentPart = resolveGmailAttachment(content.payload, reference, id)
        if (!contentPart || contentPart.attachmentId || !contentPart.inlineData) return jsonError('O Gmail não retornou o conteúdo do anexo.', 502)
        inlineData = contentPart.inlineData
        inlineSize = inlineSize ?? contentPart.part.body?.size
      }
      attachment = { data: inlineData, size: inlineSize }
    }
    if (!attachment.data) return jsonError('O Gmail não retornou o conteúdo do anexo.', 502)
    if (typeof attachment.size === 'number' && Number.isFinite(attachment.size) && attachment.size > MAX_GMAIL_DOWNLOAD_BYTES) return jsonError('Este anexo excede o limite de 4 MiB da transferência segura atual.', 413)
    const bytes = decodeGmailBase64(attachment.data)
    if (!bytes) return jsonError('O conteúdo retornado pelo Gmail é inválido ou excede o limite seguro.', 502)
    if (bytes.length > MAX_GMAIL_DOWNLOAD_BYTES) return jsonError('Este anexo excede o limite de 4 MiB da transferência segura atual.', 413)
    if (!bytes.length || (Number.isFinite(attachment.size) && bytes.length !== attachment.size)) return jsonError('O conteúdo recebido do Gmail está incompleto.', 502)

    const name = sanitizeAttachmentName(file.filename)
    const inline = new URL(request.url).searchParams.get('view') === '1' && hasSafePreviewSignature(file, bytes)
    const contentType = isSafeAttachmentPreview(file) && ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(file.extension) ? file.mimeType : 'application/octet-stream'
    const safeAscii = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
    return new Response(bytes, { headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Referrer-Policy': 'no-referrer',
    } })
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499, headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
    return jsonError(error instanceof Error ? error.message : 'Não foi possível recuperar o anexo.', 502)
  }
}
