import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect } from 'node:net'
import { test } from 'node:test'
import { localHost } from '../src/local-host.js'
import { createTaskStore } from '../src/tasks.js'
import { fetch, portOf, startApp } from './http.js'

test('IHTC-4: HOST only permits loopback listeners', () => {
  for (const host of [undefined, 'localhost', '127.0.0.1']) assert.equal(localHost(host), '127.0.0.1')
  assert.equal(localHost('::1'), '::1')
  for (const host of ['', '0.0.0.0', '::', 'example.org']) assert.throws(() => localHost(host), /loopback/)
})

test('AC6: validate PATCH once, reject symbol keys and never share the stored result', () => {
  const store = createTaskStore()
  store.create({ title: 'original' })
  let reads = 0
  const task = store.update('1', { get title() { reads++; return 'changed' } })
  assert.ok(task)
  assert.equal(reads, 1)
  task.title = 'external'
  assert.throws(() => store.update('1', { completed: true, [Symbol()]: {} }), /Unknown field/)
  assert.deepEqual(store.get('1'), { id: '1', title: 'changed', completed: false })
})

test('AC8: safe offset boundaries and duplicate keys beyond the default parser limit', async t => {
  const app = await startApp(t)
  const page = await fetch(app, '/api/tasks?offset=9007199254740991')
  assert.equal(page.status, 200)
  assert.deepEqual(await page.json(), [])
  assert.equal((await fetch(app, '/api/tasks?offset=9007199254740992')).status, 400)
  assert.equal((await fetch(app, '/api/tasks?limit=1&' + 'x&'.repeat(1000) + 'limit=2')).status, 400)
})

test('AC5: Content-Type accepts quoted UTF-8 and rejects unsupported or extra parameters', async t => {
  const app = await startApp(t)
  await fetch(app, '/api/tasks', 'POST', { title: 'original' })
  for (const [suffix, status] of Object.entries({
    '"UTF-8"': 200, '"u\\tf-8"': 200, 'latin1': 415, 'utf-8; extra=1': 415,
  })) {
    const res = await globalThis.fetch(`http://127.0.0.1:${portOf(app)}/api/tasks/1`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=' + suffix },
      body: '{"completed":true}',
    })
    assert.equal(res.status, status)
    await res.json()
  }
})

test('AC9: HEAD has no wire payload and absolute targets remain unknown', { timeout: 5000 }, async t => {
  const app = await startApp(t)
  for (const target of ['/', '/health', '/api/tasks', 'http://localhost/health']) {
    const socket = connect(portOf(app), '127.0.0.1')
    t.after(() => socket.destroy())
    let wire = ''
    socket.on('data', chunk => { wire += chunk })
    socket.write(`HEAD ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`)
    await once(socket, 'end')
    assert.match(wire, target.startsWith('/') ? /^HTTP\/1\.1 200 / : /^HTTP\/1\.1 404 /)
    assert.equal(wire.slice(wire.indexOf('\r\n\r\n') + 4), '')
    if (target.startsWith('/')) {
      const get = await fetch(app, target)
      assert.ok(wire.toLowerCase().includes('content-length: ' + (await get.arrayBuffer()).byteLength + '\r\n'))
    }
  }
})
