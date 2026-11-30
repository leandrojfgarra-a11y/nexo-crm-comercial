const DEFAULT_CACHE_LIMIT = 120

export function createGmailSessionCache({ now = Date.now, maxEntries = DEFAULT_CACHE_LIMIT } = {}) {
  const values = new Map()
  return {
    get(key) {
      const entry = values.get(key)
      if (!entry) return null
      if (entry.expiresAt <= now()) { values.delete(key); return null }
      values.delete(key)
      values.set(key, entry)
      return entry.value
    },
    set(key, value, ttlMs) {
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) return
      values.delete(key)
      values.set(key, { value, expiresAt: now() + ttlMs })
      while (values.size > maxEntries) values.delete(values.keys().next().value)
    },
    delete(key) { return values.delete(key) },
    clear() { values.clear() },
    get size() { return values.size },
  }
}

export function gmailPageCacheKey(scope, options) {
  return JSON.stringify([
    scope,
    options.folder,
    options.category,
    options.query.trim(),
    options.field,
    options.period,
    options.after,
    options.before,
    options.pageSize,
    options.pageToken ?? null,
  ])
}

export function gmailMessageCacheKey(scope, messageId) {
  return JSON.stringify([scope, messageId])
}
