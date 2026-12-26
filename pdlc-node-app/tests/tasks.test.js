import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { URL } from 'node:url'
import { test, before, after } from 'node:test'
import { once } from 'node:events'
import { fetch } from './http.js'
import { createApp } from '../src/app.js'

/** @typedef {{ id: string, title: string, completed: boolean }} Task */

const app = createApp()
before(async () => {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
})
after(() => app.close())

/** @param {string} title @param {boolean} [completed] @returns {Promise<Task>} */
async function createTask(title, completed) {
  const payload = completed === undefined ? { title } : { title, completed }
  const res = await fetch(app, '/api/tasks', 'POST', payload)
  assert.equal(res.status, 201)
  return /** @type {Promise<Task>} */ (res.json())
}

/** @param {Response} res @returns {Promise<Task>} */
async function readTask(res) {
  return /** @type {Promise<Task>} */ (res.json())
}

/** @param {Response} res @returns {Promise<{ error: string }>} */
async function readError(res) {
  return /** @type {Promise<{ error: string }>} */ (res.json())
}

test('IHTC-4-AC-1: PATCH updates title, completed, or both and returns 200', async () => {
  const task = await createTask('Initial task')

  const resTitle = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: 'Renamed task' })
  assert.equal(resTitle.status, 200)
  assert.deepEqual(await resTitle.json(), { id: task.id, title: 'Renamed task', completed: false })

  const resDone = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { completed: true })
  assert.equal(resDone.status, 200)
  assert.deepEqual(await resDone.json(), { id: task.id, title: 'Renamed task', completed: true })

  const resBoth = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', {
    title: 'Complete PR review validation',
    completed: false,
  })
  assert.equal(resBoth.status, 200)
  assert.deepEqual(await resBoth.json(), {
    id: task.id,
    title: 'Complete PR review validation',
    completed: false,
  })
})

test('IHTC-4-AC-2: omitted fields retain values and id never changes', async () => {
  const task = await createTask('Keep my values', true)
  const res = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: 'Updated title only' })
  assert.equal(res.status, 200)
  const updated = await readTask(res)
  assert.equal(updated.id, task.id)
  assert.equal(updated.title, 'Updated title only')
  assert.equal(updated.completed, true)
})

test('IHTC-4-AC-3: title is trimmed and must be 1-200 characters after trimming', async () => {
  const task = await createTask('Trim test')

  const trimmed = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: '  Padded title  ' })
  assert.equal(trimmed.status, 200)
  assert.equal((await readTask(trimmed)).title, 'Padded title')

  const maxTitle = 'a'.repeat(200)
  const atLimit = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: maxTitle })
  assert.equal(atLimit.status, 200)
  assert.equal((await readTask(atLimit)).title, maxTitle)

  for (const badTitle of ['', '   ', 'a'.repeat(201), 123, null]) {
    const res = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: badTitle })
    assert.equal(res.status, 400)
    const body = await readError(res)
    assert.equal(typeof body.error, 'string')
  }
})

test('IHTC-4-AC-4: completed accepts only JSON booleans', async () => {
  const task = await createTask('Bool test')

  for (const badCompleted of ['true', 'false', 1, 0, null, {}, []]) {
    const res = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { completed: badCompleted })
    assert.equal(res.status, 400)
    const body = await readError(res)
    assert.equal(typeof body.error, 'string')
  }
})

test('IHTC-4-AC-5: empty objects, unknown fields, empty-key, arrays, null, and malformed JSON return 400', async () => {
  const task = await createTask('Shape test')

  const badPayloads = [{}, { unknown: 'x' }, { '': 1 }, { title: 'Ok', extra: 1 }, [], null, '{bad json']
  for (const payload of badPayloads) {
    const res = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', payload)
    assert.equal(res.status, 400)
    const body = await readError(res)
    assert.equal(typeof body.error, 'string')
  }

  const oversize = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: 'x'.repeat(20000) })
  assert.equal(oversize.status, 413)
  assert.deepEqual(await oversize.json(), { error: 'Request body too large' })
})

test('IHTC-4-AC-6: updates are atomic when any supplied field is invalid', async () => {
  const task = await createTask('Atomic original', false)

  const res = await fetch(app, `/api/tasks/${task.id}`, 'PATCH', {
    title: 'Should not persist',
    completed: 'yes',
  })
  assert.equal(res.status, 400)

  const lookup = await fetch(app, `/api/tasks/${task.id}`)
  assert.equal(lookup.status, 200)
  assert.deepEqual(await lookup.json(), {
    id: task.id,
    title: 'Atomic original',
    completed: false,
  })
})

test('IHTC-4-AC-7: validates payload before lookup; unknown or malformed ID returns 404', async () => {
  const invalidForMissing = await fetch(app, '/api/tasks/nonexistent-id', 'PATCH', {})
  assert.equal(invalidForMissing.status, 400)

  const validForMissing = await fetch(app, '/api/tasks/nonexistent-id', 'PATCH', {
    title: 'Valid title',
  })
  assert.equal(validForMissing.status, 404)
  assert.deepEqual(await validForMissing.json(), { error: 'Task not found' })

  const malformedGet = await fetch(app, '/api/tasks/%')
  assert.equal(malformedGet.status, 404)
  assert.deepEqual(await malformedGet.json(), { error: 'Task not found' })

  const malformedPatch = await fetch(app, '/api/tasks/%', 'PATCH', { title: 'Valid title' })
  assert.equal(malformedPatch.status, 404)
  assert.deepEqual(await malformedPatch.json(), { error: 'Task not found' })
})

test('IHTC-4-AC-8: updated values appear in single-task and task-list responses', async () => {
  const task = await createTask('List visibility', false)
  await fetch(app, `/api/tasks/${task.id}`, 'PATCH', { title: 'Visible update', completed: true })

  const single = await fetch(app, `/api/tasks/${task.id}`)
  assert.equal(single.status, 200)
  assert.deepEqual(await single.json(), {
    id: task.id,
    title: 'Visible update',
    completed: true,
  })

  const list = await fetch(app, '/api/tasks')
  assert.equal(list.status, 200)
  const tasks = await list.json()
  assert.ok(Array.isArray(tasks))
  const found = tasks.find((/** @type {Task} */ t) => t.id === task.id)
  assert.deepEqual(found, { id: task.id, title: 'Visible update', completed: true })
})

test('IHTC-4-AC-9: existing routes, HEAD, and method/not-found handling remain unchanged', async () => {
  const root = await fetch(app, '/')
  assert.equal(root.status, 200)
  assert.deepEqual(await root.json(), { name: 'pdlc-node-app', health: '/health' })

  const headRoot = await fetch(app, '/', 'HEAD')
  assert.equal(headRoot.status, 200)
  assert.equal(await headRoot.text(), '')

  const health = await fetch(app, '/health')
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { status: 'ok' })

  const headHealth = await fetch(app, '/health', 'HEAD')
  assert.equal(headHealth.status, 200)
  assert.equal(await headHealth.text(), '')

  const badMethodCollection = await fetch(app, '/api/tasks', 'DELETE')
  assert.equal(badMethodCollection.status, 405)
  assert.equal(badMethodCollection.headers.get('allow'), 'GET, POST')

  const badMethodItem = await fetch(app, '/api/tasks/1', 'DELETE')
  assert.equal(badMethodItem.status, 405)
  assert.equal(badMethodItem.headers.get('allow'), 'GET, PATCH')

  const missingTask = await fetch(app, '/api/tasks/does-not-exist')
  assert.equal(missingTask.status, 404)
  assert.deepEqual(await missingTask.json(), { error: 'Task not found' })
})

test('IHTC-4-AC-10: POST /api/tasks validates payload and handles malformed JSON', async () => {
  const badPayloads = [{}, { title: '   ' }, { title: 'Ok', completed: 'no' }, { title: 'Ok', '': 1 }, { title: 'Ok', extra: 1 }, '{bad']
  for (const payload of badPayloads) {
    const res = await fetch(app, '/api/tasks', 'POST', payload)
    assert.equal(res.status, 400)
    const body = await readError(res)
    assert.equal(typeof body.error, 'string')
  }
})

test('IHTC-4-AC-11: README documents PATCH /api/tasks/:id, examples, and error responses', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(readme, /PATCH \/api\/tasks\/:id/)
  assert.match(readme, /Task not found/)
  assert.match(readme, /400/)
  assert.match(readme, /404/)
})
