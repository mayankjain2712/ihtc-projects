/**
 * @param {import('node:http').Server} app
 * @param {string} path
 * @param {string} [method]
 * @param {unknown} [body]
 */
export function fetch(app, path, method = 'GET', body) {
  const address = app.address()
  if (!address || typeof address === 'string') throw Error('Server unavailable')
  /** @type {RequestInit} */
  const init = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }
  return globalThis.fetch(`http://127.0.0.1:${address.port}${path}`, init)
}
