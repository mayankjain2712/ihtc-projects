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

/** @param {import('node:http').IncomingMessage} req @returns {Promise<{ value: unknown } | { error: string }>} */
async function readJsonBody(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > MAX_BODY_BYTES) return { error: 'Request body too large' }
  }
  try {
    return { value: JSON.parse(raw) }
  } catch {
    return { error: 'Invalid JSON body' }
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
  if ('error' in parsed) return sendJson(res, 400, parsed)
  const validated = validateCreatePayload(parsed.value)
  if ('error' in validated) return sendJson(res, 400, validated)
  return sendJson(res, 201, store.create(validated.value))
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {ReturnType<typeof createTaskStore>} store
 * @param {string} id
 */
async function handleTaskPatch(req, res, store, id) {
  const parsed = await readJsonBody(req)
  if ('error' in parsed) return sendJson(res, 400, parsed)
  const validated = validatePatchPayload(parsed.value)
  if ('error' in validated) return sendJson(res, 400, validated)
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
  return match ? decodeURIComponent(match[1]) : null
}

export function createApp() {
  const store = createTaskStore()
  return createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const path = req.url?.split('?')[0] ?? '/'
    if (path === '/' || path === '/health') return handleBaseRoute(req, res, path)
    if (path === '/api/tasks') return handleTaskCollection(req, res, store)
    const taskId = matchTaskId(path)
    if (taskId) return handleTaskItem(req, res, store, taskId)
    sendJson(res, 404, { error: 'Not found' })
  })
}
