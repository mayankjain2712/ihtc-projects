/** @param {import('node:http').Server} app @param {string} path */
export function fetch(app, path, method = 'GET') {
  const address = app.address()
  if (!address || typeof address === 'string') throw Error('Server unavailable')
  return globalThis.fetch(`http://127.0.0.1:${address.port}${path}`, { method })
}
