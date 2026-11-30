'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { getGmailConnectState } from '@/lib/gmail/connect-state.mjs'
import { createDebouncedTask, createLatestRequestGate, createPageLedger, getAvatarColor, getAvatarContact, getKnownPage, recordPageResponse, resetPageLedger } from '@/lib/gmail/message-list.mjs'
import { formatAttachmentBytes, MAX_GMAIL_UPLOAD_BYTES, validateOutgoingAttachment } from '@/lib/gmail/attachments.mjs'
import styles from './gmail-workspace.module.css'

type Folder = 'inbox' | 'sent' | 'starred' | 'important' | 'all' | 'spam'
type SearchField = 'all' | 'from' | 'to' | 'subject' | 'attachments'
type GmailCategory = 'all' | 'primary' | 'social' | 'promotions' | 'updates' | 'forums'
type SearchPeriod = 'any' | '7d' | '30d' | '90d' | 'custom'
type FolderCount = { value: number; kind: 'unread' | 'total'; estimated: boolean } | null
type FolderCounts = Partial<Record<Folder, FolderCount>>
type PageLedger = { pageSize: number; pageIndex: number; tokens: Array<string | null>; nextPageToken: string | null; totalEstimate: number | null }
type MailQuery = { query: string; folder: Folder; field: SearchField; period: SearchPeriod; after: string; before: string; category: GmailCategory; pageSize: number }
type LoadOptions = MailQuery & { pageIndex: number; pageToken: string | null }
type GmailIconName = Folder | 'mail' | 'compose' | 'refresh' | 'signature' | 'disconnect' | 'search' | 'reply' | 'clear' | 'attachment'
type MailSummary = { id: string; threadId: string; snippet: string; from: string; to: string; subject: string; date: string; hasAttachments?: boolean; category?: GmailCategory | null }
type MailAttachment = { attachmentId: string; filename: string; extension: string; mimeType: string; size: number | null; previewable: boolean }
type MailDetail = MailSummary & { body: string; rfcMessageId?: string; references?: string; attachments: MailAttachment[] }
const defaultSignature = 'Leandro Silva\nComercial | Analista de Vendas\nGarra Automação Comercial\nWhatsApp: +55 (32) 99847-8061\nE-mail: leandrojf.garra@gmail.com'

const folders: Array<{ id: Folder; label: string; icon: Folder }> = [
  { id: 'inbox', label: 'Caixa de entrada', icon: 'inbox' },
  { id: 'sent', label: 'Enviados', icon: 'sent' },
  { id: 'starred', label: 'Com estrela', icon: 'starred' },
  { id: 'important', label: 'Importantes', icon: 'important' },
  { id: 'all', label: 'Todos os e-mails', icon: 'all' },
  { id: 'spam', label: 'Spam', icon: 'spam' },
]

const categories: Array<{ id: GmailCategory; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'primary', label: 'Principal' },
  { id: 'social', label: 'Social' },
  { id: 'promotions', label: 'Promoções' },
  { id: 'updates', label: 'Atualizações' },
  { id: 'forums', label: 'Fóruns' },
]

const iconPaths: Record<GmailIconName, ReactNode> = {
  mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></>,
  inbox: <><path d="M4 4h16l1 11h-5l-2 3h-4l-2-3H3L4 4Z"/><path d="M3 15h5l2 3h4l2-3h5"/></>,
  sent: <><path d="m21 3-7.5 18-3.5-7-7-3.5L21 3Z"/><path d="M10 14 21 3"/></>,
  starred: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/>,
  important: <><path d="M6 4h12v16l-6-3-6 3V4Z"/><path d="M12 8v4M12 15h.01"/></>,
  all: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/></>,
  spam: <><path d="M12 3 2.8 19h18.4L12 3Z"/><path d="M12 9v4M12 16h.01"/></>,
  compose: <><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></>,
  refresh: <><path d="M20 7v5h-5"/><path d="M4.8 9A8 8 0 0 1 19 7l1 5M4 17v-5h5"/><path d="M19.2 15A8 8 0 0 1 5 17l-1-5"/></>,
  signature: <><path d="m4 16 9-9 4 4-9 9H4v-4Z"/><path d="m11 9 4 4M14 20h7"/></>,
  disconnect: <><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></>,
  clear: <><path d="m6 6 12 12M18 6 6 18"/></>,
  reply: <><path d="m9 7-6 5 6 5"/><path d="M3 12h10a7 7 0 0 1 7 7v1"/></>,
  attachment: <><path d="m21.4 11.05-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></>,
}

function GmailIcon({ name, className }: { name: GmailIconName; className?: string }) {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>{iconPaths[name]}</svg>
}

const signatureStorageEvent = 'nexo-gmail-signature-change'
function subscribeSignature(callback: () => void) {
  window.addEventListener('storage', callback)
  window.addEventListener(signatureStorageEvent, callback)
  return () => {
    window.removeEventListener('storage', callback)
    window.removeEventListener(signatureStorageEvent, callback)
  }
}
function signatureSnapshot() {
  try { return localStorage.getItem('nexo-gmail-signature') ?? defaultSignature } catch { return defaultSignature }
}
function logoSnapshot() {
  try { return localStorage.getItem('nexo-gmail-signature-logo') ?? '' } catch { return '' }
}

const noticeText: Record<string, string> = {
  connected: 'Gmail conectado. Sua caixa de entrada já pode ser consultada.',
  cancelled: 'A autorização do Google foi cancelada.',
  'missing-config': 'Falta configurar as credenciais OAuth e a chave de criptografia no servidor.',
  'state-error': 'Não foi possível validar a autorização. Inicie a conexão novamente.',
  'token-exchange-error': 'O Google não concluiu a autorização. Confira as credenciais OAuth e o endereço de retorno.',
  'profile-error': 'Não foi possível confirmar o endereço da conta Google.',
  'company-error': 'Seu usuário não está vinculado a uma empresa ativa.',
  'refresh-token-missing': 'O Google não retornou autorização contínua. Remova o acesso da conta Google e tente conectar novamente.',
  'save-error': 'A conexão foi autorizada, mas não pôde ser salva. Verifique se a migration Gmail foi aplicada.',
  'oauth-error': 'O Google retornou um erro na autorização.',
  'connection-error': 'Não foi possível concluir a conexão Gmail.',
}

function dateLabel(value: string) {
  if (!value) return 'Data indisponível'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR')
}

function dateCompact(value: string) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const today = new Date()
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  return new Intl.DateTimeFormat('pt-BR', sameDay ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short' }).format(date)
}

function senderName(value: string) {
  const match = value.match(/^\s*"?([^"<]+?)"?\s*<([^>]+)>\s*$/)
  return (match?.[1] || match?.[2] || value).trim()
}

function senderInitials(value: string) {
  const displayName = value.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]?.trim()
  const identity = displayName || value.match(/<([^>]+)>/)?.[1] || value
  const localPart = identity.includes('@') ? identity.split('@')[0] : identity
  const parts = localPart.split(/[\s._-]+/).filter(Boolean)
  const initials = parts.length > 1 ? `${parts[0]?.[0] ?? ''}${parts.at(-1)?.[0] ?? ''}` : (parts[0] ?? '').slice(0, 2)
  return (initials || '?').toLocaleUpperCase('pt-BR')
}

function SignaturePreview({ signature, logo }: { signature: string; logo: string }) {
  const [name = '', role = '', company = '', ...contacts] = signature.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  return <div className={styles.signaturePreview}>
    {logo && <div className="flex min-h-16 w-40 shrink-0 items-center justify-center"><img src={logo} alt="Logomarca Garra Automação Comercial" className="max-h-16 max-w-full object-contain" /></div>}
    <div className="min-w-[220px] flex-1">
      <p className={styles.signaturePreviewName}>{name || 'Leandro Silva'}</p>
      <p className={styles.signaturePreviewMeta}>{role || 'Comercial | Analista de Vendas'}</p>
      <p className={styles.signaturePreviewCompany}>{company || 'Garra Automação Comercial'}</p>
      {contacts.length > 0 && <div className={styles.signaturePreviewContacts}>{contacts.map((contact, index) => <span key={`${contact}-${index}`} className="inline-flex items-center gap-2">{/whatsapp/i.test(contact) ? <span aria-hidden="true" className={styles.signatureWhatsAppIcon}>WA</span> : /e-mail|email/i.test(contact) ? <span aria-hidden="true" className={styles.signatureEmailIcon}>@</span> : <span aria-hidden="true" className={styles.signatureContactMarker}>•</span>}{contact}</span>)}</div>}
    </div>
  </div>
}

export function GmailWorkspace({ email, configured, lookupState, notice }: { email: string | null; configured: boolean; lookupState: 'ready' | 'schema-unavailable' | 'lookup-failed' | 'unauthorized'; notice: string }) {
  const [messages, setMessages] = useState<MailSummary[]>([])
  const [selected, setSelected] = useState<MailDetail | null>(null)
  const [openingMessage, setOpeningMessage] = useState(false)
  const [folder, setFolder] = useState<Folder>('inbox')
  const [search, setSearch] = useState('')
  const [searchField, setSearchField] = useState<SearchField>('all')
  const [searchPeriod, setSearchPeriod] = useState<SearchPeriod>('any')
  const [category, setCategory] = useState<GmailCategory>('primary')
  const [customAfter, setCustomAfter] = useState('')
  const [customBefore, setCustomBefore] = useState('')
  const [folderCounts, setFolderCounts] = useState<FolderCounts>({})
  const [pageLedger, setPageLedger] = useState<PageLedger>(() => createPageLedger(10))
  const [loading, setLoading] = useState(false)
  const [countsLoading, setCountsLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [compose, setCompose] = useState(false)
  const [replyDraft, setReplyDraft] = useState<{ to: string; subject: string; threadId: string; inReplyTo: string; references: string } | null>(null)
  const [replyQuote, setReplyQuote] = useState('')
  const [sending, setSending] = useState(false)
  const [attachments, setAttachments] = useState<File[]>([])
  const [body, setBody] = useState('')
  const storedSignature = useSyncExternalStore(subscribeSignature, signatureSnapshot, () => defaultSignature)
  const storedSignatureLogo = useSyncExternalStore(subscribeSignature, logoSnapshot, () => '')
  const [signatureDraft, setSignatureDraft] = useState<string | null>(null)
  const [signatureLogoDraft, setSignatureLogoDraft] = useState<string | null>(null)
  const signature = signatureDraft ?? storedSignature
  const signatureLogo = signatureLogoDraft ?? storedSignatureLogo
  const [logoBusy, setLogoBusy] = useState(false)
  const [signatureEditor, setSignatureEditor] = useState(false)
  const [connectPending, setConnectPending] = useState(false)
  const [mobileReading, setMobileReading] = useState(false)
  const [showNotice, setShowNotice] = useState(true)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const logoInputRef = useRef<HTMLInputElement>(null)
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const listRequestGate = useRef(createLatestRequestGate())
  const listAbort = useRef<AbortController | null>(null)
  const queryRef = useRef<MailQuery>({ query: '', folder: 'inbox', field: 'all', period: 'any', after: '', before: '', category: 'primary', pageSize: 10 })
  queryRef.current = { query: search, folder, field: searchField, period: searchPeriod, after: customAfter, before: customBefore, category, pageSize: pageLedger.pageSize }

  const connectState = getGmailConnectState({ email, configured, lookupState })

  const loadMessages = useCallback(async (options: LoadOptions) => {
    const requestId = listRequestGate.current.begin()
    listAbort.current?.abort()
    const controller = new AbortController()
    listAbort.current = controller
    setLoading(true); setError(''); setSelected(null); setMobileReading(false)
    try {
      const params = new URLSearchParams({ q: options.query, folder: options.folder, field: options.field, period: options.period, category: options.category, pageSize: String(options.pageSize) })
      if (options.after) params.set('after', options.after)
      if (options.before) params.set('before', options.before)
      if (options.pageToken) params.set('pageToken', options.pageToken)
      const response = await fetch(`/api/gmail/messages?${params}`, { cache: 'no-store', signal: controller.signal })
      const data = await response.json() as { ok?: boolean; error?: string; messages?: MailSummary[]; nextPageToken?: string | null; totalEstimate?: number | null }
      if (!response.ok || !data.ok) throw new Error(data.error || 'Não foi possível carregar os e-mails.')
      if (!listRequestGate.current.isCurrent(requestId)) return
      setMessages(data.messages ?? [])
      setPageLedger(current => recordPageResponse({ ...current, pageSize: options.pageSize }, options.pageIndex, { nextPageToken: data.nextPageToken, totalEstimate: data.totalEstimate }))
    } catch (cause) {
      if (controller.signal.aborted || !listRequestGate.current.isCurrent(requestId)) return
      setError(cause instanceof Error ? cause.message : 'Falha ao carregar e-mails.')
    } finally {
      if (listRequestGate.current.isCurrent(requestId)) setLoading(false)
    }
  }, [])

  function firstPage(overrides: Partial<MailQuery> = {}) {
    debouncedSearch.cancel()
    const options: LoadOptions = { ...queryRef.current, ...overrides, pageIndex: 0, pageToken: null }
    setPageLedger(createPageLedger(options.pageSize))
    setSelected(null); setMobileReading(false)
    void loadMessages(options)
  }

  const debouncedSearch = useMemo(() => createDebouncedTask((query: string) => firstPage({ query }), 500), [loadMessages])

  useEffect(() => {
    if (!email) return
    void loadMessages({ query: '', folder: 'inbox', field: 'all', period: 'any', after: '', before: '', category: 'primary', pageSize: 10, pageIndex: 0, pageToken: null })
  }, [email, loadMessages])

  useEffect(() => {
    if (!email || !search) return
    debouncedSearch.schedule(search)
    return () => debouncedSearch.cancel()
  }, [email, search, debouncedSearch])

  useEffect(() => () => {
    listAbort.current?.abort()
    listRequestGate.current.invalidate()
    debouncedSearch.dispose()
  }, [debouncedSearch])

  useEffect(() => {
    if (!email) return
    const controller = new AbortController()
    let active = true
    setCountsLoading(true)
    void fetch('/api/gmail/messages?counts=1', { cache: 'no-store', signal: controller.signal })
      .then(response => response.json())
      .then(data => { if (active && data.ok && data.counts) setFolderCounts(data.counts as FolderCounts) })
      .catch(() => { /* unavailable counts stay hidden */ })
      .finally(() => { if (active) setCountsLoading(false) })
    return () => { active = false; controller.abort() }
  }, [email])

  useEffect(() => {
    if (!success) return
    const timer = window.setTimeout(() => setSuccess(''), 4500)
    return () => window.clearTimeout(timer)
  }, [success])

  useEffect(() => {
    setShowNotice(true)
    if (notice !== 'connected') return
    const timer = window.setTimeout(() => setShowNotice(false), 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  function goToPage(pageIndex: number) {
    const target = getKnownPage(pageLedger, pageIndex)
    if (!target) return
    setPageLedger(target.ledger)
    setSelected(null); setMobileReading(false)
    void loadMessages({ ...queryRef.current, pageIndex, pageToken: target.pageToken })
  }

  function nextPage() {
    if (!pageLedger.nextPageToken) return
    const nextIndex = pageLedger.pageIndex + 1
    const pageToken = pageLedger.nextPageToken
    setPageLedger(current => ({ ...current, pageIndex: nextIndex, tokens: [...current.tokens.slice(0, nextIndex), pageToken] }))
    setSelected(null); setMobileReading(false)
    void loadMessages({ ...queryRef.current, pageIndex: nextIndex, pageToken })
  }

  function countLabel(item: Folder) {
    const count = folderCounts[item]
    if (!count || !Number.isFinite(count.value)) return null
    const description = count.kind === 'unread' ? `${count.value} não lidas` : `${count.estimated ? 'Total estimado' : 'Total'}: ${count.value}`
    return <span className={styles.folderCount} title={description} aria-label={description}>{count.value.toLocaleString('pt-BR')}{count.estimated ? '~' : ''}</span>
  }

  async function openMessage(id: string) {
    setError(''); setSelected(null)
    setMobileReading(true)
    setOpeningMessage(true)
    try {
      const response = await fetch(`/api/gmail/messages/${encodeURIComponent(id)}`, { cache: 'no-store' })
      const data = await response.json() as { ok?: boolean; error?: string; message?: MailDetail }
      if (!response.ok || !data.ok || !data.message) throw new Error(data.error || 'Não foi possível abrir esta mensagem.')
      setSelected(data.message)
    } catch (cause) { setMobileReading(false); setError(cause instanceof Error ? cause.message : 'Falha ao abrir e-mail.') }
    finally { setOpeningMessage(false) }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSending(true); setError(''); setSuccess('')
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    try {
      const payload = new FormData()
      for (const [key, value] of Object.entries({ to: String(form.get('to') ?? ''), subject: String(form.get('subject') ?? ''), text: body, signature, signatureLogo, quotedText: replyQuote, ...(replyDraft ? { threadId: replyDraft.threadId, inReplyTo: replyDraft.inReplyTo, references: replyDraft.references } : {}) })) payload.set(key, value)
      attachments.forEach(file => payload.append('attachments', file, file.name))
      const response = await fetch('/api/gmail/send', { method: 'POST', body: payload })
      const data = await response.json() as { ok?: boolean; error?: string; message?: string }
      if (!response.ok || !data.ok) throw new Error(data.error || 'Não foi possível enviar o e-mail.')
      setSuccess(data.message || 'E-mail enviado.'); setCompose(false); setReplyDraft(null); setReplyQuote(''); setBody(''); setAttachments([]); formElement.reset()
      if (folder === 'sent') firstPage({ folder: 'sent' })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao enviar e-mail.') }
    finally { setSending(false) }
  }

  async function disconnect() {
    if (!window.confirm(`Desconectar ${email} do CRM e revogar a autorização Gmail?`)) return
    setLoading(true); setError('')
    try {
      const response = await fetch('/api/gmail/disconnect', { method: 'POST' })
      const data = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || !data.ok) throw new Error(data.error || 'Não foi possível desconectar.')
      window.location.reload()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao desconectar.') }
    finally { setLoading(false) }
  }

  function startCompose() {
    setReplyDraft(null)
    setReplyQuote('')
    setBody('')
    setAttachments([])
    setCompose(true)
  }

  function beginGoogleConnect(event: MouseEvent<HTMLAnchorElement>) {
    if (connectPending) {
      event.preventDefault()
      return
    }
    setConnectPending(true)
  }

  function startReply() {
    if (!selected) return
    const recipient = selected.from.match(/<([^>]+)>/)?.[1] ?? selected.from.trim()
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
      setError('Não consegui identificar o endereço do remetente para responder. Use Escrever e-mail.')
      return
    }
    const subject = /^re:/i.test(selected.subject) ? selected.subject : `Re: ${selected.subject}`
    setReplyDraft({ to: recipient, subject, threadId: selected.threadId, inReplyTo: selected.rfcMessageId ?? '', references: [selected.references, selected.rfcMessageId].filter(Boolean).join(' ') })
    const quote = selected.body.split('\n').map(line => `> ${line}`).join('\n')
    setReplyQuote(`Em ${dateLabel(selected.date)}, ${selected.from} escreveu:\n${quote}`)
    setBody('')
    setAttachments([])
    setCompose(true)
  }

  function addAttachments(files: FileList | null) {
    if (!files?.length) return
    const next = [...attachments]
    let total = next.reduce((sum, file) => sum + file.size, 0)
    for (const file of Array.from(files)) {
      const validation = validateOutgoingAttachment(file)
      if (validation.error) { setError(validation.error); continue }
      if (next.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) continue
      if (total + file.size > MAX_GMAIL_UPLOAD_BYTES) { setError('Os anexos juntos devem ter no máximo 3 MiB.'); continue }
      total += file.size
      next.push(file)
    }
    setAttachments(next)
    if (attachmentInputRef.current) attachmentInputRef.current.value = ''
  }

  function insertAtCursor(text: string) {
    const field = bodyRef.current
    if (!field) { setBody(current => `${current}${text}`); return }
    const start = field.selectionStart
    const end = field.selectionEnd
    const next = `${body.slice(0, start)}${text}${body.slice(end)}`
    setBody(next)
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + text.length, start + text.length) })
  }

  function insertList(marker: '• ' | '1. ') {
    const field = bodyRef.current
    const start = field?.selectionStart ?? body.length
    const end = field?.selectionEnd ?? body.length
    const selectedText = body.slice(start, end)
    const lines = (selectedText || ' ').split('\n').map((line, index) => `${marker === '1. ' ? `${index + 1}. ` : marker}${line}`).join('\n')
    insertAtCursor(lines)
  }

  function saveSignature() {
    try {
      window.localStorage.setItem('nexo-gmail-signature', signature.trim())
      if (signatureLogo) window.localStorage.setItem('nexo-gmail-signature-logo', signatureLogo)
      else window.localStorage.removeItem('nexo-gmail-signature-logo')
    } catch { setError('Não foi possível salvar a assinatura neste navegador. Remova a imagem ou use um arquivo menor.'); return }
    setSignatureDraft(null); setSignatureLogoDraft(null); window.dispatchEvent(new Event(signatureStorageEvent)); setSignatureEditor(false); setSuccess('Assinatura e logomarca salvas neste navegador.')
  }

  async function loadSignatureLogo(file?: File) {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setError('Use uma logomarca PNG, JPG ou WebP.'); return }
    if (file.size > 5 * 1024 * 1024) { setError('A imagem da assinatura deve ter no máximo 5 MB.'); return }
    setLogoBusy(true); setError('')
    let source = ''
    try {
      source = URL.createObjectURL(file)
      const image = new Image()
      image.src = source
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('Não foi possível abrir essa imagem.')) })
      const cropHeight = Math.min(image.height, Math.max(1, image.width / 2.6))
      const cropY = Math.max(0, (image.height - cropHeight) / 2)
      const canvas = document.createElement('canvas')
      canvas.width = 650; canvas.height = Math.round(650 * cropHeight / image.width)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Não foi possível preparar a logomarca.')
      context.drawImage(image, 0, cropY, image.width, cropHeight, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/png')
      if (dataUrl.length > 450_000) throw new Error('A logomarca ficou muito grande. Use uma imagem menor ou mais otimizada.')
      setSignatureLogoDraft(dataUrl)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível preparar a logomarca.') }
    finally { if (source) URL.revokeObjectURL(source); setLogoBusy(false) }
  }

  const activeFolder = folders.find(item => item.id === folder)?.label ?? 'Caixa de entrada'

  return (
    <div className={`gmail-workspace ${styles.workspace}`}>
      {showNotice && noticeText[notice] && <p role="status" className={`msg-base ${styles.compactNotice} ${notice === 'connected' ? 'msg-success' : 'msg-warning'}`}>{noticeText[notice]}</p>}
      {!configured && <p role="alert" className="msg-base msg-warning">Configure as credenciais OAuth e a chave de criptografia do Gmail no servidor antes de conectar uma conta.</p>}
      {lookupState === 'schema-unavailable' && <p role="alert" className="msg-base msg-warning">A estrutura Gmail não foi encontrada ou está incompleta. Confirme a migration já aprovada antes de qualquer alteração no banco.</p>}
      {lookupState === 'lookup-failed' && <p role="alert" className="msg-base msg-danger">Não foi possível verificar a conexão Gmail da empresa atual. A conexão foi bloqueada por segurança; atualize a página ou solicite suporte.</p>}
      {lookupState === 'unauthorized' && <p role="alert" className="msg-base msg-danger">Acesso Gmail indisponível: é necessário um administrador autorizado e vinculado a uma empresa ativa.</p>}
      {error && <p role="alert" className="msg-base msg-danger">{error}</p>}
      {success && <p role="status" className={`msg-base ${styles.compactNotice} msg-success`}>{success}</p>}

      {!email ? (
        <section className={styles.connectPanel}>
          <div className={styles.connectIcon}><GmailIcon name="mail" className={styles.icon} /></div>
          <div className={styles.connectCopy}>
            <h2 className={styles.connectTitle}>Conectar uma conta Gmail</h2>
            <p className={styles.connectText}>A conexão usa a tela oficial do Google. O Nexo não recebe sua senha; os tokens ficam cifrados no servidor e limitados à empresa atual.</p>
            <p className={styles.connectText}>A autorização permite ler mensagens e enviar e-mails. Você pode revogá-la nesta tela ou nas configurações da sua Conta Google.</p>
          </div>
          <div className={styles.connectAction}>
            {connectState.kind === 'available' ? (
              <a href="/api/gmail/connect" onClick={beginGoogleConnect} aria-busy={connectPending} className={`${styles.primaryButton} ${styles.connectButton}`}>
                <GmailIcon name={connectPending ? 'refresh' : 'mail'} className={`${styles.icon} ${connectPending ? styles.spin : ''}`} />
                {connectPending ? 'Abrindo o Google…' : 'Conectar com Google'}
              </a>
            ) : (
              <button type="button" disabled aria-describedby="gmail-connect-reason" className={`${styles.primaryButton} ${styles.connectButton} ${styles.connectDisabled}`}>
                <GmailIcon name="mail" className={styles.icon} />Conectar com Google
              </button>
            )}
            {connectState.kind === 'blocked' && <p id="gmail-connect-reason" className={styles.connectReason} role="status">{connectState.reason}</p>}
          </div>
        </section>
      ) : (
        <>
          <section className={styles.accountHeader} aria-label="Conta Gmail conectada">
            <div className={styles.accountIdentity}>
              <div className={styles.accountIcon} aria-hidden="true">G</div>
              <div className={styles.accountText}>
                <p className={styles.eyebrow}>Conta conectada <span className={styles.connectedDot} aria-label="Conexão ativa" /></p>
                <p className={styles.accountEmail} title={email}>{email}</p>
                <span className={styles.accountNote}>Sincronização manual · conexão segura</span>
              </div>
            </div>
            <div className={styles.accountActions}>
              <button type="button" onClick={() => { firstPage(); void fetch('/api/gmail/messages?counts=1', { cache: 'no-store' }).then(response => response.json()).then(data => { if (data.ok) setFolderCounts(data.counts ?? {}) }).catch(() => {}) }} disabled={loading} aria-busy={loading} className={`${styles.secondaryButton} ${styles.refreshButton}`}>
                <GmailIcon name="refresh" className={`${styles.icon} ${loading ? styles.spin : ''}`} />{loading ? 'Atualizando…' : 'Atualizar'}
              </button>
              <button type="button" onClick={() => setSignatureEditor(value => !value)} className={`${styles.secondaryButton} ${styles.signatureButton}`}>
                <GmailIcon name="signature" className={styles.icon} />{signatureEditor ? 'Fechar assinatura' : 'Assinatura'}
              </button>
              <button type="button" onClick={() => void disconnect()} disabled={loading} className={styles.dangerButton}>
                <GmailIcon name="disconnect" className={styles.icon} />Desconectar
              </button>
            </div>
          </section>

          {signatureEditor && <section className={styles.signaturePanel} aria-labelledby="gmail-signature-title">
            <header className={styles.sectionHeader}>
              <div className={styles.sectionHeaderCopy}>
                <h2 id="gmail-signature-title" className={styles.sectionTitle}>Assinatura de e-mail</h2>
                <p className={styles.sectionHint}>Incluída automaticamente em novas mensagens e respostas. Salva somente neste navegador.</p>
              </div>
            </header>
            <div className={styles.signatureGrid}>
              <label className={styles.fieldLabel}>Dados da assinatura
                <textarea value={signature} onChange={event => setSignatureDraft(event.target.value)} rows={5} maxLength={2000} placeholder={'Seu nome\nCargo · Empresa\nWhatsApp: +55 00 00000-0000\nE-mail: voce@empresa.com.br'} className={styles.field} />
              </label>
              <div className={styles.fieldLabel}>
                <span>Logomarca</span>
                <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void loadSignatureLogo(event.target.files?.[0]); event.currentTarget.value = '' }} className="sr-only" />
                <div className={styles.signatureLogoControls}>
                  <button type="button" disabled={logoBusy} onClick={() => logoInputRef.current?.click()} className={styles.secondaryButton}>{logoBusy ? 'Preparando imagem…' : signatureLogo ? 'Trocar logomarca' : 'Escolher logomarca'}</button>
                  {signatureLogo && <button type="button" onClick={() => setSignatureLogoDraft('')} className={styles.secondaryButton}>Remover logo</button>}
                </div>
                <span className={styles.helperText}>PNG, JPG ou WebP; até 5 MB. A imagem é otimizada e anexada dentro do e-mail, sem URL pública.</span>
              </div>
            </div>
            <div className="mt-4 grid gap-2"><h3 className={styles.sectionTitle}>Prévia da assinatura</h3><SignaturePreview signature={signature} logo={signatureLogo} /></div>
            <div className={styles.signatureFooter}>
              <div className={styles.buttonGroup}>
                <button type="button" onClick={saveSignature} className={styles.primaryButton}>Salvar assinatura</button>
                <button type="button" onClick={() => { setSignatureDraft(''); setSignatureLogoDraft(''); try { window.localStorage.removeItem('nexo-gmail-signature'); window.localStorage.removeItem('nexo-gmail-signature-logo') } catch { /* no-op */ } window.dispatchEvent(new Event(signatureStorageEvent)) }} className={styles.secondaryButton}>Remover assinatura</button>
              </div>
              <span className={styles.counter}>{signature.length}/2.000 caracteres</span>
            </div>
          </section>}

          {compose && <section className={styles.composePanel} aria-labelledby="gmail-compose-title">
            <header className={styles.composeHeader}>
              <div className={styles.composeHeaderCopy}>
                <p className={styles.eyebrow}>{replyDraft ? 'Resposta' : 'Nova mensagem'}</p>
                <h2 id="gmail-compose-title" className={styles.sectionTitle}>{replyDraft ? 'Responder e-mail' : 'Escrever e-mail'}</h2>
              </div>
              <span className={styles.recipientPill}>Enviado por {email}</span>
            </header>
            <form onSubmit={send} className={styles.composeForm}>
              <div className={styles.fieldGrid}>
                <label className={styles.fieldLabel}>Para
                  <input name="to" type="email" required maxLength={254} defaultValue={replyDraft?.to ?? ''} placeholder="nome@empresa.com.br" className={styles.field} />
                </label>
                <label className={styles.fieldLabel}>Assunto
                  <input name="subject" required maxLength={998} defaultValue={replyDraft?.subject ?? ''} placeholder="Assunto da mensagem" className={styles.field} />
                </label>
              </div>
              <div className={styles.editor}>
                <div className={styles.attachmentPicker}>
                  <input ref={attachmentInputRef} type="file" multiple accept=".pdf,.xml,.zip,.xls,.xlsx,.csv,.doc,.docx,.png,.jpg,.jpeg,.gif,.webp" onChange={event => addAttachments(event.currentTarget.files)} className={styles.srOnly} aria-label="Selecionar anexos" />
                  <button type="button" onClick={() => attachmentInputRef.current?.click()} disabled={sending} className={styles.toolButton}><GmailIcon name="attachment" className={styles.icon} /> Anexar arquivos</button>
                  {attachments.length > 0 && <ul className={styles.attachmentList} aria-label={`${attachments.length} anexos selecionados`}>
                    {attachments.map((file, index) => <li className={styles.attachmentItem} key={`${file.name}-${file.lastModified}-${index}`}><span><strong>{file.name}</strong><small>{formatAttachmentBytes(file.size)}</small></span><button type="button" disabled={sending} aria-label={`Remover ${file.name}`} onClick={() => setAttachments(current => current.filter((_, itemIndex) => itemIndex !== index))}>Remover</button></li>)}
                  </ul>}
                  <span className={styles.helperText}>{attachments.length} arquivo(s) · limite combinado de 3 MiB</span>
                </div>
                <div className={styles.editorTools} aria-label="Ferramentas de formatação">
                  <span className={styles.eyebrow}>Inserir</span>
                  <button type="button" onClick={() => insertList('• ')} className={styles.toolButton} title="Inserir lista com marcadores">• Lista</button>
                  <button type="button" onClick={() => insertList('1. ')} className={styles.toolButton} title="Inserir lista numerada">1. Lista numerada</button>
                  <button type="button" onClick={() => insertAtCursor('\n────────────\n')} className={styles.toolButton}>Divisor</button>
                </div>
                <label className="sr-only" htmlFor="gmail-message-body">Mensagem</label>
                <textarea ref={bodyRef} id="gmail-message-body" value={body} onChange={event => setBody(event.target.value)} required maxLength={100000} rows={12} placeholder="Escreva sua mensagem…" className={styles.bodyField} />
                {(signature || signatureLogo) && <div className={styles.signatureAutoPreview}><p className={`mb-3 ${styles.helperText}`}>Prévia da assinatura automática</p><SignaturePreview signature={signature} logo={signatureLogo} /></div>}
              </div>
              <div className={styles.composeFooter}>
                <p className={styles.helperText}>Texto simples com suporte a listas. O envio acontece somente quando você clicar em enviar.</p>
                <div className={styles.composeActions}>
                  <span className={styles.counter}>{body.length.toLocaleString('pt-BR')}/100.000</span>
                <button type="submit" disabled={sending || !body.trim()} aria-busy={sending} className={`${styles.primaryButton} ${styles.sendButton}`}>{sending ? 'Enviando…' : 'Enviar e-mail'}</button>
                </div>
              </div>
            </form>
          </section>}

          <section className={styles.mailPanel} aria-label="Central de e-mails">
            <aside className={styles.folderSidebar}>
              <button type="button" onClick={() => compose ? (setCompose(false), setReplyDraft(null), setBody(''), setAttachments([])) : startCompose()} className={`${styles.primaryButton} ${styles.composeButton}`}>
                <GmailIcon name="compose" className={styles.icon} />{compose ? 'Fechar editor' : 'Escrever e-mail'}
              </button>
              <p className={styles.folderHeading}>Pastas</p>
              <nav className={styles.folderNav} aria-label="Pastas e marcadores do Gmail">
                {folders.map(item => <button type="button" aria-current={folder === item.id ? 'page' : undefined} key={item.id} onClick={() => { setFolder(item.id); firstPage({ folder: item.id }) }} className={`${styles.folderTab} ${styles[`folderTab${item.id}`]} ${folder === item.id ? styles.folderTabActive : ''}`}><GmailIcon name={item.icon} className={`${styles.folderIcon} ${styles[`folderIcon${item.id}`]}`} /><span className={styles.folderLabel}>{item.label}</span>{countLabel(item.id)}</button>)}
              </nav>
            </aside>
            <div className={styles.mailContent}>
              <div className={styles.mailToolbar}>
                <form className={styles.searchForm} onSubmit={event => { event.preventDefault(); firstPage({ query: search }) }}>
                  <div className={styles.searchRow}>
                    <label className={styles.searchLabel}><span className={styles.srOnly}>Pesquisar em {activeFolder.toLowerCase()}</span>
                      <span className={styles.searchInputWrap}><GmailIcon name="search" className={`${styles.icon} ${styles.searchIcon}`} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder={`Pesquisar em ${activeFolder.toLowerCase()}`} className={styles.searchInput} /></span>
                    </label>
                    {search && <button type="button" className={styles.clearSearch} aria-label="Limpar pesquisa" title="Limpar pesquisa" onClick={() => { setSearch(''); firstPage({ query: '' }) }}><GmailIcon name="clear" className={styles.icon} /></button>}
                    <button type="submit" disabled={loading} className={`${styles.secondaryButton} ${styles.refreshButton}`}>Buscar</button>
                    <span role="status" aria-live="polite" className={styles.loadingHint}>{loading ? <><GmailIcon name="refresh" className={`${styles.icon} ${styles.spin}`} /> Consultando</> : countsLoading ? 'Atualizando pastas' : ''}</span>
                  </div>
                  <div className={styles.searchFilters} aria-label="Filtros da pesquisa">
                    <label className={styles.compactFilter}>Em <select value={searchField} onChange={event => { const value = event.target.value as SearchField; setSearchField(value); firstPage({ field: value }) }}>
                      <option value="all">Todos</option><option value="from">Remetente</option><option value="to">Destinatário</option><option value="subject">Assunto</option><option value="attachments">Com anexos</option>
                    </select></label>
                    <label className={styles.compactFilter}>Período <select value={searchPeriod} onChange={event => { const value = event.target.value as SearchPeriod; setSearchPeriod(value); if (value !== 'custom') firstPage({ period: value }) }}>
                      <option value="any">Qualquer data</option><option value="7d">Últimos 7 dias</option><option value="30d">Últimos 30 dias</option><option value="90d">Últimos 90 dias</option><option value="custom">Personalizado</option>
                    </select></label>
                    {searchPeriod === 'custom' && <div className={styles.customDateFilter}><label>De <input type="date" value={customAfter} onChange={event => setCustomAfter(event.target.value)} /></label><label>Até <input type="date" value={customBefore} onChange={event => setCustomBefore(event.target.value)} /></label><button type="button" disabled={!customAfter || !customBefore || loading} className={`${styles.secondaryButton} ${styles.refreshButton}`} onClick={() => firstPage({ period: 'custom', after: customAfter, before: customBefore })}>Aplicar</button></div>}
                  </div>
                </form>
                {folder === 'inbox' && <nav className={styles.categoryNav} aria-label="Categorias do Gmail">
                  {categories.map(item => <button key={item.id} type="button" aria-pressed={category === item.id} onClick={() => { setCategory(item.id); firstPage({ category: item.id }) }} className={`${styles.categoryTab} ${category === item.id ? styles.categoryTabActive : ''}`}>{item.label}</button>)}
                </nav>}
              </div>
              <div className={`${styles.mailLayout} ${mobileReading ? styles.mobileReading : ''}`} aria-busy={loading || openingMessage}>
                <div className={styles.messageList} aria-label="Mensagens">
                  <div className={styles.messageRows}>
                    {!messages.length ? <div className={styles.emptyState}>{loading ? <span className={`${styles.emptyIcon} ${styles.spin}`}><GmailIcon name="refresh" className={styles.icon} /></span> : <span className={styles.emptyIcon}><GmailIcon name="mail" className={styles.icon} /></span>}<p className={styles.emptyTitle}>{loading ? 'Carregando mensagens…' : 'Nenhuma mensagem encontrada'}</p><p className={styles.emptyText}>{loading ? 'Consultando a pesquisa no Gmail.' : `Tente outra busca ou atualize ${activeFolder.toLowerCase()}.`}</p></div> : messages.map(message => {
                      const contact = folder === 'sent' ? message.to : message.from
                      const avatarClass = styles[`avatar${getAvatarColor(getAvatarContact(message, folder))}`]
                      return <button type="button" key={message.id} onClick={() => void openMessage(message.id)} aria-pressed={selected?.id === message.id} className={`${styles.messageRow} ${selected?.id === message.id ? styles.messageRowSelected : ''}`}>
                        <span className={`${styles.senderAvatar} ${avatarClass}`} aria-hidden="true">{senderInitials(contact)}</span>
                        <span className={styles.messageContent}><span className={styles.messageSenderLine}><span className={styles.messageSender} title={contact}>{senderName(contact)}</span><span className={styles.messageDate}>{dateCompact(message.date)}</span></span>
                          <span className={styles.messageSubjectLine}><span className={styles.messageSubject} title={message.subject}>{message.subject || '(Sem assunto)'}</span>{message.hasAttachments && <span className={styles.attachmentIndicator} aria-label="Contém anexos" title="Contém anexos"><GmailIcon name="attachment" className={styles.icon} /></span>}</span>
                          <span className={styles.messageSnippet}>{message.snippet}</span></span>
                      </button>
                    })}
                  </div>
                  <footer className={styles.pageFooter}>
                    <span className={styles.pageRange}>{messages.length ? `${(pageLedger.pageIndex * pageLedger.pageSize) + 1}–${(pageLedger.pageIndex * pageLedger.pageSize) + messages.length}` : '0'}{pageLedger.totalEstimate !== null && ` de ~${pageLedger.totalEstimate}`}</span>
                    <label className={styles.pageSize}>Por página <select value={pageLedger.pageSize} onChange={event => { const size = Number(event.target.value); setPageLedger(createPageLedger(size)); firstPage({ pageSize: size }) }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label>
                    <div className={styles.pageControls} aria-label="Paginação das mensagens">
                      <button type="button" aria-label="Primeira página" title="Primeira página" disabled={pageLedger.pageIndex === 0 || loading} onClick={() => goToPage(0)}>«</button>
                      <button type="button" aria-label="Página anterior" title="Página anterior" disabled={pageLedger.pageIndex === 0 || loading} onClick={() => goToPage(pageLedger.pageIndex - 1)}>‹</button>
                      {pageLedger.tokens.map((_, index) => <button type="button" key={index} aria-current={pageLedger.pageIndex === index ? 'page' : undefined} disabled={loading} onClick={() => goToPage(index)}>{index + 1}</button>)}
                      <button type="button" aria-label="Próxima página" title="Próxima página" disabled={!pageLedger.nextPageToken || loading} onClick={nextPage}>›</button>
                    </div>
                  </footer>
                </div>
                <article className={styles.readingPane} aria-live="polite">
                  {selected ? <div className={styles.messageReader}>
                    <header className={styles.readingHeader}>
                      <button type="button" className={styles.backToList} onClick={() => setMobileReading(false)}>← Voltar à lista</button>
                      <div className={styles.readingTitleLine}><h2 className={styles.readingSubject}>{selected.subject || '(Sem assunto)'}</h2><button type="button" onClick={startReply} className={`${styles.secondaryButton} ${styles.replyButton}`}><GmailIcon name="reply" className={styles.icon} />Responder</button></div>
                      <div className={styles.messageMeta}><div className={`${styles.readerSenderAvatar} ${styles[`avatar${getAvatarColor(getAvatarContact(selected, folder))}`]}`} aria-hidden="true">{senderInitials(folder === 'sent' ? selected.to : selected.from)}</div><div className={styles.readerDetails}><p className={styles.readerSender}>{senderName(folder === 'sent' ? selected.to : selected.from)}</p><p><strong>De:</strong> {selected.from}</p><p><strong>Para:</strong> {selected.to}</p></div><time className={styles.readerDate} dateTime={selected.date}>{dateLabel(selected.date)}</time></div>
                    </header>
                    {!openingMessage && selected.attachments.length > 0 && <section className={styles.receivedAttachments} aria-label={`${selected.attachments.length} anexos recebidos`}><h3>Anexos ({selected.attachments.length})</h3><ul className={styles.attachmentList}>{selected.attachments.map(file => { const href = `/api/gmail/messages/${encodeURIComponent(selected.id)}/attachments/${encodeURIComponent(file.attachmentId)}`; return <li className={styles.attachmentItem} key={file.attachmentId}><span className={styles.attachmentFileIcon} aria-hidden="true">{file.extension.toUpperCase().slice(0, 4) || 'FILE'}</span><span className={styles.attachmentFileMeta}><strong title={file.filename}>{file.filename}</strong><small>{file.extension.toUpperCase() || file.mimeType} · {formatAttachmentBytes(file.size ?? -1)}</small></span><span className={styles.attachmentFileActions}>{file.previewable && <a href={`${href}?view=1`} target="_blank" rel="noopener noreferrer" className={styles.attachmentAction}>Visualizar</a>}<a href={href} className={styles.attachmentAction} download={file.filename}>Baixar</a></span></li> })}</ul></section>}
                    {openingMessage ? <div className={styles.emptyState} role="status"><span className={`${styles.emptyIcon} ${styles.spin}`}><GmailIcon name="refresh" className={styles.icon} /></span><p className={styles.emptyTitle}>Abrindo mensagem…</p></div> : <pre className={styles.messageBody}>{selected.body || '(A mensagem não contém texto simples exibível.)'}</pre>}
                  </div> : openingMessage ? <div className={styles.emptyState} role="status"><span className={`${styles.emptyIcon} ${styles.spin}`}><GmailIcon name="refresh" className={styles.icon} /></span><p className={styles.emptyTitle}>Abrindo mensagem…</p></div> : <div className={styles.emptyState}><span className={styles.emptyIcon}><GmailIcon name="mail" className={styles.icon} /></span><p className={styles.emptyTitle}>Selecione um e-mail</p><p className={styles.emptyText}>O conteúdo da mensagem aparecerá aqui.</p></div>}
                </article>
              </div>
            </div>
          </section>
          <p className={styles.helperText}>Nesta versão, a consulta é manual; ainda não há sincronização em segundo plano nem associação automática ao histórico de clientes.</p>
        </>
      )}
    </div>
  )
}
