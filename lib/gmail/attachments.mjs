export const MAX_GMAIL_UPLOAD_BYTES = 3 * 1024 * 1024
export const MAX_GMAIL_DOWNLOAD_BYTES = 4 * 1024 * 1024

const allowedExtensions = new Set(['pdf', 'xml', 'zip', 'rar', '7z', 'xls', 'xlsx', 'csv', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'gif', 'webp'])
const blockedExtensions = new Set(['exe', 'com', 'bat', 'cmd', 'msi', 'dll', 'scr', 'ps1', 'sh', 'js', 'mjs', 'html', 'htm', 'svg', 'jar', 'apk'])
const safePreviewTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'])

function attachmentPartFields(depth = 20) {
  let value = 'partId,filename,mimeType,headers(name,value),body(attachmentId,size)'
  for (let level = 0; level < depth; level += 1) value = `partId,filename,mimeType,headers(name,value),body(attachmentId,size),parts(${value})`
  return value
}
export const gmailAttachmentMetadataFields = `id,payload(${attachmentPartFields()})`
function attachmentContentPartFields(depth = 20) {
  let value = 'partId,filename,mimeType,headers(name,value),body(data,attachmentId,size)'
  for (let level = 0; level < depth; level += 1) value = `partId,filename,mimeType,headers(name,value),body(data,attachmentId,size),parts(${value})`
  return value
}
export const gmailAttachmentContentFields = `id,payload(${attachmentContentPartFields()})`

export function sanitizeAttachmentName(value = 'arquivo') {
  const name = String(value).replace(/[\\/\r\n\0]/g, '_').replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/g, '').trim().slice(0, 180)
  return name && name !== '.' && name !== '..' ? name : 'arquivo'
}

function toBase64Url(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

export function decodeAttachmentRef(ref) {
  if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{1,4096}$/.test(ref)) return null
  try {
    const value = JSON.parse(Buffer.from(ref, 'base64url').toString('utf8'))
    if (!value || !Array.isArray(value.path) || value.path.length > 20 || value.path.some(index => !Number.isInteger(index) || index < 0 || index > 1000)) return null
    if (typeof value.filename !== 'string' || typeof value.partId !== 'string') return null
    if (value.attachmentId !== null && typeof value.attachmentId !== 'string') return null
    if (value.messageId !== undefined && (typeof value.messageId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(value.messageId))) return null
    return value
  } catch { return null }
}

function partHeader(payload, name) {
  return (Array.isArray(payload?.headers) ? payload.headers : []).find(header => String(header?.name || '').toLowerCase() === name.toLowerCase())?.value?.trim() || ''
}

function isFileAttachment(payload) {
  const filename = String(payload?.filename || '').trim()
  const mimeType = String(payload?.mimeType || '').split(';')[0].toLowerCase()
  const body = payload?.body || {}
  if (!filename || mimeType.startsWith('multipart/')) return false
  if (!(typeof body.attachmentId === 'string' || typeof body.data === 'string' || Number.isFinite(body.size))) return false
  const disposition = partHeader(payload, 'Content-Disposition').toLowerCase()
  const contentId = partHeader(payload, 'Content-ID')
  if (contentId && (disposition.startsWith('inline') || (mimeType.startsWith('image/') && !disposition.startsWith('attachment')))) return false
  return true
}

export function collectGmailAttachments(payload, depth = 0, found = [], path = [], messageId = '') {
  if (!payload || depth > 20 || found.length >= 100) return found
  const filename = sanitizeAttachmentName(payload.filename || '')
  const body = payload.body || {}
  if (isFileAttachment(payload) && ((typeof body.attachmentId === 'string' && body.attachmentId.length <= 4000) || typeof body.data === 'string' || Number.isFinite(body.size))) {
    const attachmentId = typeof body.attachmentId === 'string' ? body.attachmentId : null
    const extension = filename.includes('.') ? filename.split('.').pop().toLowerCase() : ''
    const reference = toBase64Url({ ...(messageId ? { messageId } : {}), path, partId: String(payload.partId || ''), attachmentId, filename })
    found.push({ fileRef: reference, partId: String(payload.partId || ''), attachmentId, filename, extension, mimeType: String(payload.mimeType || 'application/octet-stream').split(';')[0].toLowerCase(), size: Number.isFinite(body.size) ? body.size : null })
  }
  for (const [index, part] of (Array.isArray(payload.parts) ? payload.parts : []).entries()) collectGmailAttachments(part, depth + 1, found, [...path, index], messageId)
  return found
}

export function resolveGmailAttachment(payload, reference, messageId = '') {
  const ref = typeof reference === 'string' ? decodeAttachmentRef(reference) : reference
  if (!ref) return null
  if (ref.messageId && messageId && ref.messageId !== messageId) return null
  if (ref.messageId && !messageId) return null

  let pathPart = payload
  for (const index of ref.path) pathPart = Array.isArray(pathPart?.parts) ? pathPart.parts[index] : null
  const candidates = []
  const visit = (part, depth = 0) => {
    if (!part || depth > 20 || candidates.length > 100) return
    const partIdMatches = ref.partId && String(part.partId || '') === ref.partId
    const externalIdMatches = !ref.partId && ref.attachmentId && part.body?.attachmentId === ref.attachmentId
    if ((partIdMatches || externalIdMatches) && sanitizeAttachmentName(part.filename || '') === ref.filename) candidates.push(part)
    for (const child of Array.isArray(part.parts) ? part.parts : []) visit(child, depth + 1)
  }
  if (ref.partId) visit(payload)

  let part = null
  if (candidates.length === 1) part = candidates[0]
  else if (candidates.length > 1 && candidates.includes(pathPart)) part = pathPart
  else if (!ref.partId && pathPart && sanitizeAttachmentName(pathPart.filename || '') === ref.filename) part = pathPart
  if (!part || !isFileAttachment(part)) return null

  const actualId = typeof part.body?.attachmentId === 'string' ? part.body.attachmentId : null
  const stableSameMessagePart = Boolean(ref.messageId && messageId === ref.messageId && ref.partId && String(part.partId || '') === ref.partId)
  if (actualId !== ref.attachmentId && !stableSameMessagePart) return null
  return { part, attachmentId: actualId, inlineData: actualId ? null : (typeof part.body?.data === 'string' ? part.body.data : null) }
}

export function isSafeAttachmentPreview(file) {
  const extension = String(file.extension || '').toLowerCase()
  const mimeType = String(file.mimeType || '').toLowerCase()
  if (blockedExtensions.has(extension)) return false
  return safePreviewTypes.has(mimeType) && ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(extension)
    || ['txt', 'xml', 'csv', 'xls', 'xlsx'].includes(extension)
    || (extension === 'docx' && ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'application/octet-stream'].includes(mimeType))
}

export function hasSafePreviewSignature(file, bytes) {
  const ext = String(file.extension || '').toLowerCase()
  if (['txt', 'xml', 'csv', 'xls', 'xlsx'].includes(ext)) return true
  if (!isSafeAttachmentPreview(file)) return false
  if (ext === 'pdf') return bytes.subarray(0, 5).toString('ascii') === '%PDF-'
  if (ext === 'png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (ext === 'jpg' || ext === 'jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (ext === 'gif') return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))
  if (ext === 'webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  return false
}

export function decodeGmailBase64(data) {
  if (typeof data !== 'string' || data.length > Math.ceil(MAX_GMAIL_DOWNLOAD_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9_+/=-]*$/.test(data)) return null
  const unpadded = data.replace(/=+$/g, '')
  if (data.slice(0, unpadded.length).includes('=') || unpadded.length % 4 === 1) return null
  try {
    const bytes = Buffer.from(unpadded.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    return bytes.toString('base64url') === unpadded.replace(/\+/g, '-').replace(/\//g, '_') ? bytes : null
  } catch { return null }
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
