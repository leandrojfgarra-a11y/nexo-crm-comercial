import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AGENDA_EVENT_SELECT_COLUMNS,
  agendaCalendarDays,
  selectAgendaCalendarDay,
  shiftAgendaMonth,
  agendaDateKey,
  agendaDateTimeToIso,
  agendaEventSlotForDay,
  agendaEventOverlapsPeriod,
  groupAgendaEventsByDays,
  agendaPeriodBounds,
  agendaWeekDays,
  selectAgendaWeekDay,
  buildAgendaEventPayload,
  filterAgendaEvents,
} from '../lib/agenda-calendar-data.ts'
import { scopeAgendaEvents } from '../lib/agenda-security.ts'

const admin = { userId: 'admin-a', companyId: 'company-a', companyRole: 'admin' }
const seller = { userId: 'seller-a', companyId: 'company-a', companyRole: 'seller' }

const event = (overrides = {}) => ({
  id: 'event-a',
  title: 'Reunião comercial',
  description: null,
  event_type: 'appointment',
  starts_at: '2026-11-20T12:30:00.000Z',
  ends_at: '2026-11-20T13:30:00.000Z',
  all_day: false,
  contact_id: 'contact-a',
  contact_name_manual: null,
  contact_phone_manual: null,
  service_id: 'service-a',
  service_name_manual: null,
  service_description_manual: null,
  assigned_user_id: 'seller-a',
  status: 'scheduled',
  color: null,
  company_id: 'company-a',
  ...overrides,
})

test('a criação gera os campos lidos e mantém empresa/responsável no escopo', () => {
  const created = buildAgendaEventPayload(event({ starts_at: agendaDateTimeToIso('2026-11-20', '09:30') }))
  assert.equal(created.company_id, 'company-a')
  assert.equal(created.assigned_user_id, 'seller-a')
  assert.equal(created.starts_at, '2026-11-20T12:30:00.000Z')
  assert.deepEqual(scopeAgendaEvents([created], seller), [created])
  assert.deepEqual(scopeAgendaEvents([created], { ...seller, userId: 'seller-b' }), [])
})

test('a projeção dos eventos inclui company_id exigido pela leitura com escopo local', () => {
  assert.ok(AGENDA_EVENT_SELECT_COLUMNS.split(',').includes('company_id'))
  const projectedRows = [event(), event({ id: 'foreign', company_id: 'company-b' })]
  assert.deepEqual(scopeAgendaEvents(projectedRows, admin), [projectedRows[0]])
})

test('seleção mensal aceita apenas datas exibidas e agrupa dias vazios e eventos entre meses', () => {
  const days = agendaCalendarDays('2026-12')
  const acrossMonths = event({
    starts_at: agendaDateTimeToIso('2026-11-30', '23:30'),
    ends_at: agendaDateTimeToIso('2026-12-01', '01:00'),
  })
  const grouped = groupAgendaEventsByDays([acrossMonths, acrossMonths], days)

  assert.ok(days.includes('2026-12-15'))
  assert.equal(selectAgendaCalendarDay('2026-12-15', days), '2026-12-15')
  assert.equal(selectAgendaCalendarDay('2026-10-30', days), null)
  assert.equal(grouped['2026-11-30'].length, 1)
  assert.equal(grouped['2026-12-01'].length, 1)
  assert.equal(grouped['2026-12-15'].length, 0, 'dia sem evento permanece vazio')
})

test('navegação mensal parte do dia selecionado e limita o dia ao mês de destino', () => {
  assert.deepEqual(shiftAgendaMonth('2026-12', '2026-12-05', 1), { month: '2027-01', day: '2027-01-05' })
  assert.deepEqual(shiftAgendaMonth('2026-03', '2026-03-31', -1), { month: '2026-02', day: '2026-02-28' })
})

test('os limites de mês, semana e dia usam o mesmo período local exibido', () => {
  const month = agendaPeriodBounds('month', '2026-11', '2026-11-19')
  assert.deepEqual([month.startDay, month.endDay], ['2026-11-01', '2026-12-05'])
  assert.equal(month.from, '2026-11-01T03:00:00.000Z')
  assert.equal(month.toExclusive, '2026-12-06T03:00:00.000Z')
  assert.deepEqual(agendaCalendarDays('2026-11'), month.days)

  const week = agendaPeriodBounds('week', '2026-11', '2026-11-19')
  assert.deepEqual(week.weekDays, ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'])
  assert.deepEqual([week.startDay, week.endDay], ['2026-11-15', '2026-11-21'])

  const day = agendaPeriodBounds('day', '2026-11', '2026-11-19')
  assert.deepEqual([day.startDay, day.endDay], ['2026-11-19', '2026-11-19'])
  assert.equal(day.from, '2026-11-19T03:00:00.000Z')
  assert.equal(day.toExclusive, '2026-11-20T03:00:00.000Z')
})

test('sobreposição de períodos usa início inclusivo e fim exclusivo', () => {
  const from = '2026-11-20T03:00:00.000Z'
  const toExclusive = '2026-11-23T03:00:00.000Z'
  const overlaps = (start, end, allDay = false) => agendaEventOverlapsPeriod(start, end, from, toExclusive, allDay)

  assert.equal(overlaps('2026-11-21T12:00:00Z', '2026-11-21T13:00:00Z'), true, 'evento dentro')
  assert.equal(overlaps('2026-11-20T02:00:00Z', '2026-11-21T13:00:00Z'), true, 'começa antes e termina dentro')
  assert.equal(overlaps('2026-11-22T12:00:00Z', '2026-11-24T13:00:00Z'), true, 'começa dentro e termina depois')
  assert.equal(overlaps('2026-11-19T12:00:00Z', '2026-11-24T13:00:00Z'), true, 'cobre todo o período')
  assert.equal(overlaps('2026-11-19T12:00:00Z', '2026-11-20T03:00:00Z'), false, 'termina exatamente no início')
  assert.equal(overlaps('2026-11-23T03:00:00Z', '2026-11-23T04:00:00Z'), false, 'começa exatamente no fim')
  assert.equal(overlaps('2026-11-19T12:00:00Z', '2026-11-20T02:59:00Z'), false, 'totalmente antes')
  assert.equal(overlaps('2026-11-23T04:00:00Z', '2026-11-23T05:00:00Z'), false, 'totalmente depois')
  assert.equal(overlaps('2026-11-19T12:00:00Z', '2026-11-20T03:00:00Z', true), true, 'dia inteiro inclui o dia final')
})

test('eventos atravessando meia-noite, semanas e meses aparecem uma vez em cada dia abrangido', () => {
  const overnight = event({
    starts_at: agendaDateTimeToIso('2026-11-21', '23:00'),
    ends_at: agendaDateTimeToIso('2026-11-22', '02:00'),
  })
  const weekDays = ['2026-11-21', '2026-11-22', '2026-11-23']
  const weekGroups = groupAgendaEventsByDays([overnight, overnight], weekDays)
  assert.equal(weekGroups['2026-11-21'].length, 1)
  assert.equal(weekGroups['2026-11-22'].length, 1)
  assert.equal(weekGroups['2026-11-23'].length, 0, 'fim exclusivo não ocupa o dia seguinte')
  assert.equal(Object.values(weekGroups).flat().filter((row) => row.id === overnight.id).length, 2)

  const acrossMonths = event({
    starts_at: agendaDateTimeToIso('2026-10-31', '23:30'),
    ends_at: agendaDateTimeToIso('2026-11-01', '01:00'),
  })
  const monthGroups = groupAgendaEventsByDays([acrossMonths], ['2026-10-31', '2026-11-01'])
  assert.deepEqual(Object.entries(monthGroups).map(([day, rows]) => [day, rows.length]), [['2026-10-31', 1], ['2026-11-01', 1]])
})

test('seleção semanal aceita somente um dos sete dias exibidos e agrupa eventos sem duplicar', () => {
  const days = agendaWeekDays('2026-11-22')
  const overnight = event({
    starts_at: agendaDateTimeToIso('2026-11-21', '23:00'),
    ends_at: agendaDateTimeToIso('2026-11-22', '02:00'),
  })
  const grouped = groupAgendaEventsByDays([overnight, overnight], days)

  assert.deepEqual(days, ['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'])
  assert.equal(selectAgendaWeekDay('2026-11-22', days), '2026-11-22', 'domingo selecionável')
  assert.equal(selectAgendaWeekDay('2026-11-28', days), '2026-11-28', 'sábado selecionável')
  assert.equal(selectAgendaWeekDay('2026-11-21', days), null, 'data fora da semana rejeitada')
  assert.deepEqual(Object.values(grouped).map((events) => events.length), [1, 0, 0, 0, 0, 0, 0])
  assert.equal(grouped['2026-11-22'][0].id, overnight.id, 'evento iniciado no dia anterior aparece no domingo')
})

test('evento de dia inteiro cobre as datas inicial e final sem duplicar dentro do mesmo dia', () => {
  const allDay = event({
    all_day: true,
    starts_at: agendaDateTimeToIso('2026-11-20', '09:00'),
    ends_at: agendaDateTimeToIso('2026-11-21', '10:00'),
  })
  const grouped = groupAgendaEventsByDays([allDay, allDay], ['2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'])
  assert.deepEqual(Object.values(grouped).map((rows) => rows.length), [0, 1, 1, 0])
  assert.equal(Object.values(grouped).flat().length, 2, 'um registro nas duas datas, não duplicado dentro delas')
})

test('grade semanal e diária atribui uma única posição horária para cada ocorrência diária', () => {
  const slots = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`)
  const at = (hour, minute = '00') => agendaDateTimeToIso('2026-11-21', `${String(hour).padStart(2, '0')}:${minute}`)
  for (const hour of [2, 5, 23]) {
    const lateOrEarly = event({ starts_at: at(hour), ends_at: agendaDateTimeToIso('2026-11-21', `${String(hour).padStart(2, '0')}:30`) })
    assert.equal(agendaEventSlotForDay(lateOrEarly, '2026-11-21', slots), `${String(hour).padStart(2, '0')}:00`)
    assert.equal(slots.filter((slot) => agendaEventSlotForDay(lateOrEarly, '2026-11-21', slots) === slot).length, 1)
  }

  const overnight = event({ starts_at: at(23), ends_at: agendaDateTimeToIso('2026-11-22', '02:00') })
  assert.equal(agendaEventSlotForDay(overnight, '2026-11-21', slots), '23:00')
  assert.equal(agendaEventSlotForDay(overnight, '2026-11-22', slots), '00:00')
  assert.equal(agendaEventSlotForDay(overnight, '2026-11-23', slots), null)

  const allDay = event({ all_day: true, starts_at: at(9), ends_at: agendaDateTimeToIso('2026-11-22', '10:00') })
  assert.equal(agendaEventSlotForDay(allDay, '2026-11-21', slots), '00:00')
  assert.equal(agendaEventSlotForDay(allDay, '2026-11-22', slots), '00:00')
})

test('eventos são agrupados no dia de Brasília mesmo perto da virada UTC', () => {
  assert.equal(agendaDateKey('2026-11-20T02:59:59.999Z'), '2026-11-19')
  assert.equal(agendaDateKey('2026-11-20T03:00:00.000Z'), '2026-11-20')
  assert.deepEqual(agendaWeekDays('2026-11-19').slice(0, 2), ['2026-11-15', '2026-11-16'])
})

test('datas e horários do formulário são convertidos de Brasília para UTC e datas inválidas são rejeitadas', () => {
  assert.equal(agendaDateTimeToIso('2026-11-20', '09:30'), '2026-11-20T12:30:00.000Z')
  assert.throws(() => agendaDateTimeToIso('2026-02-30', '09:30'), /Data ou horário inválido/)
  assert.throws(() => agendaDateTimeToIso('2026-11-20', '25:00'), /Data ou horário inválido/)
})

test('filtros de status, responsável, contato e pesquisa são combinados sem vazar outra empresa', () => {
  const events = [
    event(),
    event({ id: 'completed', status: 'completed' }),
    event({ id: 'other-seller', assigned_user_id: 'seller-b' }),
    event({ id: 'no-assignee', assigned_user_id: null, contact_id: null }),
    event({ id: 'foreign', company_id: 'company-b' }),
  ]
  const visible = scopeAgendaEvents(events, admin)
  assert.deepEqual(filterAgendaEvents(visible, {
    status: 'scheduled', assignedUserId: 'seller-a', contactId: 'contact-a', search: 'REUNIÃO',
  }, [{ id: 'contact-a', name: 'Cliente A' }], [{ id: 'service-a', name: 'Plano A' }]).map((row) => row.id), ['event-a'])
  assert.deepEqual(filterAgendaEvents(scopeAgendaEvents(events, seller), {
    status: 'all', assignedUserId: 'all', contactId: 'all', search: '',
  }, [], []).map((row) => row.id), ['event-a', 'completed'])
  assert.deepEqual(filterAgendaEvents(visible, {
    status: 'all', assignedUserId: 'unassigned', contactId: 'all', search: '',
  }, [], []).map((row) => row.id), ['no-assignee'])
})
