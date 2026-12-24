import { createServer } from 'node:http'

export function createApp() {
  return createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const path = req.url?.split('?')[0]
    if (path !== '/' && path !== '/health') {
      res.writeHead(404).end('{"error":"Not found"}')
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end('{"error":"Method not allowed"}')
      return
    }
    const data = path === '/health' ? { status: 'ok' } : { name: 'pdlc-node-app', health: '/health' }
    res.end(JSON.stringify(data))
  })
}
