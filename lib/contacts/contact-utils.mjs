export const CONTACT_PAGE_SIZES = Object.freeze([10, 25, 50, 100])

export function normalizeContactEmail(value) {
  return String(value ?? '').trim().toLocaleLowerCase('pt-BR')
}

export function normalizeContactPhone(value) {
  return String(value ?? '').replace(/\D/g, '')
}

export function resolveContactCategoryId(currentId, categories = []) {
  const available = Array.isArray(categories) ? categories : []
  if (currentId && available.some(category => category?.id === currentId)) return currentId
  return available[0]?.id ?? ''
}

export function validateContactMethods(methods = []) {
  if (!Array.isArray(methods) || methods.length > 40) return { ok: false, message: 'Limite de canais excedido.' }
  for (const method of methods) {
    const value = String(method?.value ?? '').trim()
    if (!value) continue
    if (method.kind === 'email') {
      if (value.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) return { ok: false, message: 'Confira os endereços de e-mail informados.' }
      if (method.whatsapp) return { ok: false, message: 'WhatsApp só pode ser marcado em um telefone.' }
    } else if (method.kind === 'phone') {
      const count = normalizeContactPhone(value).length
      if (count < 7 || count > 15) return { ok: false, message: 'Confira os telefones informados.' }
    } else return { ok: false, message: 'Tipo de canal inválido.' }
  }
  return { ok: true, message: '' }
}

export function normalizeContactPage(value, size) {
  const pageSize = CONTACT_PAGE_SIZES.includes(Number(size)) ? Number(size) : 25
  const page = Math.max(1, Number.parseInt(String(value ?? 1), 10) || 1)
  return { page, size: pageSize, from: (page - 1) * pageSize, to: page * pageSize - 1 }
}

export function canSeeContact(contact, viewer) {
  if (!contact || !viewer || contact.companyId !== viewer.companyId || viewer.isAdmin !== true) return false
  return contact.visibility === 'company' || contact.createdBy === viewer.userId
}

export function dedupeContactEmails(methods = []) {
  const seen = new Set()
  return methods.filter(method => {
    if (method?.kind !== 'email' || !method.value) return false
    const email = normalizeContactEmail(method.value)
    if (!email || seen.has(email)) return false
    seen.add(email)
    return true
  })
}
