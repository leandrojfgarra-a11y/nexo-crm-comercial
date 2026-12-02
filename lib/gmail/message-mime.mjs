import { randomUUID } from 'node:crypto'

function base64Lines(value) {
  return Buffer.from(value).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''
}

function encodeSubject(value) {
  return /^[\x20-\x7E]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
}

function encodeFilename(value) {
  const ascii = value.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(value)}`
}

/** @param {{ from: string, to: string, cc?: string, bcc?: string, subject: string, plainText: string, htmlBody: string, logo?: { mime: string, extension: string, bytes: Buffer } | null, files?: Array<{ name: string, mime: string, bytes: Buffer }>, inReplyTo?: string, references?: string }} options */
export function buildGmailMimeMessage({ from, to, cc = '', bcc = '', subject, plainText, htmlBody, logo = null, files = [], inReplyTo = '', references = '' }) {
  const alternativeBoundary = `nexo-alt-${randomUUID()}`
  const relatedBoundary = `nexo-related-${randomUUID()}`
  const mixedBoundary = `nexo-mixed-${randomUUID()}`
  const related = [
    `Content-Type: multipart/related; boundary="${relatedBoundary}"`, '',
    `--${relatedBoundary}`, `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`, '',
    `--${alternativeBoundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(plainText),
    `--${alternativeBoundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(htmlBody),
    `--${alternativeBoundary}--`,
    ...(logo ? [`--${relatedBoundary}`, `Content-Type: ${logo.mime}; name="garra-signature.${logo.extension}"`, 'Content-Transfer-Encoding: base64', 'Content-ID: <nexo-signature-logo>', `Content-Disposition: inline; filename="garra-signature.${logo.extension}"`, '', logo.bytes.toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''] : []),
    `--${relatedBoundary}--`,
  ]
  const parts = [
    `From: ${from}`, `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []), ...(bcc ? [`Bcc: ${bcc}`] : []),
    `Subject: ${encodeSubject(subject)}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo.replace(/[\r\n]/g, '').slice(0, 998)}`] : []),
    ...(references ? [`References: ${references.replace(/[\r\n]/g, '').slice(0, 2000)}`] : []),
    'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`, '',
    `--${mixedBoundary}`, ...related,
    ...files.flatMap(file => [`--${mixedBoundary}`, `Content-Type: ${file.mime}; name="${file.name.replace(/["\\\r\n]/g, '_')}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; ${encodeFilename(file.name)}`, '', file.bytes.toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '']),
    `--${mixedBoundary}--`,
  ]
  const raw = Buffer.from(parts.join('\r\n'), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  return raw
}
