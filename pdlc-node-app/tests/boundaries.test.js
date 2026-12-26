import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { test } from 'node:test'
import { fetch, portOf, startApp } from './http.js'

test('IHTC-4 AC3,5,6: PATCH validates UTF-8 bytes and code points atomically', async t => {
  const app = await startApp(t)
  const url = `http://127.0.0.1:${portOf(app)}/api/tasks/1`
  await fetch(app, '/api/tasks', 'POST', { title: 'initial' })
  const title = '😀'.repeat(200)
  const json = JSON.stringify({ title })
  const body = json + ' '.repeat(16384 - Buffer.byteLength(json))
  const headers = { 'Content-Type': 'application/json; charset=UTF-8' }
  const valid = await globalThis.fetch(url, { method: 'PATCH', headers, body })
  assert.equal(valid.status, 200)
  const expected = { id: '1', title, completed: false }
  assert.deepEqual(await valid.json(), expected)
  const corrupt = Buffer.from('{"title":"x"}')
  corrupt[10] = 255
  const cases = [
    { body: corrupt, headers, status: 400 },
    { body: Buffer.from('{"completed":true}'), headers: {}, status: 415 },
    { body: '{}', headers: { 'Content-Type': 'application/json;broken' }, status: 415 },
    { body: JSON.stringify({ title: title + '😀' }), headers, status: 400 },
    { body: '{"completed":true}' + ' '.repeat(16385 - Buffer.byteLength('{"completed":true}')), headers, status: 413 },
  ]
  for (const entry of cases) {
    const res = await globalThis.fetch(url, { method: 'PATCH', headers: entry.headers, body: entry.body })
    assert.equal(res.status, entry.status)
    await res.json()
    assert.deepEqual(await (await globalThis.fetch(url)).json(), expected)
  }
})

test('IHTC-4 AC8: PATCH preserves creation order across page boundaries', async t => {
  const app = await startApp(t)
  for (const title of ['one', 'two']) await fetch(app, '/api/tasks', 'POST', { title })
  const updated = await fetch(app, '/api/tasks/1', 'PATCH', { completed: true })
  assert.equal(updated.status, 200)
  const pages = [[await updated.json()], [{ id: '2', title: 'two', completed: false }], [], []]
  for (const [offset, expected] of pages.entries()) {
    const res = await fetch(app, `/api/tasks?limit=1&offset=${offset}`)
    assert.equal(res.headers.get('x-total-count'), '2')
    assert.deepEqual(await res.json(), expected)
  }
})
