import XLSX from 'xlsx-js-style'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAdministrativeCommercialActor } from '@/lib/tenant/commercial-authorization.server'
import { assertAdministrativeOperation } from '@/lib/tenant/commercial-authorization'
import { hasAccountantRelationshipSchema, hasCompleteAccountantSchema } from '@/lib/customer-schema'
import { ACCOUNTANT_IMPORT_COLUMN_GROUPS, getAccountantImportColumns } from '@/lib/accountant-import-core.mjs'

export const runtime = 'nodejs'

export async function GET() {
  try {
    const supabase = await createAdminClient()
    const { actor } = await resolveAdministrativeCommercialActor(supabase)
    assertAdministrativeOperation(actor)
    const [detailsReady, relationshipReady] = await Promise.all([
      hasCompleteAccountantSchema(supabase), hasAccountantRelationshipSchema(supabase),
    ])
    const columns = getAccountantImportColumns({ detailsReady, relationshipReady })
    const definitions = [...ACCOUNTANT_IMPORT_COLUMN_GROUPS.base,
      ...(detailsReady ? ACCOUNTANT_IMPORT_COLUMN_GROUPS.details : []),
      ...(relationshipReady ? ACCOUNTANT_IMPORT_COLUMN_GROUPS.relationship : []),]
    const instructions = [
      ['Campo', 'Preenchimento', 'Obrigatório'],
      ...definitions.map(([key, description, required]) => [key, description, required ? 'Sim' : 'Não']),
      ['', 'Use individual ou office em tipo_pessoa. Para relacionamento use lead, partner ou vazio.', ''],
      ['', 'CPF/CNPJ, CEP e telefones devem ser digitados como texto; não envie company_id nem IDs.', ''],
    ]
    const dataSheet = XLSX.utils.aoa_to_sheet([columns])
    dataSheet['!cols'] = columns.map(column => ({ wch: Math.max(16, Math.min(30, column.length + 5)) }))
    const textColumns = new Set(['cpf_cnpj', 'telefone', 'celular', 'whatsapp', 'cep', 'numero'])
    columns.forEach((column, index) => {
      if (!textColumns.has(column)) return
      const address = XLSX.utils.encode_cell({ r: 1, c: index })
      dataSheet[address] = { t: 's', v: '', z: '@' }
    })
    const headerCells = columns.map((_, index) => XLSX.utils.encode_cell({ r: 0, c: index }))
    for (const address of headerCells) dataSheet[address].s = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1F5F99' } } }
    dataSheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 1, c: columns.length - 1 } })
    const instructionsSheet = XLSX.utils.aoa_to_sheet(instructions)
    instructionsSheet['!cols'] = [{ wch: 28 }, { wch: 88 }, { wch: 18 }]
    for (let column = 0; column < 3; column++) {
      const address = XLSX.utils.encode_cell({ r: 0, c: column })
      instructionsSheet[address].s = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1F5F99' } } }
    }
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, dataSheet, 'Contadores')
    XLSX.utils.book_append_sheet(workbook, instructionsSheet, 'Instruções')
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', cellStyles: true }) as Buffer
    return new Response(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="modelo_importacao_contadores_nexo.xlsx"',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch {
    return Response.json({ error: 'Apenas usuários administradores da empresa podem baixar o modelo.' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
