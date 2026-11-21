import test from 'node:test'
import assert from 'node:assert/strict'
import { agendaLoadErrorMessage, agendaMemberOption, classifyAgendaLoadError } from '../lib/agenda-load-state.ts'

test('falhas da Agenda distinguem estrutura ausente, permissão e erro temporário sem expor detalhes', () => {
  assert.equal(classifyAgendaLoadError({ code: 'PGRST205' }), 'unavailable')
  assert.equal(classifyAgendaLoadError({ code: '42P01' }), 'unavailable')
  assert.equal(classifyAgendaLoadError({ code: '42501' }), 'forbidden')
  assert.equal(classifyAgendaLoadError({ status: 403 }), 'forbidden')
  assert.equal(classifyAgendaLoadError({ code: 'ETIMEDOUT', message: 'internal host detail' }), 'failed')
  assert.match(agendaLoadErrorMessage('contacts', { code: '42501' }), /permissão.*empresa atual/i)
  assert.match(agendaLoadErrorMessage('services', { code: 'PGRST205' }), /estrutura necessária.*não está disponível/i)
  assert.doesNotMatch(agendaLoadErrorMessage('members', { code: 'ETIMEDOUT', message: 'internal host detail' }), /ETIMEDOUT|internal host detail/)
})

test('opções de responsáveis priorizam metadados, usam fallback amigável e mantêm user_id', () => {
  const named = agendaMemberOption('member-12345678', {
    email: 'ana@example.test',
    user_metadata: { full_name: 'Ana Silva' },
  })
  assert.deepEqual(named, { user_id: 'member-12345678', full_name: 'Ana Silva', email: '' })

  const emailFallback = agendaMemberOption('member-12345678', { email: 'ana.silva@example.test' })
  assert.equal(emailFallback.full_name, 'ana.silva')
  assert.equal(emailFallback.email, '', 'endereço de e-mail não é enviado ao navegador')

  const missingProfile = agendaMemberOption('12345678-aaaa', null)
  assert.deepEqual(missingProfile, { user_id: '12345678-aaaa', full_name: 'Usuário sem nome (12345678)', email: '' })
})
