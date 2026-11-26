import type { AccountantImportRow } from './accountant-import-core.mjs'
export function parseAccountantWorkbook(bytes: Uint8Array, fileName: string, allowedColumns: string[], maxRows?: number): { sheetName: string; rows: AccountantImportRow[] }
