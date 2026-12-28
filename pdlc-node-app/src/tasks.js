import inRange from 'lodash/inRange.js'
import isPlainObject from 'lodash/isPlainObject.js'
import has from 'lodash/has.js'
import isEmpty from 'lodash/isEmpty.js'
import clone from 'lodash/clone.js'

export class TaskValidationError extends TypeError {}

/**
 * @typedef {{ id: string, title: string, completed: boolean }} Task
 * @typedef {{ title: string, completed: boolean }} TaskInput
 * @typedef {Partial<TaskInput>} TaskPatch
 * @typedef {{ limit: number, offset: number }} Page
 */
/**
 * @template T
 * @typedef {{ value: T } | { error: string }} Result
 */
/**
 * @typedef {object} TaskStore
 * @property {(input: unknown) => Task | null} create Returns null when the store is full.
 * @property {(page: Page) => Task[]} list
 * @property {() => number} count
 * @property {(id: string) => Task | null} get
 * @property {(id: string, patch: unknown) => Task | null} update
 */

/** Public task properties; the HTTP layer derives its `fields` allow-list from this. */
export const TASK_FIELDS = ['id', 'title', 'completed']
const ALLOWED_KEYS = ['title', 'completed']
const MAX_TITLE_LENGTH = 200
const DEFAULT_MAX_TASKS = 10000

/** @param {unknown} value @returns {Result<string>} */
function validateTitle(value) {
  if (typeof value !== 'string') return { error: 'Title must be a string' }
  const title = value.trim()
  if (!inRange([...title].length, 1, MAX_TITLE_LENGTH + 1)) {
    return { error: 'Title must be 1-200 characters after trimming' }
  }
  return { value: title }
}

/** @param {unknown} body @returns {Result<Record<string, unknown>>} */
function validateShape(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' }
  const fields = { .../** @type {Record<string, unknown>} */ (body) }
  for (const key of Reflect.ownKeys(fields)) {
    if (typeof key !== 'string' || !ALLOWED_KEYS.includes(key)) return { error: `Unknown field: ${String(key)}` }
  }
  return { value: fields }
}

/** @param {Record<string, unknown>} fields @returns {Result<TaskPatch>} */
function validateFields(fields) {
  const patch = /** @type {TaskPatch} */ ({ ...fields })
  if (has(fields, 'title')) {
    const title = validateTitle(fields.title)
    if ('error' in title) return title
    patch.title = title.value
  }
  const validCompleted = !has(fields, 'completed') || typeof fields.completed === 'boolean'
  return validCompleted ? { value: patch } : { error: 'Completed must be a boolean' }
}

/** @param {unknown} body @returns {Result<TaskInput>} */
function validateCreatePayload(body) {
  const shape = validateShape(body)
  if ('error' in shape) return shape
  const fields = validateFields(shape.value)
  if ('error' in fields) return fields
  const { title, completed = false } = fields.value
  return title === undefined ? { error: 'Title is required' } : { value: { title, completed } }
}

/** @param {unknown} body @returns {Result<TaskPatch>} */
function validatePatchPayload(body) {
  const shape = validateShape(body)
  if ('error' in shape) return shape
  if (isEmpty(shape.value)) {
    return { error: 'At least one field (title or completed) is required' }
  }
  return validateFields(shape.value)
}

/**
 * @template T
 * @param {Result<T>} result
 * @returns {T}
 */
function unwrap(result) {
  if ('error' in result) throw new TaskValidationError(result.error)
  return result.value
}

/** @param {Map<string, Task>} tasks @param {Page} page @returns {Task[]} */
function listPage(tasks, { limit, offset }) {
  /** @type {Task[]} */
  const page = []
  let index = 0
  for (const task of tasks.values()) {
    if (page.length >= limit) break
    if (index++ >= offset) page.push({ ...task })
  }
  return page
}

/** @param {Map<string, Task>} tasks @param {number} maxTasks @returns {TaskStore['create']} */
function makeCreate(tasks, maxTasks) {
  let nextId = 1
  return (input) => {
    const fields = unwrap(validateCreatePayload(input))
    if (tasks.size >= maxTasks) return null
    const task = { id: String(nextId++), ...fields }
    tasks.set(task.id, task)
    return { ...task }
  }
}

/** @param {Map<string, Task>} tasks @returns {TaskStore['update']} */
function makeUpdate(tasks) {
  return (id, patch) => {
    const fields = unwrap(validatePatchPayload(patch))
    const existing = tasks.get(id)
    if (!existing) return null
    const updated = { ...existing, ...fields }
    tasks.set(id, updated)
    return { ...updated }
  }
}

/** @param {{ maxTasks?: number }} [options] @returns {TaskStore} */
export function createTaskStore({ maxTasks = DEFAULT_MAX_TASKS } = {}) {
  /** @type {Map<string, Task>} */
  const tasks = new Map()
  return {
    create: makeCreate(tasks, maxTasks),
    list: (page) => listPage(tasks, page),
    count: () => tasks.size,
    get: (id) => clone(tasks.get(id)) ?? null,
    update: makeUpdate(tasks),
  }
}
