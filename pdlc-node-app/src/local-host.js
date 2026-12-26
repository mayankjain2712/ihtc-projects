/** @param {string} [host] */
export function localHost(host = '127.0.0.1') {
  if (host === 'localhost') return '127.0.0.1'
  if (host === '127.0.0.1' || host === '::1') return host
  throw Error('HOST must be a loopback address')
}
