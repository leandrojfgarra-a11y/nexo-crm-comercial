const boundaryPattern = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i

export function buildGmailBatchBody(requests, boundary) {
  if (!Array.isArray(requests) || requests.length < 1 || requests.length > 50) throw new RangeError('Gmail batch size must be between 1 and 50.')
  if (!/^[A-Za-z0-9_-]{1,70}$/.test(boundary)) throw new TypeError('Invalid Gmail batch boundary.')
  const parts = requests.map(({ id, path }) => {
    const requestId = String(id)
    const requestPath = String(path)
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestId) || !requestPath.startsWith('/gmail/v1/users/me/') || /[\r\n]/.test(requestPath)) {
      throw new TypeError('Invalid Gmail batch subrequest.')
    }
    return `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <${requestId}>\r\n\r\nGET ${requestPath} HTTP/1.1\r\n\r\n`
  })
  return `${parts.join('')}--${boundary}--\r\n`
}

function splitHeadersAndBody(value) {
  const match = /\r?\n\r?\n/.exec(value)
  if (!match) return null
  return { headers: value.slice(0, match.index), body: value.slice(match.index + match[0].length) }
}

function headerValue(headers, name) {
  const line = headers.split(/\r?\n/).find(item => item.slice(0, item.indexOf(':')).trim().toLowerCase() === name.toLowerCase())
  return line ? line.slice(line.indexOf(':') + 1).trim() : ''
}

export function parseGmailBatchResponse(contentType, body, expectedIds) {
  const boundary = String(contentType || '').match(boundaryPattern)?.slice(1).find(Boolean)
  if (!boundary || !/^[A-Za-z0-9_'()+,./:=?-]{1,200}$/.test(boundary)) throw new Error('Invalid Gmail batch response.')
  const expected = new Set(expectedIds.map(String))
  const results = new Map()
  const delimiter = `--${boundary}`
  for (const rawPart of String(body).split(delimiter).slice(1)) {
    if (/^--\s*$/.test(rawPart.trim())) break
    const part = rawPart.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
    if (!part) continue
    const outer = splitHeadersAndBody(part)
    if (!outer) throw new Error('Invalid Gmail batch response.')
    const contentId = headerValue(outer.headers, 'Content-ID').replace(/^<|>$/g, '')
    const id = contentId.replace(/^response-/, '')
    if (!expected.has(id) || results.has(id)) throw new Error('Invalid Gmail batch response.')
    const nested = splitHeadersAndBody(outer.body)
    if (!nested) throw new Error('Invalid Gmail batch response.')
    const status = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/.exec(nested.headers)?.[1]
    if (!status) throw new Error('Invalid Gmail batch response.')
    let data = null
    if (nested.body.trim()) {
      try { data = JSON.parse(nested.body.trim()) } catch { throw new Error('Invalid Gmail batch response.') }
    }
    results.set(id, { status: Number(status), data })
  }
  if (results.size !== expected.size) throw new Error('Incomplete Gmail batch response.')
  return expectedIds.map(id => results.get(String(id)))
}
