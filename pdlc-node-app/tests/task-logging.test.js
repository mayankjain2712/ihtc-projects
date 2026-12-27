import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetch, startApp } from './http.js'

test('task validation does not call console.log for accepted or rejected writes', async t => {
  const app = await startApp(t)
  const log = t.mock.method(globalThis.console, 'log', () => {})
  const created = await fetch(app, '/api/tasks', 'POST', { title: 'Example' })
  assert.equal(created.status, 201)
  const { id } = /** @type {{ id: string }} */ (await created.json())
  const path = `/api/tasks/${id}`
  const updated = await fetch(app, path, 'PATCH', { completed: true })
  assert.equal(updated.status, 200)
  await updated.json()
  assert.equal(log.mock.callCount(), 0, 'accepted writes logged')
  const cases = [
    { method: 'POST', url: '/api/tasks', body: { title: 'Other', unexpected: 'private' } },
    { method: 'PATCH', url: path, body: { completed: false, unexpected: 'private' } }
  ]
  for (const { method, url, body } of cases) {
    const rejected = await fetch(app, url, method, body)
    assert.equal(rejected.status, 400)
    await rejected.json()
    assert.equal(log.mock.callCount(), 0, `${method} ${url} logged`)
  }
  const stored = await fetch(app, path, 'GET')
  const task = /** @type {{ completed: boolean }} */ (await stored.json())
  assert.equal(task.completed, true, 'rejected PATCH must not change the task')
})
