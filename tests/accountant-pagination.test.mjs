import test from 'node:test'
import assert from 'node:assert/strict'
import { getAccountantPagination, parseAccountantPage, summarizeAccountantRelationships } from '../lib/accountant-pagination.mjs'

test('contador pagination bounds pages and preserves the total record count', () => {
  assert.equal(parseAccountantPage('2'), 2)
  assert.equal(parseAccountantPage(['3', '4']), 3)
  assert.equal(parseAccountantPage('0'), 1)
  assert.equal(parseAccountantPage('3x'), 1)
  assert.deepEqual(getAccountantPagination(9, 104), {
    page: 3,
    pageSize: 50,
    totalCount: 104,
    totalPages: 3,
    from: 100,
    to: 149,
    firstRecord: 101,
    lastRecord: 104,
  })
})

test('relationship summary counts a narrow projection with and without the optional schema', () => {
  const rows = [{ relationship_type: 'lead' }, { relationship_type: 'partner' }, { relationship_type: null }, { relationship_type: 'other' }]
  assert.deepEqual(summarizeAccountantRelationships(rows, true), { all: 4, lead: 1, partner: 1, unclassified: 2 })
  assert.deepEqual(summarizeAccountantRelationships([{ id: '1' }, { id: '2' }], false), { all: 2, lead: 0, partner: 0, unclassified: 2 })
})
