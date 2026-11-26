export const ACCOUNTANT_PAGE_SIZE: number
export function parseAccountantPage(value?: string | string[]): number
export function getAccountantPagination(requestedPage: number, totalCount: number): {
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
  from: number
  to: number
  firstRecord: number
  lastRecord: number
}
export function summarizeAccountantRelationships(
  rows: Array<{ relationship_type?: string | null }>,
  relationshipReady: boolean,
): { all: number; lead: number; partner: number; unclassified: number }
