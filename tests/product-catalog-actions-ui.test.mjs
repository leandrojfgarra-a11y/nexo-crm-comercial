import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const component = await readFile(new URL('../components/product-catalog.tsx', import.meta.url), 'utf8')
const styles = await readFile(new URL('../components/product-catalog.module.css', import.meta.url), 'utf8')
const actions = await readFile(new URL('../app/produtos/actions.ts', import.meta.url), 'utf8')

test('ações do catálogo usam ícones acessíveis e dimensões compactas', () => {
  assert.match(component, /function ProductActionIcon/)
  assert.match(component, /aria-hidden="true" focusable="false" viewBox="0 0 24 24"/)
  assert.match(component, /aria-label=\{`Editar \$\{item\.name\}`\}/)
  assert.match(component, /aria-label=\{`\$\{item\.active \? 'Inativar' : 'Ativar'\} \$\{item\.name\}`\}/)
  assert.match(styles, /min-height:\s*29px/)
  assert.match(styles, /font-size:\s*12px/)
  assert.match(styles, /:focus-visible/)
  assert.match(styles, /:disabled/)
  assert.match(styles, /var\(--danger-bg\)/)
  assert.match(styles, /var\(--danger-text\)/)
})

test('ação de exclusão individual só aparece para item inativo e preserva confirmação/RPC segura', () => {
  assert.match(component, /\{!item\.active && <button[\s\S]*?onClick=\{\(\) => remove\(item\)\}/)
  assert.match(component, /window\.confirm\(/)
  assert.match(actions, /export async function deleteProduct/)
  assert.match(actions, /rpc\('delete_product_if_unlinked'/)
  assert.doesNotMatch(actions, /\.from\('products'\)\.delete\(/)
})

test('tabela de Produtos mantém ações alinhadas e adaptáveis sem remover rolagem da tabela', () => {
  assert.match(component, /overflow-x-auto/)
  assert.match(component, /styles\.productRow/)
  assert.match(component, /styles\.actionsCell/)
  assert.match(styles, /flex-wrap:\s*wrap/)
  assert.match(styles, /@media \(max-width: 767px\)/)
})
