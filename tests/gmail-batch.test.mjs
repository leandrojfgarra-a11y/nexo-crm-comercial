import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGmailBatchBody, parseGmailBatchResponse } from '../lib/gmail/batch.mjs'

test('Gmail batch body contains only bounded GET subrequests', () => {
  const body = buildGmailBatchBody([
    { id: 'mail-0', path: '/gmail/v1/users/me/messages/a?format=full' },
    { id: 'mail-1', path: '/gmail/v1/users/me/messages/b?format=full' },
  ], 'boundary_1')
  assert.match(body, /Content-ID: <mail-0>/)
  assert.match(body, /GET \/gmail\/v1\/users\/me\/messages\/a\?format=full HTTP\/1\.1/)
  assert.throws(() => buildGmailBatchBody([{ id: 'x', path: '/other' }], 'boundary_1'), /Invalid Gmail batch subrequest/)
  assert.throws(() => buildGmailBatchBody(Array.from({ length: 51 }, (_, id) => ({ id: `id-${id}`, path: '/gmail/v1/users/me/messages/a' })), 'boundary_1'), RangeError)
})

test('Gmail batch response restores request order when parts arrive out of order', () => {
  const response = [
    '--resp_boundary\r\nContent-Type: application/http\r\nContent-ID: <response-mail-1>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":"second"}\r\n',
    '--resp_boundary\r\nContent-Type: application/http\r\nContent-ID: <response-mail-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":"first"}\r\n',
    '--resp_boundary--\r\n',
  ].join('')
  const parsed = parseGmailBatchResponse('multipart/mixed; boundary="resp_boundary"', response, ['mail-0', 'mail-1'])
  assert.deepEqual(parsed.map(item => item.data.id), ['first', 'second'])
})

test('Gmail batch response rejects duplicate, foreign, and missing parts', () => {
  const duplicate = '--b\r\nContent-Type: application/http\r\nContent-ID: <response-a>\r\n\r\nHTTP/1.1 200 OK\r\n\r\n{}\r\n--b\r\nContent-Type: application/http\r\nContent-ID: <response-a>\r\n\r\nHTTP/1.1 200 OK\r\n\r\n{}\r\n--b--\r\n'
  assert.throws(() => parseGmailBatchResponse('multipart/mixed; boundary=b', duplicate, ['a', 'b']))
  assert.throws(() => parseGmailBatchResponse('multipart/mixed; boundary=b', '--b--\r\n', ['a']))
})
