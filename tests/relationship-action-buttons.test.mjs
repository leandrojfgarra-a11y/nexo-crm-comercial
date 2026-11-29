import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('compact actions define the approved palette in light and dark themes', async () => {
  const css = await read('components/relationship-actions.module.css')
  const colors = [
    '#26364A', '#CBD5E1', '#193451', '#93C5FD', '#163C32', '#86EFAC', '#3B2B52', '#D8B4FE', '#16404B', '#67E8F9',
    '#E2E8F0', '#334155', '#DBEAFE', '#1D4ED8', '#DCFCE7', '#15803D', '#F3E8FF', '#7E22CE', '#CFFAFE', '#0E7490',
  ]
  for (const color of colors) assert.ok(css.includes(color), `missing palette color ${color}`)
  for (const action of ['viewAction', 'editAction', 'whatsAppAction', 'negotiateAction', 'addCustomerAction']) {
    assert.match(css, new RegExp(`\\.actions \\.${action}`))
    assert.match(css, new RegExp(`:global\\(\\.dark-theme\\) \\.actions \\.${action}`))
  }
  assert.match(css, /\.actions \.customerTableViewAction\s*\{[^}]*background-color: #F3E8FF;[^}]*color: #7E22CE;/)
  assert.match(css, /:global\(\.dark-theme\) \.actions \.customerTableViewAction\s*\{[^}]*background-color: #3B2B52;[^}]*color: #D8B4FE;/)
  assert.match(css, /customerTableViewAction:hover/)
  assert.match(css, /min-height:\s*29px/)
  assert.match(css, /font-size:\s*12px/)
  assert.match(css, /gap:\s*5px/)
  assert.match(css, /:focus-visible/)
  assert.match(css, /:disabled/)
})

test('relationship action icons inherit the action color', async () => {
  const icon = await read('components/relationship-action-icon.tsx')
  for (const name of ['view', 'edit', 'message', 'handshake', 'userAdd']) assert.ok(icon.includes(name))
  assert.match(icon, /stroke="currentColor"/)
  assert.match(icon, /aria-hidden="true"/)
})

test('customer action links retain their destinations and WhatsApp behavior', async () => {
  const page = await read('app/clientes/page.tsx')
  assert.match(page, /href=\{`\/clientes\/\$\{customer\.id\}`\} prefetch=\{false\}/)
  assert.match(page, /href=\{`\/clientes\/\$\{customer\.id\}\/editar`\} prefetch=\{false\}/)
  assert.match(page, /data-nexo-whatsapp-link="true"/)
  assert.match(page, /actionStyles\.viewAction/)
  assert.match(page, /actionStyles\.editAction/)
  assert.match(page, /actionStyles\.whatsAppAction/)
  assert.match(page, /actionStyles\.customerTableViewAction/)
  assert.match(page, /SelectCustomerRow customerId=\{customer\.id\}/)
})

test('lead actions keep their status guards, negotiation action and conversion server action', async () => {
  const page = await read('app/leads/page.tsx')
  const negotiation = await read('components/lead-negotiation-button.tsx')
  const conversion = await read('components/convert-lead-submit-button.tsx')
  assert.match(page, /actor\.isAdministrator \|\| lead\.status !== 'converted'/)
  assert.match(page, /!\['converted','lost'\]\.includes\(lead\.status\)/)
  assert.match(page, /<form action=\{convertLead\}/)
  assert.match(page, /<LeadNegotiationButton leadId=\{lead\.id\}/)
  assert.match(page, /data-nexo-whatsapp-link="true"/)
  assert.match(negotiation, /startLeadNegotiation\(leadId\)/)
  assert.match(negotiation, /disabled=\{pending\}/)
  assert.match(negotiation, /actionStyles\.negotiateAction/)
  assert.match(conversion, /useFormStatus\(\)/)
  assert.match(conversion, /actionStyles\.addCustomerAction/)
  assert.match(conversion, /disabled=\{pending\}/)
})

test('accountant actions keep the original links and WhatsApp target with concise accessible text', async () => {
  const page = await read('app/contadores/page.tsx')
  assert.match(page, /href=\{`\/contadores\?edit=\$\{item\.id\}&relationship=\$\{relationship\}#cadastro`\}/)
  assert.match(page, /data-nexo-whatsapp-link="true"/)
  assert.match(page, /<span>WhatsApp<\/span>/)
  assert.match(page, /aria-label=\{`Abrir WhatsApp Web para \$\{item\.name\}`\}/)
  assert.match(page, /actionStyles\.editAction/)
  assert.match(page, /actionStyles\.whatsAppAction/)
})
