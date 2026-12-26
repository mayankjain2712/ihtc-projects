import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { request } from 'node:http'
import { createTaskStore } from '../src/tasks.js'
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
    assert.match(await res.text(), /^\{"error":"[^"]+"\}$/)
    assert.deepEqual(await (await globalThis.fetch(url)).json(), expected)
  }
})

test('IHTC-4 AC8: PATCH preserves creation order across page boundaries', async t => {
  const app = await startApp(t)
  for (const title of ['one', 'two']) await fetch(app, '/api/tasks', 'POST', { title })
  const updated = await fetch(app, '/api/tasks/1', 'PATCH', { completed: true })
  assert.equal(updated.status, 200)
  const first = { id: '1', title: 'one', completed: true }
  assert.deepEqual(await updated.json(), first)
  const pages = [[first], [{ id: '2', title: 'two', completed: false }], [], []]
  for (const [offset, expected] of pages.entries()) {
    const res = await fetch(app, `/api/tasks?limit=1&offset=${offset}`)
    assert.equal(res.headers.get('x-total-count'), '2')
    assert.deepEqual(await res.json(), expected)
  }
})

test('AC6: store validates a snapshot and returns independent copies', () => {
  const store = createTaskStore()
  let reads = 0
  const task = store.create({ title: 'one', get completed() { return ++reads === 1 ? true : 'invalid' } })
  assert.ok(task)
  assert.equal(reads, 1)
  task.title = 'changed'
  const copy = store.get(task.id)
  assert.ok(copy)
  copy.completed = false
  store.list({ limit: 1, offset: 0 })[0].title = 'changed'
  assert.deepEqual(store.get(task.id), { id: '1', title: 'one', completed: true })
})

test('AC9: default stores are isolated and HEAD mirrors conditional GET', async t => {
  const app = await startApp(t)
  const other = await startApp(t)
  await fetch(app, '/api/tasks', 'POST', { title: 'one' })
  assert.deepEqual(await (await fetch(other, '/api/tasks')).json(), [])
  for (const path of ['/api/tasks', '/api/tasks/1']) {
    const get = await fetch(app, path)
    const head = await fetch(app, path, 'HEAD')
    for (const header of ['content-type', 'content-length', 'x-total-count']) {
      assert.equal(head.headers.get(header), get.headers.get(header))
    }
    await get.json()
    for (const method of ['GET', 'HEAD']) {
      const req = request({ host: '127.0.0.1', port: portOf(app), method, path,
        headers: { 'If-None-Match': '*' } })
      req.end()
      const [res] = await once(req, 'response')
      res.resume()
      assert.equal(res.statusCode, 304)
    }
  }
})
