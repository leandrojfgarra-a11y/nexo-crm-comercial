export type ParsedCurrentCustomerFinancial = {
  currentMonthlyFee: number | null
  currentBillingDay: number | null
}

export function parseCustomerMonthlyFee(input: string): { value: number | null; error?: string } {
  const trimmed = input.trim().replace(/^R\$\s*/i, '')
  if (!trimmed) return { value: null }
  if (!/^[0-9.,\s]+$/.test(trimmed)) return { value: null, error: 'Informe uma mensalidade válida.' }
  const compact = trimmed.replace(/\s/g, '')
  const normalized = compact.includes(',')
    ? compact.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(?:\.\d{3})+$/.test(compact)
      ? compact.replace(/\./g, '')
      : compact
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return { value: null, error: 'Informe uma mensalidade válida com até duas casas decimais.' }
  const value = Number(normalized)
  if (!Number.isFinite(value) || value < 0 || value > 999999999999.99) return { value: null, error: 'A mensalidade deve ser não negativa e compatível com a precisão monetária.' }
  return { value: Math.round(value * 100) / 100 }
}

export function parseCustomerBillingDay(input: string): { value: number | null; error?: string } {
  const trimmed = input.trim()
  if (!trimmed) return { value: null }
  if (!/^\d{1,2}$/.test(trimmed)) return { value: null, error: 'Informe um dia de vencimento inteiro entre 1 e 31, ou deixe em branco.' }
  const value = Number(trimmed)
  if (value < 1 || value > 31) return { value: null, error: 'O dia de vencimento deve estar entre 1 e 31.' }
  return { value }
}

export function formatCustomerMonthlyFee(value: number | string | null | undefined): string {
  if (value == null || value === '') return ''
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''
}
