export type AccountantImportFields = {
  kind: string
  name: string
  tax_id: string | null
  email: string | null
  phone: string | null
  notes: string | null
  active: boolean
  trade_name: string | null
  contact_name: string | null
  mobile_phone: string | null
  whatsapp: string | null
  postal_code: string | null
  address_line: string | null
  address_number: string | null
  address_extra: string | null
  district: string | null
  city: string | null
  state: string | null
  relationship_type: string | null
}
export type AccountantImportRow = { rowNumber: number; fields: AccountantImportFields; errors: string[] }
export const ACCOUNTANT_IMPORT_COLUMN_GROUPS: Record<string, [string, string, boolean][]>
export function getAccountantImportColumns(options?: { detailsReady?: boolean; relationshipReady?: boolean }): string[]
export function validateAccountantImportFile(name: string, size: number): string | null
export function normalizeAccountantImportRow(values: unknown[], headers: string[], rowNumber: number): AccountantImportRow
export function normalizeAccountantImportObject(input: unknown, rowNumber: number): AccountantImportRow
export function findDuplicateAccountantRows(rows: AccountantImportRow[]): Set<number>
