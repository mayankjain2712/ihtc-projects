import { once } from 'node:events'
import { createApp } from '../src/app.js'
import { createTaskStore } from '../src/tasks.js'

/** @param {import('node:http').Server} app */
export function portOf(app) {
  const address = app.address()
  if (!address || typeof address === 'string') throw Error('Server unavailable')
  return address.port
}

/**
 * Starts an isolated app that closes when the test ends.
 * @param {import('node:test').TestContext} t
 * @param {import('../src/tasks.js').TaskStore} [store]
 */
export async function startApp(t, store = createTaskStore()) {
  const app = createApp(store)
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(() => app.close())
  return app
}

/**
 * @param {import('node:http').Server} app
 * @param {string} path
 * @param {string} [method]
 * @param {unknown} [body]
 */
export function fetch(app, path, method = 'GET', body) {
  /** @type {RequestInit} */
  const init = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }
  return globalThis.fetch(`http://127.0.0.1:${portOf(app)}${path}`, init)
}
