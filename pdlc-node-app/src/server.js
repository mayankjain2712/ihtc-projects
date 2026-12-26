import process from 'node:process'
import { createApp } from './app.js'
import { createTaskStore } from './tasks.js'

const port = Number(process.env.PORT ?? 3000)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT')
const host = process.env.HOST ?? '127.0.0.1'
const server = createApp(createTaskStore())
server.listen(port, host, () => process.stdout.write(`Listening on http://${host}:${port}\n`))
process.once('SIGTERM', () => server.close())
process.once('SIGINT', () => server.close())
