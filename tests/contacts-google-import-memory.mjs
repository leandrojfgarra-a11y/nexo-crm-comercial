import { normalizeGooglePerson } from '../lib/contacts/google-people.mjs'

const volumes = [100, 1_000, 5_000, 8_880, 10_000]
const pageSize = 500
const baseline = process.memoryUsage()
let peakRss = baseline.rss
let peakHeap = baseline.heapUsed

for (const volume of volumes) {
  for (let offset = 0; offset < volume; offset += pageSize) {
    const end = Math.min(volume, offset + pageSize)
    const apiPage = Array.from({ length: end - offset }, (_, index) => {
      const id = offset + index + 1
      return {
        resourceName: `people/synthetic-${volume}-${id}`,
        names: id % 31 === 0 ? [] : [{ displayName: `Synthetic ${id}` }],
        emailAddresses: [{ value: `synthetic-${volume}-${id}@example.invalid` }],
        phoneNumbers: id % 2 ? [{ value: `+1 555 ${String(id).padStart(7, '0')}` }] : [],
        metadata: { sources: [{ updateTime: '2026-01-01T00:00:00Z' }] },
      }
    })
    const serialized = JSON.stringify({ connections: apiPage, nextPageToken: end < volume ? 'synthetic-cursor' : undefined })
    const parsed = JSON.parse(serialized)
    const normalized = parsed.connections.map(normalizeGooglePerson).filter(Boolean)
    if (normalized.length !== end - offset) throw new Error(`Synthetic page mismatch for ${volume}`)
    peakRss = Math.max(peakRss, process.memoryUsage().rss)
    peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed)
  }
}

console.log(JSON.stringify({
  syntheticVolumes: volumes,
  pageSize,
  baselineRssBytes: baseline.rss,
  baselineHeapBytes: baseline.heapUsed,
  peakObservedRssBytes: peakRss,
  peakObservedHeapBytes: peakHeap,
  note: 'One 500-person page was retained at a time; Node process measurement, not Vercel runtime.'
}))
