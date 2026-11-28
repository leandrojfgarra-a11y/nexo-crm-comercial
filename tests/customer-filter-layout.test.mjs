import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const page = await readFile(new URL('../app/clientes/page.tsx', import.meta.url), 'utf8')
const filters = await readFile(new URL('../components/customer-filters.tsx', import.meta.url), 'utf8')
const styles = await readFile(new URL('../app/clientes/customers.module.css', import.meta.url), 'utf8')

test('customer filters use one full-width layout container and preserve GET filters', () => {
  const form = filters.match(/<form method="get" className=\{styles\.customerFilters\}[\s\S]*?<\/form>/)?.[0]
  assert.ok(form, 'customer filter form should use the dedicated layout class')
  assert.match(form, /className=\{styles\.customerFilterGrid\}/)
  assert.match(form, /name="q"[\s\S]*?placeholder="Pesquisar cliente\.\.\."/)
  assert.match(form, /name="status"/)
  assert.match(form, /name="product"/)
  assert.match(form, /type="submit"/)
  assert.match(form, /onClick=\{clearAll\}/)
  assert.doesNotMatch(form, /name="page"/)
})

test('customer filter layout avoids the nested five-column form grid regression', () => {
  assert.match(styles, /\.customerFilters\s*\{[^}]*display:\s*block;[^}]*max-width:\s*none;/s)
  assert.match(styles, /@media \(min-width: 1200px\)\s*\{\s*\.customerFilterGrid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 2fr\) minmax\(7rem, \.75fr\) minmax\(0, 1\.25fr\) max-content;/s)
  assert.doesNotMatch(styles, /\.customerList :global\(form\[method="get"\]\)\s*\{[^}]*grid-template-columns:\s*repeat\(5/s)
})

test('customer filters retain tablet, mobile, product-name and dark-theme support', () => {
  assert.match(styles, /@media \(min-width: 640px\)[\s\S]*?\.customerFilterGrid \{ grid-template-columns: minmax\(0, 1\.35fr\) minmax\(0, 1fr\); \}/)
  assert.match(styles, /@media \(max-width: 639px\)[\s\S]*?\.customerList \.customerFilterActions > \* \{ flex: 1 1 0; \}/)
  assert.match(filters, /title=\{selectedProductName \|\| 'Todos os produtos'\}/)
  assert.match(filters, /Selecionado: \{selectedProductName\}/)
  assert.match(styles, /:global\(\.dark-theme\) \.customerFilterControl/)
  assert.match(styles, /:global\(\.dark-theme\) \.customerList \.customerClearButton/)
})
