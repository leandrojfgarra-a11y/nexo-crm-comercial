export const CUSTOMER_PAGE_SIZE = 25
export const CUSTOMER_PAGE_SIZES = [10, 25, 50, 100] as const

export async function collectPagedRows<T>(fetchPage: (from: number, to: number) => Promise<T[]>, pageSize = 500) {
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const page = await fetchPage(from, from + pageSize - 1)
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
}

export type CustomerProductScope = {
  companyId: string
  productId: string
}

/** Reusable tenant-scoped product filter for customer-rooted PostgREST queries. */
export function getCustomerProductScope(companyId: string, productId: string): CustomerProductScope | null {
  return productId ? { companyId, productId } : null
}

type CustomerFilterQuery = {
  eq: (column: string, value: string) => CustomerFilterQuery
  or: (filters: string, options: { referencedTable: string }) => CustomerFilterQuery
}

export function applyCustomerProductFilter<Query>(query: Query, scope: CustomerProductScope | null): Query {
  if (!scope) return query
  const filterableQuery = query as unknown as CustomerFilterQuery
  return filterableQuery
    .eq('customer_products.company_id', scope.companyId)
    .eq('customer_products.product_id', scope.productId) as unknown as Query
}

export type CustomerListFilters = {
  companyId: string
  status: string
  searchFilter: string | null
  productScope: CustomerProductScope | null
}

/** Apply identical tenant and user filters to count, page, and future report queries. */
export function applyCustomerListFilters<Query>(query: Query, filters: CustomerListFilters): Query {
  const filterableQuery = query as unknown as CustomerFilterQuery
  let filteredQuery = filterableQuery.eq('company_id', filters.companyId)
  if (filters.status !== 'all') filteredQuery = filteredQuery.eq('status', filters.status)
  if (filters.searchFilter) filteredQuery = filteredQuery.or(filters.searchFilter, { referencedTable: 'people' })
  return applyCustomerProductFilter(filteredQuery, filters.productScope) as unknown as Query
}

export function customerPageHref(page: number, filters: { term: string; status: string; productCode: string; pageSize?: number }) {
  const params = new URLSearchParams()
  if (filters.term) params.set('q', filters.term)
  if (filters.status !== 'all') params.set('status', filters.status)
  if (filters.productCode) params.set('product', filters.productCode)
  if (filters.pageSize && filters.pageSize !== CUSTOMER_PAGE_SIZE) params.set('page_size', String(filters.pageSize))
  params.set('page', String(page))
  return `/clientes?${params.toString()}`
}

export function parseCustomerPage(value?: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw || !/^\d+$/.test(raw)) return 1
  const page = Number(raw)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

export function parseCustomerPageSize(value?: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value
  const parsed = raw && /^\d+$/.test(raw) ? Number(raw) : CUSTOMER_PAGE_SIZE
  return CUSTOMER_PAGE_SIZES.includes(parsed as typeof CUSTOMER_PAGE_SIZES[number]) ? parsed : CUSTOMER_PAGE_SIZE
}

export function getCustomerPageNumbers(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  const pages = new Set<number>([1, totalPages])
  for (let page = Math.max(1, currentPage - 2); page <= Math.min(totalPages, currentPage + 2); page += 1) pages.add(page)
  const sorted = [...pages].sort((a, b) => a - b)
  const output: Array<number | 'ellipsis'> = []
  for (const page of sorted) {
    const previous = output[output.length - 1]
    if (typeof previous === 'number' && page - previous > 1) output.push('ellipsis')
    output.push(page)
  }
  return output
}

export function getCustomerPagination(requestedPage: number, totalCount: number, pageSize = CUSTOMER_PAGE_SIZE) {
  const validPageSize = CUSTOMER_PAGE_SIZES.includes(pageSize as typeof CUSTOMER_PAGE_SIZES[number]) ? pageSize : CUSTOMER_PAGE_SIZE
  const totalPages = Math.max(1, Math.ceil(totalCount / validPageSize))
  const page = Math.min(Math.max(1, requestedPage), totalPages)
  const from = (page - 1) * validPageSize
  return {
    page,
    pageSize: validPageSize,
    totalCount,
    totalPages,
    from,
    to: from + validPageSize - 1,
    firstRecord: totalCount === 0 ? 0 : from + 1,
    lastRecord: Math.min(from + validPageSize, totalCount),
  }
}
