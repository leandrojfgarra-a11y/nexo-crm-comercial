import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = resolve(root, 'public/gmail-spreadsheet-preview.worker.js')

test('Gmail preview worker is emitted as a self-contained browser JavaScript bundle', async () => {
  execFileSync(process.execPath, ['scripts/build-gmail-preview-worker.mjs'], { cwd: root, stdio: 'pipe' })
  const javascript = await readFile(output, 'utf8')
  const component = await readFile(resolve(root, 'components/gmail-workspace.tsx'), 'utf8')
  const proxy = await readFile(resolve(root, 'proxy.ts'), 'utf8')
  const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))

  assert.match(javascript, /self\.onmessage/)
  assert.doesNotMatch(javascript, /\btype\s+Preview(?:Request|Response)\b/)
  assert.doesNotMatch(javascript, /(?:import|export)\s*\(/)
  assert.match(javascript, /word\/document\.xml/)
  assert.match(javascript, /matchAll/)
  assert.doesNotMatch(javascript, /DOMParser/)
  assert.match(javascript, /XLSX|xlsx/i)
  assert.match(component, /new Worker\('\/gmail-spreadsheet-preview\.worker\.js', \{ type: 'module' \}\)/)
  assert.match(proxy, /request\.nextUrl\.pathname === '\/gmail-spreadsheet-preview\.worker\.js'/)
  assert.match(packageJson.scripts.prebuild, /build:gmail-preview-worker/)
  assert.match(packageJson.scripts.predev, /build:gmail-preview-worker/)
})
