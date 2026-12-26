import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { test } from 'node:test'
import express from 'express'
import { handleError } from '../src/errors.js'
import { createTaskStore } from '../src/tasks.js'
import { fetch, portOf, startApp } from './http.js'

/** @typedef {import('../src/tasks.js').Task} Task */
/** @typedef {import('node:http').Server} Server */

const BODY_LIMIT = 16384

/** @param {Response} res @returns {Promise<Task>} */
async function readTask(res) {
  return /** @type {Promise<Task>} */ (res.json())
}

/** @param {Server} app @param {string} title @param {boolean} [completed] */
async function createTask(app, title, completed) {
  const res = await fetch(app, '/api/tasks', 'POST', { title, completed })
  assert.equal(res.status, 201)
  return readTask(res)
}

/** @param {Response} res @param {number} status @param {string} [message] */
async function assertError(res, status, message) {
  assert.equal(res.status, status)
  const body = /** @type {{ error: string }} */ (await res.json())
  assert.deepEqual(Object.keys(body), ['error'])
  assert.equal(typeof body.error, 'string')
  if (message) assert.equal(body.error, message)
}

/** Pads valid JSON with whitespace to an exact byte size. @param {number} bytes */
const paddedBody = (bytes) => '{"title":"Sized"}'.padEnd(bytes, ' ')

test('IHTC-4-AC-1: PATCH updates title, completed, or both and returns 200', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Initial')
  const steps = [
    { patch: { title: 'Renamed' }, expected: { id, title: 'Renamed', completed: false } },
    { patch: { completed: true }, expected: { id, title: 'Renamed', completed: true } },
    { patch: { title: 'Both', completed: false }, expected: { id, title: 'Both', completed: false } },
  ]
  for (const { patch, expected } of steps) {
    const res = await fetch(app, `/api/tasks/${id}`, 'PATCH', patch)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), expected)
  }
})

test('IHTC-4-AC-2: omitted fields retain values and id never changes', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Keep my values', true)
  const res = await fetch(app, `/api/tasks/${id}`, 'PATCH', { title: 'Title only' })
  assert.deepEqual(await res.json(), { id, title: 'Title only', completed: true })
  await assertError(await fetch(app, `/api/tasks/${id}`, 'PATCH', { id: '99' }), 400)
})

test('IHTC-4-AC-3: title is trimmed and must be 1-200 characters after trimming', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Trim test')
  for (const title of ['  Padded  ', 'a', 'a'.repeat(200)]) {
    const res = await fetch(app, `/api/tasks/${id}`, 'PATCH', { title })
    assert.equal(res.status, 200)
    assert.equal((await readTask(res)).title, title.trim())
  }
  for (const title of ['', '   ', 'a'.repeat(201), 123, null]) {
    await assertError(await fetch(app, `/api/tasks/${id}`, 'PATCH', { title }), 400)
  }
})

test('IHTC-4-AC-4: completed accepts only JSON booleans', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Bool test')
  for (const completed of ['true', 'false', 1, 0, null, {}, []]) {
    await assertError(await fetch(app, `/api/tasks/${id}`, 'PATCH', { completed }), 400)
  }
})

test('IHTC-4-AC-5: malformed PATCH shapes return 400', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Shape test')
  const payloads = [{}, { unknown: 'x' }, { '': 1 }, { title: 'Ok', extra: 1 }, [], null, 1, '{bad', '']
  for (const payload of payloads) {
    await assertError(await fetch(app, `/api/tasks/${id}`, 'PATCH', payload), 400)
  }
})

test('IHTC-4-AC-5: body limit accepts exactly 16384 bytes and rejects 16385', async (t) => {
  const app = await startApp(t)
  const atLimit = await fetch(app, '/api/tasks', 'POST', paddedBody(BODY_LIMIT))
  assert.equal(atLimit.status, 201)
  const over = await fetch(app, '/api/tasks', 'POST', paddedBody(BODY_LIMIT + 1))
  await assertError(over, 413, 'Request body too large')
})

test('IHTC-4-AC-5: unfinished oversized stream is rejected and closed', { timeout: 5000 }, async (t) => {
  const app = await startApp(t)
  const req = request({
    port: portOf(app),
    host: '127.0.0.1',
    path: '/api/tasks',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  })
  t.after(() => req.destroy())
  req.on('error', () => {})
  const closed = once(req, 'close')
  req.write('x'.repeat(BODY_LIMIT + 1))
  // The request is deliberately never ended.
  const [res] = await once(req, 'response')
  assert.equal(res.statusCode, 413)
  assert.equal(res.headers.connection, 'close')
  res.resume()
  await closed
  assert.equal(req.socket?.destroyed, true)
})

test('IHTC-4-AC-5: a client abort mid-body leaves the server running', { timeout: 5000 }, async (t) => {
  const app = await startApp(t)
  const req = request({
    port: portOf(app),
    host: '127.0.0.1',
    path: '/api/tasks',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  })
  t.after(() => req.destroy())
  req.on('error', () => {})
  const received = once(app, 'request')
  req.write('{"title":')
  const [serverReq] = await received
  const closed = new Promise((resolve) => serverReq.once('close', resolve))
  req.destroy()
  await closed
  assert.deepEqual(await (await fetch(app, '/api/tasks')).json(), [])
  assert.equal((await fetch(app, '/health')).status, 200)
})

test('IHTC-4-AC-5: non-JSON Content-Type is rejected with 415', async (t) => {
  const app = await startApp(t)
  const res = await globalThis.fetch(`http://127.0.0.1:${portOf(app)}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: '{"title":"Plain"}',
  })
  await assertError(res, 415, 'Content-Type must be application/json')
})

test('IHTC-4-AC-6: updates are atomic when any supplied field is invalid', async (t) => {
  const app = await startApp(t)
  const task = await createTask(app, 'Atomic original')
  const patch = { title: 'Should not persist', completed: 'yes' }
  await assertError(await fetch(app, `/api/tasks/${task.id}`, 'PATCH', patch), 400)
  assert.deepEqual(await (await fetch(app, `/api/tasks/${task.id}`)).json(), task)
})

test('IHTC-4-AC-6: the store rejects invalid fields without mutating', () => {
  const store = createTaskStore()
  const task = store.create({ title: 'Guarded', completed: false })
  assert.ok(task)
  const badPatch = /** @type {import('../src/tasks.js').TaskPatch} */ ({ title: 'New', id: '99' })
  assert.throws(() => store.update(task.id, badPatch), TypeError)
  assert.deepEqual(store.get(task.id), task)
})

test('IHTC-4-AC-7: validates payload before lookup; unknown or malformed ID returns 404', async (t) => {
  const app = await startApp(t)
  await assertError(await fetch(app, '/api/tasks/missing', 'PATCH', {}), 400)
  await assertError(await fetch(app, '/api/tasks/%', 'PATCH', {}), 400)
  for (const path of ['/api/tasks/missing', '/api/tasks/%']) {
    await assertError(await fetch(app, path, 'PATCH', { title: 'Valid' }), 404, 'Task not found')
    await assertError(await fetch(app, path), 404, 'Task not found')
  }
})

test('IHTC-4-AC-8: updated values appear in single-task and task-list responses', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'List visibility')
  await fetch(app, `/api/tasks/${id}`, 'PATCH', { title: 'Visible', completed: true })
  const expected = { id, title: 'Visible', completed: true }
  assert.deepEqual(await (await fetch(app, `/api/tasks/${id}`)).json(), expected)
  assert.deepEqual(await (await fetch(app, '/api/tasks')).json(), [expected])
})

test('IHTC-4-AC-8: task list is paginated and bounded', async (t) => {
  const store = createTaskStore()
  for (let i = 1; i <= 101; i++) store.create({ title: `Task ${i}`, completed: false })
  const app = await startApp(t, store)
  const first = await fetch(app, '/api/tasks')
  assert.equal(first.headers.get('x-total-count'), '101')
  assert.equal(/** @type {Task[]} */ (await first.json()).length, 100)
  const second = await fetch(app, '/api/tasks?limit=2&offset=99')
  const ids = /** @type {Task[]} */ (await second.json()).map((task) => task.id)
  assert.deepEqual(ids, ['100', '101'])
  for (const query of ['limit=0', 'limit=101', 'limit=x', 'limit=1&limit=2', 'offset=-1']) {
    await assertError(await fetch(app, `/api/tasks?${query}`), 400)
  }
})

test('IHTC-4-AC-9: existing routes keep their responses, headers and exact paths', async (t) => {
  const app = await startApp(t)
  for (const path of ['/', '/health']) {
    const res = await fetch(app, path)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.equal(res.headers.get('x-powered-by'), null)
    assert.equal(res.headers.get('etag'), null)
    const denied = await fetch(app, path, 'OPTIONS')
    assert.equal(denied.headers.get('allow'), 'GET, HEAD')
    await assertError(denied, 405, 'Method not allowed')
  }
  for (const path of ['/Health', '/health/', '/api/tasks/', '/api/tasks/1/x']) {
    await assertError(await fetch(app, path), 404, 'Not found')
  }
  const conditional = request({ host: '127.0.0.1', port: portOf(app), path: '/health',
    headers: { 'If-None-Match': '*' },
  })
  conditional.end()
  const [response] = await once(conditional, 'response')
  response.resume()
  assert.equal(response.statusCode, 200)
})

test('IHTC-4-AC-9: HEAD mirrors GET without a body and 405 lists allowed methods', async (t) => {
  const app = await startApp(t)
  await createTask(app, 'Head test')
  for (const path of ['/', '/health', '/api/tasks', '/api/tasks/1']) {
    const res = await fetch(app, path, 'HEAD')
    assert.equal(res.status, 200)
    assert.equal(await res.text(), '')
  }
  assert.equal((await fetch(app, '/api/tasks/2', 'HEAD')).status, 404)
  const list = await fetch(app, '/api/tasks', 'DELETE')
  assert.equal(list.headers.get('allow'), 'GET, HEAD, POST')
  await assertError(list, 405, 'Method not allowed')
  const item = await fetch(app, '/api/tasks/1', 'DELETE')
  assert.equal(item.headers.get('allow'), 'GET, HEAD, PATCH')
  await assertError(item, 405, 'Method not allowed')
})

test('IHTC-4-AC-10: POST rejects invalid payloads', async (t) => {
  const app = await startApp(t)
  const payloads = [{}, { completed: true }, { title: '   ' }, { title: 'Ok', completed: 'no' },
    { title: 'Ok', '': 1 }, { title: 'Ok', extra: 1 }, null, [], 1, '{bad']
  for (const payload of payloads) {
    await assertError(await fetch(app, '/api/tasks', 'POST', payload), 400)
  }
})

test('IHTC-4-AC-10: a full store returns 507 and stores nothing', async (t) => {
  const store = createTaskStore({ maxTasks: 1 })
  const app = await startApp(t, store)
  await createTask(app, 'Only one')
  const res = await fetch(app, '/api/tasks', 'POST', { title: 'Overflow' })
  await assertError(res, 507, 'Task store capacity reached')
  assert.equal(store.count(), 1)
  const updated = await fetch(app, '/api/tasks/1', 'PATCH', { completed: true })
  assert.equal(updated.status, 200)
  assert.deepEqual(await updated.json(), { id: '1', title: 'Only one', completed: true })
})

test('IHTC-4-AC-10: unexpected errors return a generic 500', async (t) => {
  const store = createTaskStore()
  store.get = () => {
    throw Error('secret detail')
  }
  const app = await startApp(t, store)
  await assertError(await fetch(app, '/api/tasks/1'), 500, 'Internal server error')
})

test('IHTC-4-AC-10: errors after headers are sent terminate the response', { timeout: 5000 }, async (t) => {
  const partial = express()
  let trigger = () => {}
  const ready = new Promise(resolve => { trigger = () => resolve(undefined) })
  partial.get('/', async (_req, res) => {
    res.write('partial')
    await ready
    throw Error('late failure')
  })
  partial.use(handleError)
  const server = createServer(partial)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const response = await fetch(server, '/')
  assert.equal(response.status, 200)
  trigger()
  await assert.rejects(response.text(), /terminated/)
})
