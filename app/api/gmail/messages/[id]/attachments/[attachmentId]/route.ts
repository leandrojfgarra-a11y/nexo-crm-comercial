import { collectGmailAttachments, gmailAttachmentMetadataFields, hasSafePreviewSignature, isSafeAttachmentPreview, MAX_GMAIL_DOWNLOAD_BYTES, sanitizeAttachmentName } from '@/lib/gmail/attachments.mjs'
import { gmailFetch, jsonError, loadGmailConnection } from '@/lib/gmail/server'

type GmailMessage = { id: string; payload?: any }
type GmailAttachment = { data?: string; size?: number }

export async function GET(request: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  try {
    const { id, attachmentId } = await params
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id) || !/^[a-zA-Z0-9_-]{1,500}$/.test(attachmentId)) return jsonError('Identificador Gmail inválido.', 400)
    const context = await loadGmailConnection()
    if (!context.connection || context.connection.company_id !== context.companyId) return jsonError('Conexão Gmail indisponível para a empresa atual.', 403)

    const query = new URLSearchParams({ format: 'full', fields: gmailAttachmentMetadataFields })
    const message = await gmailFetch<GmailMessage>(context, `messages/${encodeURIComponent(id)}?${query}`)
    if (message.id !== id) return jsonError('Mensagem não encontrada.', 404)
    const file = collectGmailAttachments(message.payload).find(item => item.attachmentId === attachmentId)
    if (!file) return jsonError('Anexo não pertence a esta mensagem.', 404)

    const attachment = await gmailFetch<GmailAttachment>(context, `messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`)
    if (!attachment.data) return jsonError('O Gmail não retornou o conteúdo do anexo.', 502)
    if (typeof attachment.size === 'number' && Number.isFinite(attachment.size) && attachment.size > MAX_GMAIL_DOWNLOAD_BYTES) return jsonError('Este anexo excede o limite de 4 MiB da transferência segura atual.', 413)
    const bytes = Buffer.from(attachment.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    if (bytes.length > MAX_GMAIL_DOWNLOAD_BYTES) return jsonError('Este anexo excede o limite de 4 MiB da transferência segura atual.', 413)
    if (!bytes.length || (Number.isFinite(attachment.size) && bytes.length !== attachment.size)) return jsonError('O conteúdo recebido do Gmail está incompleto.', 502)

    const name = sanitizeAttachmentName(file.filename)
    const inline = new URL(request.url).searchParams.get('view') === '1' && hasSafePreviewSignature(file, bytes)
    const contentType = isSafeAttachmentPreview(file) ? file.mimeType : 'application/octet-stream'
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
    return jsonError(error instanceof Error ? error.message : 'Não foi possível recuperar o anexo.', 502)
  }
}
