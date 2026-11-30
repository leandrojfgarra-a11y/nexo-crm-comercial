export const MAX_GMAIL_UPLOAD_BYTES = 3 * 1024 * 1024
export const MAX_GMAIL_DOWNLOAD_BYTES = 4 * 1024 * 1024

const allowedExtensions = new Set(['pdf', 'xml', 'zip', 'xls', 'xlsx', 'csv', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'gif', 'webp'])
const blockedExtensions = new Set(['exe', 'com', 'bat', 'cmd', 'msi', 'dll', 'scr', 'ps1', 'sh', 'js', 'mjs', 'html', 'htm', 'svg', 'jar', 'apk'])
const safePreviewTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'])

function attachmentPartFields(depth = 8) {
  let value = 'filename,mimeType,body(attachmentId,size)'
  for (let level = 0; level < depth; level += 1) value = `filename,mimeType,body(attachmentId,size),parts(${value})`
  return value
}
export const gmailAttachmentMetadataFields = `id,payload(filename,mimeType,body(attachmentId,size),parts(${attachmentPartFields()}))`

export function sanitizeAttachmentName(value = 'arquivo') {
  const name = String(value).replace(/[\\/\r\n\0]/g, '_').replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/g, '').trim().slice(0, 180)
  return name && name !== '.' && name !== '..' ? name : 'arquivo'
}

export function collectGmailAttachments(payload, depth = 0, found = []) {
  if (!payload || depth > 20 || found.length >= 100) return found
  const filename = sanitizeAttachmentName(payload.filename || '')
  const attachmentId = payload.body?.attachmentId
  if (filename && attachmentId && /^[a-zA-Z0-9_-]{1,500}$/.test(attachmentId)) {
    const extension = filename.includes('.') ? filename.split('.').pop().toLowerCase() : ''
    found.push({ attachmentId, filename, extension, mimeType: String(payload.mimeType || 'application/octet-stream').split(';')[0].toLowerCase(), size: Number.isFinite(payload.body?.size) ? payload.body.size : null })
  }
  for (const part of Array.isArray(payload.parts) ? payload.parts : []) collectGmailAttachments(part, depth + 1, found)
  return found
}

export function isSafeAttachmentPreview(file) {
  const extension = String(file.extension || '').toLowerCase()
  return safePreviewTypes.has(String(file.mimeType || '').toLowerCase()) && !blockedExtensions.has(extension) && ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(extension)
}

export function hasSafePreviewSignature(file, bytes) {
  if (!isSafeAttachmentPreview(file)) return false
  const ext = String(file.extension || '').toLowerCase()
  if (ext === 'pdf') return bytes.subarray(0, 5).toString('ascii') === '%PDF-'
  if (ext === 'png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (ext === 'jpg' || ext === 'jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (ext === 'gif') return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))
  if (ext === 'webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  return false
}

export function validateOutgoingAttachment(file) {
  const filename = sanitizeAttachmentName(file.name)
  const extension = filename.includes('.') ? filename.split('.').pop().toLowerCase() : ''
  if (!allowedExtensions.has(extension) || blockedExtensions.has(extension)) return { error: `Formato não permitido: ${filename}.` }
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_GMAIL_UPLOAD_BYTES) return { error: `O arquivo ${filename} excede o limite de 3 MiB ou está vazio.` }
  return { filename, extension }
}

export function formatAttachmentBytes(size) {
  if (!Number.isFinite(size) || size < 0) return 'Tamanho indisponível'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`
  return `${(size / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
}
