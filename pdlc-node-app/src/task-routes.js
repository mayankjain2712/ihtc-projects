import { StatusCodes } from 'http-status-codes'
import pick from 'lodash/pick.js'
import { HttpError, methodNotAllowed } from './errors.js'
import { parseJsonBody } from './json-body.js'

/** @typedef {import('./tasks.js').TaskStore} TaskStore */
/** @typedef {import('express').RequestHandler<Record<string, string>>} ItemHandler */

const MAX_PAGE_SIZE = 100
const TASK_FIELDS = ['id', 'title', 'completed']
const INVALID_FIELDS = 'Invalid fields parameter'
// Avoid Express parameter decoding before PATCH validation on malformed escapes.
const TASK_ITEM_PATH = /^\/api\/tasks\/(?:[^/]+)$/
const TASK_PREFIX_LENGTH = '/api/tasks/'.length

/** @param {string} path @returns {string} */
function taskIdFromPath(path) {
  const raw = path.slice(TASK_PREFIX_LENGTH)
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** @param {import('./tasks.js').Task | null} task */
function requireTask(task) {
  if (!task) throw new HttpError(StatusCodes.NOT_FOUND, 'Task not found')
  return task
}

/**
 * @param {unknown} raw
 * @param {{ name: string, fallback: number, min: number, max: number }} rule
 */
function parseCount(raw, { name, fallback, min, max }) {
  if (raw === undefined) return fallback
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN
  if (value >= min && value <= max) return value
  throw new HttpError(StatusCodes.BAD_REQUEST, `${name} must be an integer from ${min} to ${max}`)
}

/** @param {import('express').Request['query']} query */
function parsePage(query) {
  const limit = { name: 'limit', fallback: MAX_PAGE_SIZE, min: 1, max: MAX_PAGE_SIZE }
  const offset = { name: 'offset', fallback: 0, min: 0, max: Number.MAX_SAFE_INTEGER }
  return { limit: parseCount(query.limit, limit), offset: parseCount(query.offset, offset) }
}

/** @param {TaskStore} store @returns {import('express').RequestHandler} */
function listTasks(store) {
  return (req, res) => {
    const tasks = store.list(parsePage(req.query))
    res.set('X-Total-Count', String(store.count())).json(tasks)
  }
}

/** @param {TaskStore} store @returns {import('express').RequestHandler} */
function createTask(store) {
  return (req, res) => {
    const task = store.create(req.body)
    if (!task) throw new HttpError(StatusCodes.INSUFFICIENT_STORAGE, 'Task store capacity reached')
    res.status(StatusCodes.CREATED).json(task)
  }
}

/** @param {string[]} names */
function areValidFields(names) {
  return names.every((name) => TASK_FIELDS.includes(name)) && new Set(names).size === names.length
}

/**
 * Parses the optional `fields` query value into allow-listed names.
 * A repeated parameter arrives as an array and is rejected.
 * @param {unknown} raw @returns {string[] | null} null when the parameter is absent
 */
function parseFields(raw) {
  if (raw === undefined) return null
  const names = typeof raw === 'string' ? raw.split(',').map((name) => name.trim()) : ['']
  if (areValidFields(names)) return names
  throw new HttpError(StatusCodes.BAD_REQUEST, INVALID_FIELDS)
}

/** @param {TaskStore} store @returns {ItemHandler} */
function getTask(store) {
  return (req, res) => {
    const fields = parseFields(req.query.fields)
    const task = requireTask(store.get(taskIdFromPath(req.path)))
    res.json(fields ? pick(task, fields) : task)
  }
}

/** @param {TaskStore} store @returns {ItemHandler} */
function patchTask(store) {
  return (req, res) => {
    res.json(requireTask(store.update(taskIdFromPath(req.path), req.body)))
  }
}

/** Express serves HEAD through the GET handlers. @param {import('express').Express} app @param {TaskStore} store */
export function registerTaskRoutes(app, store) {
  app.route('/api/tasks')
    .get(listTasks(store))
    .post(parseJsonBody, createTask(store))
    .all(methodNotAllowed('GET, HEAD, POST'))
  app.route(TASK_ITEM_PATH)
    .get(getTask(store))
    .patch(parseJsonBody, patchTask(store))
    .all(methodNotAllowed('GET, HEAD, PATCH'))
}
