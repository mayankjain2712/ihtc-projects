import assert from 'node:assert/strict'
import console from 'node:console'
import { test } from 'node:test'
import { fetch, startApp } from './http.js'

test('task validation does not call console.log for accepted or rejected writes', async t => {
  const app = await startApp(t)
  const log = t.mock.method(console, 'log', () => {})
  const created = await fetch(app, '/api/tasks', 'POST', { title: 'Example' })
  assert.equal(created.status, 201)
  const { id } = /** @type {{ id: string }} */ (await created.json())
  const path = `/api/tasks/${id}`
  const updated = await fetch(app, path, 'PATCH', { completed: true })
  assert.equal(updated.status, 200)
  await updated.json()
  for (const [method, url] of [['POST', '/api/tasks'], ['PATCH', path]]) {
    const rejected = await fetch(app, url, method, { title: 'Example', unexpected: 'private' })
    assert.equal(rejected.status, 400)
    await rejected.json()
  }
  assert.equal(log.mock.callCount(), 0)
})
