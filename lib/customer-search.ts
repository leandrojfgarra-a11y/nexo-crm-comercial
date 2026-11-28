/** Input normalization shared by the customer list and its export endpoint. */
export function normalizeCustomerSearchInput(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 80)
}

/** Preserve text exactly after whitespace/control cleanup. */
export function normalizeCustomerSearchTerm(value: unknown): string {
  return normalizeCustomerSearchInput(value)
}

function quotePostgrestValue(value: string) {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

const NUMERIC_FIELDS = ['tax_id', 'phone', 'mobile_phone', 'whatsapp'] as const

/**
 * Build one safe PostgREST OR expression for both the list/count query and exports.
 * Quoted values protect reserved logic-tree characters. Numeric variants match
 * formatted and unformatted IDs/phones without converting digits to numbers.
 */
export function buildCustomerSearchFilter(value: unknown): string | null {
  const input = normalizeCustomerSearchInput(value)
  if (!input) return null

  const term = normalizeCustomerSearchTerm(input)
  if (!term || /[%_*]/u.test(term)) {
    // User supplied LIKE/PostgREST wildcard syntax must never broaden the
    // search. Reject the term with a false predicate rather than stripping it.
    return 'and(id.eq.00000000-0000-0000-0000-000000000000,id.neq.00000000-0000-0000-0000-000000000000)'
  }

  const pattern = quotePostgrestValue(`%${term}%`)
  const filters = [
    `name.ilike.${pattern}`,
    `trade_name.ilike.${pattern}`,
    ...NUMERIC_FIELDS.map(field => `${field}.ilike.${pattern}`),
  ]

  const numericLike = /^[\d\s./()+-]+$/u.test(term)
  const digits = numericLike ? term.replace(/\D/g, '') : ''
  if (digits) {
    const directDigitsPattern = quotePostgrestValue(`%${digits}%`)
    for (const field of NUMERIC_FIELDS) {
      filters.push(`${field}.ilike.${directDigitsPattern}`)
    }

    if (digits.length >= 2) {
      const maskTolerantPattern = quotePostgrestValue(`%${digits.split('').join('%')}%`)
      for (const field of NUMERIC_FIELDS) {
        filters.push(`${field}.ilike.${maskTolerantPattern}`)
      }
    }
  }

  return filters.join(',')
}
