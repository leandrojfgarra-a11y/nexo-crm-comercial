import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const entryPoint = resolve(root, 'components/gmail-spreadsheet-preview.worker.ts')
const outputPath = resolve(root, 'public/gmail-spreadsheet-preview.worker.js')

const result = await build({
  entryPoints: [entryPoint],
  outfile: outputPath,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  treeShaking: true,
  legalComments: 'none',
  sourcemap: false,
  write: false,
  metafile: true,
})

const outputs = Object.values(result.metafile.outputs)
if (result.outputFiles.length !== 1 || outputs.length !== 1 || outputs[0].imports.length !== 0) {
  throw new Error('The Gmail preview worker must be a single self-contained JavaScript module.')
}

const javascript = result.outputFiles[0].text
if (!javascript.includes('self.onmessage') || /\btype\s+Preview(?:Request|Response)\b/.test(javascript)) {
  throw new Error('The Gmail preview worker output is missing its executable entry point or contains TypeScript syntax.')
}

await mkdir(dirname(outputPath), { recursive: true })
await writeFile(outputPath, javascript, 'utf8')
process.stdout.write(`Built ${outputPath} (${Buffer.byteLength(javascript)} bytes)\n`)
