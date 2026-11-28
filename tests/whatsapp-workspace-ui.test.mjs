import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const workspace = await readFile(new URL('../components/whatsapp-workspace.tsx', import.meta.url), 'utf8')
const styles = await readFile(new URL('../components/whatsapp-workspace.module.css', import.meta.url), 'utf8')
const page = await readFile(new URL('../app/whatsapp/page.tsx', import.meta.url), 'utf8')

test('WhatsApp workspace displays scoped real lead indicators and preserves the loaded-data limit', () => {
  assert.match(workspace, /Leads carregados/)
  assert.match(workspace, /Novos/)
  assert.match(workspace, /Contatados/)
  assert.match(workspace, /Qualificados/)
  assert.match(workspace, /contacts\.reduce\(/)
  assert.match(workspace, /Indicadores calculados sobre os leads carregados[\s\S]*1\.000/)
  assert.match(page, /\.limit\(1000\)/)
})

test('contact actions use defined individual styles and retain the WhatsApp Web/manual interaction flow', () => {
  assert.match(workspace, /styles\.actionSecondary/)
  assert.match(workspace, /styles\.actionWhatsApp/)
  assert.match(styles, /\.actionSecondary\s*\{/)
  assert.match(styles, /\.actionWhatsApp\s*\{/)
  assert.match(workspace, /https:\/\/web\.whatsapp\.com\/send\?phone=/)
  assert.match(workspace, /action=\{addWhatsAppInteraction\}/)
  assert.doesNotMatch(workspace, /crm-button|crm-action-group/)
})

test('search, existing filters, saved views and clear-filters behavior remain available', () => {
  for (const field of ['search', 'status', 'sellerId', 'productId', 'activity']) {
    assert.match(workspace, new RegExp(`changeFilter\\('${field}'`))
  }
  assert.match(workspace, /onChange=\{event => changeFilter\('search', event\.target\.value\)\}/)
  assert.match(workspace, /function clearFilters\(\)[\s\S]*?setActiveViewId\('all'\)[\s\S]*?setFilters\(emptyFilters\)/)
  assert.match(workspace, /savedViews/)
  assert.match(workspace, /(?:setSavedViews|persistSavedViews)\(next\)/)
  assert.match(workspace, /nexo-whatsapp-saved-views/)
})

test('interaction panel preserves history form, empty state and keyboard close/focus restoration', () => {
  assert.match(workspace, /Últimas interações/)
  assert.match(workspace, /action=\{addWhatsAppInteraction\}/)
  assert.match(workspace, /Nenhuma interação registrada ainda/)
  assert.match(workspace, /event\.key === 'Escape'[\s\S]*?closeInteraction\(true\)/)
  assert.match(workspace, /interactionTriggerRef\.current\?\.focus\(\)/)
  assert.match(workspace, /useFormStatus\(\)/)
  assert.match(workspace, /disabled=\{pending\}[\s\S]*Salvando interação/)
  assert.match(workspace, /aria-expanded=\{expandedLead === contact\.id\}/)
})

test('workspace styles include compact responsive layouts, focus-visible states and dark-theme tokens', () => {
  assert.match(styles, /@media \(min-width: 1280px\)/)
  assert.match(styles, /@media \(max-width: 639px\)/)
  assert.match(styles, /:global\(\.dark-theme\) \.workspace/)
  assert.match(styles, /:focus-visible/)
  assert.match(styles, /prefers-reduced-motion/)
  assert.doesNotMatch(styles, /\.crm-button|\.crm-action-group/)
})
