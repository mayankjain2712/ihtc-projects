import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { once } from 'node:events'
import { fetch } from './http.js'
import { createApp } from '../src/app.js'
import { createTaskStore } from '../src/tasks.js'

const app = createApp(createTaskStore())
before(async () => {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
})
after(() => app.close())

test('root advertises the health route', async () => {
  const res = await fetch(app, '/')
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { name: 'pdlc-node-app', health: '/health' })
})
test('health works with query parameters', async () => {
  const res = await fetch(app, '/health?probe=1')
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { status: 'ok' })
})
test('HEAD returns no body', async () => {
  const res = await fetch(app, '/health', 'HEAD')
  assert.equal(res.status, 200)
  assert.equal(await res.text(), '')
})
test('unknown routes return JSON errors', async () => {
  const res = await fetch(app, '/missing')
  assert.equal(res.status, 404)
  assert.deepEqual(await res.json(), { error: 'Not found' })
})
test('unsupported methods report allowed methods', async () => {
  const res = await fetch(app, '/health', 'POST')
  assert.equal(res.status, 405)
  assert.equal(res.headers.get('allow'), 'GET, HEAD')
})
