import process from 'node:process'
import { createApp } from './app.js'
import { localHost } from './local-host.js'

const port = Number(process.env.PORT ?? 3000)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT')
const host = localHost(process.env.HOST)
const server = createApp()
server.listen(port, host, () => process.stdout.write(`Listening on http://${host}:${port}\n`))
process.once('SIGTERM', () => server.close())
process.once('SIGINT', () => server.close())
