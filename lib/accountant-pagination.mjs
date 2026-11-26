export const ACCOUNTANT_PAGE_SIZE = 50

export function parseAccountantPage(value) {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw || !/^\d+$/.test(raw)) return 1
  const page = Number(raw)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

export function getAccountantPagination(requestedPage, totalCount) {
  const totalPages = Math.max(1, Math.ceil(totalCount / ACCOUNTANT_PAGE_SIZE))
  const page = Math.min(Math.max(1, requestedPage), totalPages)
  const from = (page - 1) * ACCOUNTANT_PAGE_SIZE
  return {
    page,
    pageSize: ACCOUNTANT_PAGE_SIZE,
    totalCount,
    totalPages,
    from,
    to: from + ACCOUNTANT_PAGE_SIZE - 1,
    firstRecord: totalCount === 0 ? 0 : from + 1,
    lastRecord: Math.min(from + ACCOUNTANT_PAGE_SIZE, totalCount),
  }
}

export function summarizeAccountantRelationships(rows, relationshipReady) {
  const counts = { all: rows.length, lead: 0, partner: 0, unclassified: 0 }
  if (!relationshipReady) {
    counts.unclassified = rows.length
    return counts
  }
  for (const row of rows) {
    if (row.relationship_type === 'lead') counts.lead++
    else if (row.relationship_type === 'partner') counts.partner++
    else counts.unclassified++
  }
  return counts
}
