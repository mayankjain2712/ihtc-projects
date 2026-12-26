/**
 * @typedef {{ id: string, title: string, completed: boolean }} Task
 * @typedef {{ title?: string, completed?: boolean }} TaskPatch
 * @typedef {{ value: TaskPatch } | { error: string }} PatchValidationResult
 * @typedef {{ value: { title: string, completed: boolean } } | { error: string }} CreateValidationResult
 */

const ALLOWED_KEYS = new Set(['title', 'completed'])
const DEFAULT_MAX_TASKS = 10000

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param {Record<string, unknown>} obj @returns {string | null} */
function findUnknownKey(obj) {
  return Object.keys(obj).find((key) => !ALLOWED_KEYS.has(key)) ?? null
}

/** @param {unknown} value @returns {{ value: string } | { error: string }} */
export function validateTitle(value) {
  if (typeof value !== 'string') return { error: 'Title must be a string' }
  const trimmed = value.trim()
  if (trimmed.length < 1 || trimmed.length > 200) {
    return { error: 'Title must be 1-200 characters after trimming' }
  }
  return { value: trimmed }
}

/** @param {unknown} value @returns {{ value: boolean } | { error: string }} */
export function validateCompleted(value) {
  if (typeof value !== 'boolean') return { error: 'Completed must be a boolean' }
  return { value }
}

/** @param {unknown} body @returns {CreateValidationResult} */
export function validateCreatePayload(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' }
  const unknown = findUnknownKey(body)
  if (unknown !== null) return { error: `Unknown field: ${unknown}` }
  const title = validateTitle(body.title)
  if ('error' in title) return title
  if (!('completed' in body)) return { value: { title: title.value, completed: false } }
  const completed = validateCompleted(body.completed)
  if ('error' in completed) return completed
  return { value: { title: title.value, completed: completed.value } }
}

/** @param {Record<string, unknown>} body @returns {PatchValidationResult} */
function buildPatch(body) {
  /** @type {TaskPatch} */
  const patch = {}
  if ('title' in body) {
    const title = validateTitle(body.title)
    if ('error' in title) return title
    patch.title = title.value
  }
  if ('completed' in body) {
    const completed = validateCompleted(body.completed)
    if ('error' in completed) return completed
    patch.completed = completed.value
  }
  return { value: patch }
}

/** @param {unknown} body @returns {PatchValidationResult} */
export function validatePatchPayload(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' }
  const keys = Object.keys(body)
  if (keys.length === 0) return { error: 'At least one field (title or completed) is required' }
  const unknown = findUnknownKey(body)
  if (unknown !== null) return { error: `Unknown field: ${unknown}` }
  return buildPatch(body)
}

/** @param {{ maxTasks?: number }} [options] */
export function createTaskStore(options = {}) {
  const maxTasks = options.maxTasks ?? DEFAULT_MAX_TASKS
  /** @type {Map<string, Task>} */
  const tasks = new Map()
  let nextId = 1

  return {
    /** @param {{ title: string, completed: boolean }} input @returns {Task | null} */
    create(input) {
      if (tasks.size >= maxTasks) return null
      const task = { id: String(nextId++), title: input.title, completed: input.completed }
      tasks.set(task.id, task)
      return { ...task }
    },
    /** @returns {Task[]} */
    list() {
      return Array.from(tasks.values(), (task) => ({ ...task }))
    },
    /** @param {string} id @returns {Task | null} */
    get(id) {
      const task = tasks.get(id)
      return task ? { ...task } : null
    },
    /** @param {string} id @param {TaskPatch} patch @returns {Task | null} */
    update(id, patch) {
      const existing = tasks.get(id)
      if (!existing) return null
      const updated = { ...existing, ...patch, id: existing.id }
      tasks.set(id, updated)
      return { ...updated }
    },
  }
}
