import { loadGmailConnection, gmailFetch, jsonError } from '@/lib/gmail/server'
import { MAX_GMAIL_UPLOAD_BYTES, validateOutgoingAttachment } from '@/lib/gmail/attachments.mjs'
import { buildGmailMimeMessage } from '@/lib/gmail/message-mime.mjs'

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
}

// MIME recebido do navegador varia entre plataformas; a extensão permitida determina
// o tipo canônico enviado, incluindo variantes legítimas de ZIP/RAR/7Z.
const attachmentMime: Record<string, string> = { pdf: 'application/pdf', xml: 'application/xml', zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

function parseRecipients(value: string) {
  const addresses = value.split(/[;,\s]+/).map(item => item.trim()).filter(Boolean)
  if (addresses.length > 50 || addresses.some(address => address.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address))) return null
  return [...new Map(addresses.map(address => [address.toLocaleLowerCase('en-US'), address])).values()]
}

function textToHtml(value: string) {
  return escapeHtml(value).replace(/\r?\n/g, '<br>')
}

function signatureHtml(signature: string, logo: boolean) {
  const lines = signature.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (!lines.length) return ''
  const [name = '', role = '', company = '', ...contacts] = lines
  const contactHtml = contacts.map(line => {
    const match = line.match(/(\+?[\d\s().-]{8,})/)
    if (/whatsapp/i.test(line) && match) {
      const number = match[1].replace(/\D/g, '')
      return `<a href="https://wa.me/${number}" style="color:#1769aa;text-decoration:none;font-weight:600">${escapeHtml(line)}</a>`
    }
    if (/e-mail|email/i.test(line)) {
      const address = line.split(':').slice(1).join(':').trim()
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return `<a href="mailto:${escapeHtml(address)}" style="color:#1769aa;text-decoration:none;font-weight:600">${escapeHtml(line)}</a>`
    }
    return escapeHtml(line)
  }).join('<br>')

  const logoCell = logo ? '<td width="170" style="width:170px;padding:0 18px 0 0;vertical-align:middle"><img src="cid:nexo-signature-logo" alt="Garra Automação Comercial" width="150" style="display:block;width:150px;max-width:150px;height:auto;border:0"></td>' : ''
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;border-collapse:collapse;font-family:Arial,sans-serif;color:#26364b"><tr>${logoCell}<td style="padding:0;vertical-align:middle"><strong style="font-size:16px;letter-spacing:.2px;color:#10243e">${escapeHtml(name)}</strong>${role ? `<br><span style="font-size:12px;line-height:1.7;color:#5d6f83">${escapeHtml(role)}</span>` : ''}${company ? `<br><strong style="font-size:12px;letter-spacing:.6px;color:#0b79a8">${escapeHtml(company.toLocaleUpperCase('pt-BR'))}</strong>` : ''}${contactHtml ? `<br><span style="display:inline-block;margin-top:7px;font-size:11px;line-height:1.8;color:#536780">${contactHtml}</span>` : ''}</td></tr></table>`
}

export async function POST(request: Request) {
  try {
    const form = await request.formData()
    const value = (key: string) => String(form.get(key) ?? '')
    const to = parseRecipients(value('to'))
    const cc = parseRecipients(value('cc'))
    const bcc = parseRecipients(value('bcc'))
    const subject = value('subject').trim()
    const text = value('text').trim()
    const signature = value('signature').trim().slice(0, 2000)
    const quotedText = value('quotedText').trim().slice(0, 50_000)
    const threadId = value('threadId')
    const body = { threadId }
    const inReplyTo = value('inReplyTo')
    const references = value('references')
    const signatureLogo = value('signatureLogo')
    if (!to?.length || !cc || !bcc) return jsonError('Revise os endereços nos campos Para, Cc e Cco. Use até 50 destinatários.')
    const allRecipients = [...to, ...cc, ...bcc].map(address => address.toLocaleLowerCase('en-US'))
    if (new Set(allRecipients).size !== allRecipients.length) return jsonError('O mesmo endereço não pode aparecer mais de uma vez nos campos de destinatários.')
    if (!subject || subject.length > 998) return jsonError('Informe um assunto com até 998 caracteres.')
    if (!text || text.length > 100_000) return jsonError('Escreva a mensagem (máximo de 100.000 caracteres).')
    if (body.threadId && !/^[a-zA-Z0-9_-]{1,200}$/.test(body.threadId)) return jsonError('Conversa Gmail inválida.')

    let logo: { mime: string; extension: string; bytes: Buffer } | null = null
    if (signatureLogo) {
      const match = signatureLogo.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
      if (!match) return jsonError('A logomarca da assinatura está em um formato inválido.')
      const bytes = Buffer.from(match[2], 'base64')
      if (!bytes.length || bytes.length > 350_000) return jsonError('A logomarca da assinatura deve ter até 350 KB após a otimização.')
      logo = { mime: `image/${match[1]}`, extension: match[1] === 'jpeg' ? 'jpg' : match[1], bytes }
    }

    const uploads = form.getAll('attachments').filter((entry): entry is File => entry instanceof File)
    const files: Array<{ name: string; bytes: Buffer; mime: string }> = []
    let totalBytes = 0
    for (const file of uploads) {
      const validation = validateOutgoingAttachment(file)
      if (validation.error) return jsonError(validation.error)
      const safeName = validation.filename
      const extension = validation.extension
      if (!safeName || !extension || !attachmentMime[extension]) return jsonError('Formato de anexo não reconhecido.')
      totalBytes += file.size
      if (totalBytes > MAX_GMAIL_UPLOAD_BYTES) return jsonError(`O conjunto de anexos excede o limite de 3 MiB (selecionado: ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB). Remova arquivos ou escolha versões menores.`)
      const bytes = Buffer.from(await file.arrayBuffer())
      if (bytes.length !== file.size) return jsonError('Não foi possível ler um dos arquivos selecionados.')
      files.push({ name: safeName, bytes, mime: attachmentMime[extension] })
    }

    const context = await loadGmailConnection()
    if (!context.connection) return jsonError('Conecte uma conta Gmail antes de enviar mensagens.', 409)
    const plainText = [text, signature ? `--\n${signature}` : '', quotedText ? `\n\n${quotedText}` : ''].filter(Boolean).join('\n\n')
    const htmlBody = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#26364b">${textToHtml(text)}${signature ? signatureHtml(signature, Boolean(logo)) : ''}${quotedText ? `<div style="margin-top:20px;border-left:3px solid #cbd5e1;padding-left:12px;color:#64748b">${textToHtml(quotedText)}</div>` : ''}</div>`
    const raw = buildGmailMimeMessage({ from: context.connection.email, to: to.join(', '), cc: cc.join(', '), bcc: bcc.join(', '), subject, plainText, htmlBody, logo, files, inReplyTo, references })
    await gmailFetch(context, 'messages/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }),
    })
    return Response.json({ ok: true, message: 'E-mail enviado pelo Gmail.' }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (/HTTP (?:400|413)\b/.test(message)) return jsonError('O Gmail recusou a mensagem por tamanho ou formato. Reduza o tamanho total dos anexos e tente novamente.', 413)
    return jsonError(error instanceof Error ? error.message : 'Não foi possível enviar o e-mail.', 502)
  }
}
