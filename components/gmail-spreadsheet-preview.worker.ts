type PreviewRequest = { bytes: ArrayBuffer; csv: boolean }
type PreviewResponse = { sheets: Array<{ name: string; rows: string[][] }>; truncated: boolean } | { error: string }

self.onmessage = async (event: MessageEvent<PreviewRequest>) => {
  try {
    const XLSX = await import('xlsx')
    const workbook = XLSX.read(event.data.bytes, { type: 'array', raw: true, cellFormula: true, sheetRows: 1001 })
    const truncated = workbook.SheetNames.some(name => {
      const ref = workbook.Sheets[name]?.['!ref']
      if (!ref) return false
      const range = XLSX.utils.decode_range(ref)
      return range.e.r >= 1000 || range.e.c >= 50
    })
    const sheets = workbook.SheetNames.slice(0, 20).map(name => {
      const sheet = workbook.Sheets[name]
      const ref = sheet?.['!ref']
      if (!sheet || !ref) return { name: name.slice(0, 80), rows: [] as string[][] }
      const range = XLSX.utils.decode_range(ref)
      range.e.r = Math.min(range.e.r, range.s.r + 999)
      range.e.c = Math.min(range.e.c, range.s.c + 49)
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '', blankrows: false, range })
      return {
        name: name.slice(0, 80),
        rows: rows.slice(0, 1000).map((row, rowIndex) => row.slice(0, 50).map((value, col) => {
          const cell = sheet[XLSX.utils.encode_cell({ r: range.s.r + rowIndex, c: range.s.c + col })]
          const text = cell?.f ? '[Fórmula não executada]' : String(value ?? '')
          return text.slice(0, 2000)
        })),
      }
    })
    const response: PreviewResponse = { sheets, truncated: truncated || workbook.SheetNames.length > 20 }
    self.postMessage(response)
  } catch {
    const response: PreviewResponse = { error: 'O arquivo de planilha é inválido, está corrompido ou não pode ser processado com segurança.' }
    self.postMessage(response)
  }
}

export {}
