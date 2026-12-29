import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { test } from 'node:test'
import { createTaskStore, TASK_FIELDS } from '../src/tasks.js'
import { fetch, portOf, startApp } from './http.js'

/** @typedef {import('node:http').Server} Server */

const INVALID = { error: 'Invalid fields parameter' }
const NOT_FOUND = { error: 'Task not found' }
const ALL_FIELDS = ['id', 'title', 'completed']

/** @param {Server} app @param {string} title @param {boolean} [completed] */
async function createTask(app, title, completed = false) {
  const res = await fetch(app, '/api/tasks', 'POST', { title, completed })
  assert.equal(res.status, 201)
  return /** @type {Promise<{ id: string, title: string, completed: boolean }>} */ (res.json())
}

/** @param {Server} app @param {string} path @param {number} status @param {unknown} body */
async function assertJson(app, path, status, body) {
  const res = await fetch(app, path)
  assert.equal(res.status, status, path)
  assert.deepEqual(await res.json(), body, path)
}

/** @param {string[]} items @returns {string[][]} every non-empty ordering of every subset */
function orderings(items) {
  if (items.length === 0) return []
  return items.flatMap((item, i) => {
    const rest = items.filter((_, j) => j !== i)
    return [[item], ...orderings(rest).map((tail) => [item, ...tail])]
  })
}

test('the shared public task field list cannot be widened by an importer', () => {
  assert.ok(Object.isFrozen(TASK_FIELDS))
  assert.deepEqual(TASK_FIELDS, ALL_FIELDS)
})

test('IHTC-6-AC-1: omitting fields returns the full task and preserves values', async (t) => {
  const app = await startApp(t)
  const task = await createTask(app, 'Überprüfung 日本語 ✅')
  assert.equal(typeof task.id, 'string')
  await assertJson(app, `/api/tasks/${task.id}`, 200, { id: task.id, title: 'Überprüfung 日本語 ✅', completed: false })
  await assertJson(app, `/api/tasks/${task.id}?other=1`, 200, task)
})

test('IHTC-6-AC-2: every allowed field combination in any order returns exactly those fields', async (t) => {
  const app = await startApp(t)
  const task = await createTask(app, 'Review PR', true)
  const combos = orderings(ALL_FIELDS)
  assert.equal(combos.length, 15)
  for (const names of combos) {
    const expected = Object.fromEntries(names.map((name) => [name, task[/** @type {keyof typeof task} */ (name)]]))
    await assertJson(app, `/api/tasks/${task.id}?fields=${names.join(',')}`, 200, expected)
  }
})

test('IHTC-6-AC-2: false and Unicode values survive selection and id is omitted unless selected', async (t) => {
  const app = await startApp(t)
  const task = await createTask(app, 'ünï ✅')
  await assertJson(app, `/api/tasks/${task.id}?fields=completed`, 200, { completed: false })
  await assertJson(app, `/api/tasks/${task.id}?fields=title`, 200, { title: 'ünï ✅' })
})

test('IHTC-6-AC-2: query is decoded once, encoded commas work and names are trimmed', async (t) => {
  const app = await startApp(t)
  const task = await createTask(app, 'Trim me')
  const expected = { title: 'Trim me', completed: false }
  await assertJson(app, `/api/tasks/${task.id}?fields=title%2Ccompleted`, 200, expected)
  await assertJson(app, `/api/tasks/${task.id}?fields=%20title%20,%20completed%20`, 200, expected)
  await assertJson(app, `/api/tasks/${task.id}?fields=%09title%09%2C%0Acompleted`, 200, expected)
  await assertJson(app, `/api/tasks/${task.id}?fields=title%252Ccompleted`, 400, INVALID)
  await assertJson(app, `/api/tasks/${task.id}?fields=id&unrelated=x&fields%5B%5D=y`, 200, { id: task.id })
})

test('IHTC-6-AC-3: empty, malformed, unknown, repeated and wrongly cased fields return 400', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Invalid inputs')
  const bad = [
    'fields=', 'fields', 'fields=%20%20', 'fields=%09', 'fields=title,', 'fields=,title', 'fields=title,,id',
    'fields=,', 'fields=title,title', 'fields=title,%20title%20', 'fields=id&fields=title', 'fields=title&fields=',
    'fields=Title', 'fields=ID', 'fields=COMPLETED', 'fields=*', 'fields=title,*', 'fields=owner',
    'fields=title,owner', 'fields=owner,title', 'fields=id,title,completed,extra',
  ]
  for (const query of bad) {
    const path = `/api/tasks/${id}?${query}`
    const res = await fetch(app, path)
    assert.equal(res.status, 400, path)
    assert.deepEqual(await res.json(), INVALID, path)
  }
})

test('IHTC-6-AC-3: inherited and internal property names are never exposed', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Prototype names')
  const names = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'prototype', 'length']
  for (const name of names) {
    await assertJson(app, `/api/tasks/${id}?fields=${name}`, 400, INVALID)
    await assertJson(app, `/api/tasks/${id}?fields=title,${name}`, 400, INVALID)
  }
})

test('IHTC-6-AC-4: invalid fields return 400 before task lookup, even for a missing task', async (t) => {
  const store = createTaskStore()
  let lookups = 0
  const get = store.get.bind(store)
  store.get = (id) => {
    lookups += 1
    return get(id)
  }
  const app = await startApp(t, store)
  await assertJson(app, '/api/tasks/missing?fields=owner', 400, INVALID)
  await assertJson(app, '/api/tasks/%E0%A4%A?fields=', 400, INVALID)
  assert.equal(lookups, 0)
})

test('IHTC-6-AC-4: valid or omitted fields keep 404 for unknown and malformed IDs', async (t) => {
  const app = await startApp(t)
  for (const path of ['/api/tasks/missing', '/api/tasks/missing?fields=title', '/api/tasks/%E0%A4%A',
    '/api/tasks/%E0%A4%A?fields=id', '/api/tasks/%?fields=title,completed']) {
    await assertJson(app, path, 404, NOT_FOUND)
  }
})

test('IHTC-6-AC-4: an encoded existing ID resolves to the task', async (t) => {
  const app = await startApp(t)
  const task = await createTask(app, 'Encoded id')
  assert.equal(task.id, '1')
  await assertJson(app, '/api/tasks/%31', 200, task)
  await assertJson(app, '/api/tasks/%31?fields=title', 200, { title: 'Encoded id' })
})

test('IHTC-6-AC-5: selection is read-only and reflects the latest PATCH values', async (t) => {
  const app = await startApp(t)
  const first = await createTask(app, 'First')
  const second = await createTask(app, 'Second', true)
  await assertJson(app, '/api/tasks', 200, [first, second])
  await assertJson(app, `/api/tasks/${first.id}?fields=title`, 200, { title: 'First' })
  await assertJson(app, `/api/tasks/${first.id}`, 200, first)
  const patched = await fetch(app, `/api/tasks/${first.id}`, 'PATCH', { title: 'Renamed', completed: true })
  assert.equal(patched.status, 200)
  await assertJson(app, `/api/tasks/${first.id}?fields=title,completed`, 200, { title: 'Renamed', completed: true })
  await assertJson(app, `/api/tasks/${second.id}?fields=id,title`, 200, { id: second.id, title: 'Second' })
  await assertJson(app, `/api/tasks/${second.id}`, 200, second)
  await assertJson(app, '/api/tasks?fields=title', 200, [
    { id: first.id, title: 'Renamed', completed: true }, second,
  ])
})

/**
 * Raw HTTP request so the client adds no cache headers and the wire bytes are visible.
 * @param {Server} app @param {string} path @param {string} method @param {Record<string, string>} [headers]
 */
async function raw(app, path, method, headers = {}) {
  const socket = connect(portOf(app), '127.0.0.1')
  socket.setTimeout(5000, () => socket.destroy(Error('HTTP response timeout')))
  const extra = Object.entries(headers).map(([key, value]) => key + ': ' + value)
  socket.write([`${method} ${path} HTTP/1.1`, 'Host: localhost', 'Connection: close', ...extra, '', ''].join('\r\n'))
  let wire = ''
  for await (const chunk of socket.setEncoding('latin1')) wire += chunk
  return parseResponse(wire)
}

/** Latin-1 preserves one character per wire byte. @param {string} wire */
function parseResponse(wire) {
  const end = wire.indexOf('\r\n\r\n')
  assert.ok(end > 0, 'missing HTTP header terminator')
  const [statusLine, ...lines] = wire.slice(0, end).split('\r\n')
  assert.match(statusLine, /^HTTP\/1\.1 \d{3} /)
  const headers = Object.fromEntries(lines.map(line => {
    const i = line.indexOf(':')
    return [line.slice(0, i).toLowerCase(), line.slice(i + 1).trim()]
  }))
  return { status: Number(statusLine.split(' ')[1]), headers, bytes: wire.length - end - 4 }
}

/** @param {Record<string, unknown>} headers */
function stable(headers) {
  const { date, connection, 'keep-alive': keepAlive, ...rest } = headers
  void date, connection, keepAlive
  return rest
}

test('IHTC-6-AC-6: HEAD mirrors GET status and every stable header and sends no body bytes', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Head request')
  const paths = [`/api/tasks/${id}`, `/api/tasks/${id}?fields=title`, `/api/tasks/${id}?fields=owner`, '/api/tasks/nope']
  for (const path of paths) {
    const get = await raw(app, path, 'GET')
    const head = await raw(app, path, 'HEAD')
    assert.equal(head.status, get.status, path)
    assert.deepEqual(stable(head.headers), stable(get.headers), path)
    assert.equal(head.bytes, 0, path)
    assert.ok(get.bytes > 0, path)
  }
})

test('IHTC-6-AC-6: conditional headers behave the same with and without fields', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Conditional')
  const future = new Date(Date.now() + 1e6).toUTCString()
  // Baseline Express behavior, independent of `fields`: no ETag, `*` matches, no Last-Modified to compare.
  const conditions = [[{ 'If-None-Match': '*' }, 304], [{ 'If-Modified-Since': future }, 200], [{}, 200]]
  for (const [headers, status] of /** @type {[Record<string, string>, number][]} */ (conditions)) {
    for (const path of [`/api/tasks/${id}`, `/api/tasks/${id}?fields=id`]) {
      const get = await raw(app, path, 'GET', headers)
      const head = await raw(app, path, 'HEAD', headers)
      assert.equal(get.status, status, path)
      assert.equal(head.status, status, path)
      assert.equal(get.headers.etag, undefined)
      assert.deepEqual(stable(head.headers), stable(get.headers), path)
      assert.equal(head.bytes, 0, path)
      if (status === 304) assert.equal(get.bytes, 0, path)
    }
  }
})

test('IHTC-6-AC-3: other query parameters, however many, never hide an invalid fields value', async (t) => {
  const app = await startApp(t)
  const { id } = await createTask(app, 'Many params')
  const noise = Array.from({ length: 1000 }, (_, i) => `p${i}=1`).join('&')
  await assertJson(app, `/api/tasks/${id}?${noise}&fields=owner`, 400, INVALID)
  await assertJson(app, `/api/tasks/${id}?fields=id&${noise}&fields=title`, 400, INVALID)
  await assertJson(app, `/api/tasks/${id}?${noise}&fields=id`, 200, { id })
})

test('IHTC-6-AC-6: unexpected failures return a generic 500 for GET and HEAD, with and without fields', async (t) => {
  const store = createTaskStore()
  store.get = () => {
    throw Error('secret detail')
  }
  const app = await startApp(t, store)
  for (const path of ['/api/tasks/1', '/api/tasks/1?fields=title']) {
    const get = await fetch(app, path)
    assert.equal(get.status, 500)
    assert.deepEqual(await get.json(), { error: 'Internal server error' })
    const head = await raw(app, path, 'HEAD')
    const rawGet = await raw(app, path, 'GET')
    assert.equal(rawGet.status, 500)
    assert.deepEqual(stable(head.headers), stable(rawGet.headers), path)
    assert.equal(head.status, 500)
    assert.equal(head.bytes, 0)
  }
})
