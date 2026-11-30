import { loadGmailConnection, gmailFetch, getHeader, extractPlainText, jsonError } from '@/lib/gmail/server'
import { collectGmailAttachments, gmailAttachmentContentFields, isSafeAttachmentPreview } from '@/lib/gmail/attachments.mjs'

type GmailMessage = {
  id: string; threadId: string; snippet?: string; internalDate?: string
  payload?: { headers?: Array<{ name: string; value: string }>; body?: { data?: string }; parts?: any[] }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id)) return jsonError('Identificador de mensagem inválido.', 400)
    const context = await loadGmailConnection()
    if (!context.connection || context.connection.company_id !== context.companyId) return jsonError('Conexão Gmail indisponível para a empresa atual.', 403)
    const fields = gmailAttachmentContentFields.replace(/^id,/, 'id,threadId,internalDate,')
    const query = new URLSearchParams({ format: 'full', fields })
    const message = await gmailFetch<GmailMessage>(context, `messages/${encodeURIComponent(id)}?${query}`, { signal: request.signal })
    if (message.id !== id) return jsonError('Mensagem não encontrada.', 404)
    return Response.json({ ok: true, message: {
      id: message.id, threadId: message.threadId,
      from: getHeader(message.payload?.headers, 'From'), to: getHeader(message.payload?.headers, 'To'),
      subject: getHeader(message.payload?.headers, 'Subject') || '(sem assunto)',
      date: getHeader(message.payload?.headers, 'Date') || (message.internalDate ? new Date(Number(message.internalDate)).toISOString() : ''),
      rfcMessageId: getHeader(message.payload?.headers, 'Message-ID'),
      references: getHeader(message.payload?.headers, 'References'),
      body: extractPlainText(message.payload),
      attachments: collectGmailAttachments(message.payload, 0, [], [], message.id).map(file => ({ ...file, previewable: isSafeAttachmentPreview(file) })),
    } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499, headers: { 'Cache-Control': 'no-store, private' } })
    return jsonError(error instanceof Error ? error.message : 'Não foi possível abrir esta mensagem.', 502)
  }
}
