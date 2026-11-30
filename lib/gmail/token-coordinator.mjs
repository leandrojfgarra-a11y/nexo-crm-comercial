export function createGmailTokenCoordinator({ now = Date.now, skewMs = 60_000, maxEntries = 256 } = {}) {
  const cache = new Map()
  const flights = new Map()
  const keyEpochs = new Map()
  let globalEpoch = 0

  function epochFor(key) { return `${globalEpoch}:${keyEpochs.get(key) ?? 0}` }

  function prune() {
    const threshold = now() + skewMs
    for (const [key, value] of cache) if (value.expiresAt <= threshold) cache.delete(key)
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
  }

  async function get({ key, expiresAt, readCurrentToken, renew }) {
    const timestamp = now()
    const cached = cache.get(key)
    if (cached && cached.expiresAt > timestamp + skewMs) return cached
    if (cached) cache.delete(key)
    if (Number.isFinite(expiresAt) && expiresAt > timestamp + skewMs) {
      return { token: await readCurrentToken(), expiresAt }
    }

    const epoch = epochFor(key)
    const inFlight = flights.get(key)
    if (inFlight?.epoch === epoch) return inFlight.promise

    const renewal = Promise.resolve().then(renew).then(value => {
      if (!value?.token || !Number.isFinite(value.expiresAt)) throw new Error('Invalid Gmail token renewal result.')
      if (epochFor(key) === epoch && value.expiresAt > now() + skewMs) {
        cache.delete(key)
        cache.set(key, value)
        prune()
      }
      return value
    }).finally(() => {
      if (flights.get(key)?.promise === renewal) flights.delete(key)
    })
    flights.set(key, { epoch, promise: renewal })
    return renewal
  }

  return {
    get,
    invalidate(key) {
      if (!key) { globalEpoch += 1; cache.clear(); flights.clear(); keyEpochs.clear(); return }
      cache.delete(key)
      keyEpochs.set(key, (keyEpochs.get(key) ?? 0) + 1)
      flights.delete(key)
    },
    clear() { globalEpoch += 1; cache.clear(); flights.clear(); keyEpochs.clear() },
    get size() { return cache.size },
  }
}
