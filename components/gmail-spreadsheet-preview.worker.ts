type PreviewRequest = { bytes: ArrayBuffer; csv: boolean; docx?: boolean }
type PreviewResponse = { sheets: Array<{ name: string; rows: string[][] }>; truncated: boolean } | { text: string; truncated: boolean } | { error: string }

function concat(chunks: Uint8Array[], size: number) {
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}

async function extractDocxText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const { Unzip, UnzipInflate, UnzipPassThrough } = await import('fflate')
  return new Promise((resolve, reject) => {
    let found = false
    let settled = false
    const chunks: Uint8Array[] = []
    let total = 0
    const fail = (message: string) => { if (!settled) { settled = true; reject(new Error(message)) } }
    const unzip = new Unzip(file => {
      if (file.name !== 'word/document.xml') return
      found = true
      if (Number.isFinite(file.originalSize) && file.originalSize! > 2 * 1024 * 1024) { file.terminate(); fail('O documento excede o limite seguro de pré-visualização.'); return }
      file.ondata = (error, chunk, final) => {
        if (error) { fail('O documento está inválido ou corrompido.'); return }
        total += chunk.length
        if (total > 2 * 1024 * 1024) { file.terminate(); fail('O documento excede o limite seguro de pré-visualização.'); return }
        chunks.push(chunk)
        if (!final || settled) return
        try {
          const xml = new TextDecoder('utf-8', { fatal: true }).decode(concat(chunks, total))
          if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML ativo não permitido')
          if (!/<(?:[\w.-]+:)?document\b[^>]*>[\s\S]*<\/(?:[\w.-]+:)?document\s*>/i.test(xml)) throw new Error('Documento Word inválido')
          const decodeXmlText = (value: string) => value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
            if (code[0] !== '#') return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[code.toLowerCase()]
            const point = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
            return Number.isInteger(point) && point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : ''
          })
          const text = Array.from(xml.matchAll(/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t\s*>/gi), match => decodeXmlText(match[1]))
            .join('').slice(0, 100_000)
          settled = true
          resolve(text)
        } catch { fail('O documento está inválido ou corrompido.') }
      }
      file.start()
    })
    unzip.register(UnzipInflate)
    unzip.register(UnzipPassThrough)
    try { unzip.push(bytes, true) } catch { fail('O documento está inválido ou corrompido.') }
    if (!found) fail('O arquivo não contém um documento Word compatível.')
  })
}

self.onmessage = async (event: MessageEvent<PreviewRequest>) => {
  try {
    if (event.data.docx) {
      const response: PreviewResponse = { text: await extractDocxText(new Uint8Array(event.data.bytes)), truncated: false }
      self.postMessage(response)
      return
    }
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
