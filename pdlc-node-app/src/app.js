import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { createTaskStore, validateCreatePayload, validatePatchPayload } from './tasks.js'

const MAX_BODY_BYTES = 16 * 1024

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 * @param {Record<string, string>} [headers]
 */
function sendJson(res, status, payload, headers = {}) {
  res.writeHead(status, headers).end(JSON.stringify(payload))
}

/** @param {import('node:http').IncomingMessage} req @returns {Promise<{ value: unknown } | { error: string, status: number }>} */
async function readJsonBody(req) {
  /** @type {Buffer[]} */
  const chunks = []
  let totalBytes = 0
  let tooLarge = false
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      totalBytes += buf.length
      if (totalBytes > MAX_BODY_BYTES) {
        tooLarge = true
      } else {
        chunks.push(buf)
      }
    }
  } catch {
    return { error: 'Invalid request stream', status: 400 }
  }
  if (tooLarge) return { error: 'Request body too large', status: 413 }
  try {
    return { value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return { error: 'Invalid JSON body', status: 400 }
  }
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {string} path
 */
function handleBaseRoute(req, res, path) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' })
    return
  }
  const data = path === '/health' ? { status: 'ok' } : { name: 'pdlc-node-app', health: '/health' }
  res.end(JSON.stringify(data))
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {ReturnType<typeof createTaskStore>} store
 */
async function handleTaskCollection(req, res, store) {
  if (req.method === 'GET') return sendJson(res, 200, store.list())
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, POST' })
  }
  const parsed = await readJsonBody(req)
  if ('error' in parsed) return sendJson(res, parsed.status, { error: parsed.error })
  const validated = validateCreatePayload(parsed.value)
  if ('error' in validated) return sendJson(res, 400, { error: validated.error })
  const created = store.create(validated.value)
  if (!created) return sendJson(res, 507, { error: 'Task store capacity reached' })
  return sendJson(res, 201, created)
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {ReturnType<typeof createTaskStore>} store
 * @param {string} id
 */
async function handleTaskPatch(req, res, store, id) {
  const parsed = await readJsonBody(req)
  if ('error' in parsed) return sendJson(res, parsed.status, { error: parsed.error })
  const validated = validatePatchPayload(parsed.value)
  if ('error' in validated) return sendJson(res, 400, { error: validated.error })
  const updated = store.update(id, validated.value)
  if (!updated) return sendJson(res, 404, { error: 'Task not found' })
  return sendJson(res, 200, updated)
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {ReturnType<typeof createTaskStore>} store
 * @param {string} id
 */
async function handleTaskItem(req, res, store, id) {
  if (req.method === 'PATCH') return handleTaskPatch(req, res, store, id)
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, PATCH' })
  }
  const task = store.get(id)
  if (!task) return sendJson(res, 404, { error: 'Task not found' })
  return sendJson(res, 200, task)
}

/** @param {string} path @returns {string | null} */
function matchTaskId(path) {
  const match = /^\/api\/tasks\/([^/]+)$/.exec(path)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

/** @param {ReturnType<typeof createTaskStore>} [store] */
export function createApp(store = createTaskStore()) {
  return createServer(async (req, res) => {
    try {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      const path = req.url?.split('?')[0] ?? '/'
      if (path === '/' || path === '/health') return handleBaseRoute(req, res, path)
      if (path === '/api/tasks') return await handleTaskCollection(req, res, store)
      const taskId = matchTaskId(path)
      if (taskId !== null) return await handleTaskItem(req, res, store, taskId)
      sendJson(res, 404, { error: 'Not found' })
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' })
    }
  })
}
