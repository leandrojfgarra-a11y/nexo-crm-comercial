import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const shell = await readFile(new URL('../components/app-shell.tsx', import.meta.url), 'utf8')
const shellStyles = await readFile(new URL('../components/app-shell.module.css', import.meta.url), 'utf8')
const globalStyles = await readFile(new URL('../app/globals.css', import.meta.url), 'utf8')

function routesFrom(source) {
  const navigation = source.match(/const nav = \[([\s\S]*?)\n\]/)?.[1]
  assert.ok(navigation, 'navigation groups should be declared')
  return [...navigation.matchAll(/\['[^']+',\s*'([^']+)'\]/g)].map(([, route]) => route)
}

test('preserves the published route list and has a small SVG for every destination', () => {
  const published = execFileSync('git', ['show', 'HEAD:components/app-shell.tsx'], { encoding: 'utf8' })
  const routes = routesFrom(shell)
  const expected = routesFrom(published)
  expected.splice(expected.indexOf('/clientes') + 1, 0, '/contatos')
  assert.deepEqual(routes, expected)

  const icons = shell.match(/const navIconPaths: Record<string, string> = \{([\s\S]*?)\n\}/)?.[1]
  assert.ok(icons, 'inline icon paths should be declared')
  assert.deepEqual([...icons.matchAll(/^\s*'([^']+)':/gm)].map(([, route]) => route).sort(), [...new Set(routes)].sort())
  assert.match(shell, /<svg aria-hidden="true" focusable="false"/)
})

test('preserves active-route semantics and marks the current link accessibly', () => {
  assert.match(shell, /pathname === href \|\| \(href !== '\/' && pathname\.startsWith\(href\)\)/)
  assert.match(shell, /aria-current=\{active \? 'page' : undefined\}/)
  assert.match(shell, /focus-visible:ring-2/)
})

test('keeps mobile navigation labelled, scrollable and closable', () => {
  assert.match(shell, /aria-controls="nexo-mobile-navigation"/)
  assert.match(shell, /aria-expanded=\{mobileNavOpen\}/)
  assert.match(shell, /role="dialog" aria-modal="true" aria-label="Menu principal"/)
  assert.match(shell, /overflow-y-auto/)
  assert.match(shell, /event\.key === 'Escape'/)
  assert.match(shell, /aria-label="Fechar menu"/)
  assert.match(shell, /mobileNavCloseRef\.current.*\.focus\(\)/)
  assert.match(shell, /onKeyDown=\{handleMobileMenuKeyDown\}/)
  assert.match(shell, /closeMobileMenu\('navigation'\)/)
  assert.match(shell, /mobileNavTriggerRef\.current\?\.focus\(\)/)
})

test('keeps topbar theme colors inside its CSS Module', () => {
  assert.match(shell, /shellStyles\.topbar/)
  assert.doesNotMatch(shell, /className="app-topbar/)
  assert.doesNotMatch(shellStyles, /--topbar-|var\(--border\)/)
  assert.match(shellStyles, /:global\(\.dark-theme\) \.topbar/)
})

test('renders navigation status while authorization is resolving or unavailable without exposing links', () => {
  assert.match(shell, /status: 'loading'/)
  assert.match(shell, /status: 'error'/)
  assert.match(shell, /status: 'blocked'/)
  assert.match(shell, /Carregando a navegação autorizada/)
  assert.match(shell, /Não foi possível validar seu acesso/)
  assert.match(shell, /O acesso comercial ainda não está liberado/)
  assert.match(shell, /commercialAccess\.status !== 'ready'[\s\S]*?\? \[\]/)
  assert.match(shell, /setCommercialAccess\(\{ status: 'loading' \}\)/)
})

test('uses an explicit desktop sidebar and mobile menu breakpoint with aligned content', () => {
  assert.match(shell, /className=\{shellStyles\.desktopSidebar\}/)
  assert.match(shell, /className=\{shellStyles\.shellContent\}/)
  assert.match(shell, /shellStyles\.mobileMenuButton/)
  assert.match(shell, /shellStyles\.mobileMenuOverlay/)
  assert.match(shellStyles, /@media \(min-width: 1024px\)[\s\S]*?\.desktopSidebar \{ display: flex; \}[\s\S]*?\.shellContent \{ padding-left: 240px; \}/)
  assert.match(shellStyles, /\.mobileMenuButton,\s*\.mobileMenuOverlay \{ display: none; \}/)
})

test('defines shared compatibility classes used by tables and legacy buttons', () => {
  assert.match(globalStyles, /\.crm-button\s*\{[\s\S]*?display: inline-flex;[\s\S]*?min-height: 36px;/)
  assert.match(globalStyles, /\.crm-button-primary\s*\{[\s\S]*?background: var\(--color-blue\);/)
  assert.match(globalStyles, /\.crm-button:focus-visible/)
  assert.match(globalStyles, /\.crm-button:disabled/)
  assert.match(globalStyles, /\.crm-action-group:not\(td\)\s*\{[\s\S]*?display: flex;[\s\S]*?flex-wrap: wrap;/)
  assert.match(globalStyles, /td\.crm-action-group \{ vertical-align: middle; \}/)
})
