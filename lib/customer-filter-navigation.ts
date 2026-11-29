export const CUSTOMER_FILTER_DEBOUNCE_MS = 350

export type CustomerFilterState = {
  searchTerm: string
  status: 'all' | 'active' | 'inactive'
  productCode: string
  pageSize?: number
}

/** URL-safe, semantics-preserving cleanup; LIKE wildcards are handled server-side. */
export function normalizeCustomerFilterUrlTerm(value: string) {
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 80)
}

export function customerFilterStateKey(filters: CustomerFilterState) {
  return JSON.stringify([
    normalizeCustomerFilterUrlTerm(filters.searchTerm),
    filters.status,
    filters.productCode,
    filters.pageSize ?? 25,
  ])
}

/** Filter changes intentionally discard `page` and navigate back to page one. */
export function customerFiltersHref(filters: CustomerFilterState) {
  const params = new URLSearchParams()
  const searchTerm = normalizeCustomerFilterUrlTerm(filters.searchTerm)
  if (searchTerm) params.set('q', searchTerm)
  if (filters.status !== 'all') params.set('status', filters.status)
  if (filters.productCode) params.set('product', filters.productCode)
  if (filters.pageSize && filters.pageSize !== 25) params.set('page_size', String(filters.pageSize))
  const query = params.toString()
  return query ? `/clientes?${query}` : '/clientes'
}

export class CustomerFilterDebouncer {
  private timer: ReturnType<typeof setTimeout> | null = null
  private lastIssuedHref: string | null = null
  private readonly issuedHrefs = new Set<string>()
  private readonly navigate: (href: string) => void
  private readonly delayMs: number

  constructor(
    navigate: (href: string) => void,
    delayMs = CUSTOMER_FILTER_DEBOUNCE_MS,
  ) {
    this.navigate = navigate
    this.delayMs = delayMs
  }

  schedule(href: string) {
    this.cancelTimer()
    if (href === this.lastIssuedHref) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.issue(href)
    }, this.delayMs)
  }

  flush(href: string) {
    this.cancelTimer()
    this.issue(href)
  }

  /** Called when the URL changes independently (e.g. browser Back/Forward). */
  reset() {
    this.cancelTimer()
    this.lastIssuedHref = null
    this.issuedHrefs.clear()
  }

  /** Acknowledge a route update caused by this instance. */
  acknowledge(href: string) {
    if (!this.issuedHrefs.delete(href)) return false
    this.cancelTimer()
    if (href === this.lastIssuedHref) this.lastIssuedHref = null
    return true
  }

  cancel() {
    this.cancelTimer()
  }

  private issue(href: string) {
    if (href === this.lastIssuedHref) return
    this.lastIssuedHref = href
    this.issuedHrefs.add(href)
    this.navigate(href)
  }

  private cancelTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
