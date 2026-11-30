export function getForwardSubject(subject = '') {
  const value = String(subject || '').trim() || '(Sem assunto)'
  return /^fwd:/i.test(value) ? value : `Fwd: ${value}`
}

export function buildForwardedQuote({ from = '', to = '', date = '', subject = '', body = '' } = {}) {
  const header = [
    '---------- Mensagem encaminhada ----------',
    `De: ${String(from).slice(0, 1000)}`,
    `Para: ${String(to).slice(0, 1000)}`,
    `Data: ${String(date).slice(0, 200)}`,
    `Assunto: ${String(subject).slice(0, 998)}`,
    '',
  ].join('\n')
  const available = Math.max(0, 49_000 - header.length)
  const original = String(body || '')
  const clipped = original.length > available
  return `${header}${original.slice(0, available)}${clipped ? '\n\n[Conteúdo original limitado a 49.000 caracteres.]' : ''}`
}
