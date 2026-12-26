import { StatusCodes } from 'http-status-codes'

export class HttpError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** @param {unknown} err @returns {HttpError} */
function toHttpError(err) {
  if (err instanceof HttpError) return err
  // Express raises URIError when a route parameter has malformed percent-encoding.
  if (err instanceof URIError) return new HttpError(StatusCodes.NOT_FOUND, 'Task not found')
  return new HttpError(StatusCodes.INTERNAL_SERVER_ERROR, 'Internal server error')
}

/**
 * Express identifies error middleware by its four parameters.
 * @type {import('express').ErrorRequestHandler}
 */
export function handleError(err, _req, res, next) {
  void next
  if (res.headersSent) {
    res.destroy()
    return
  }
  const { status, message } = toHttpError(err)
  res.status(status).json({ error: message })
}

/** @type {import('express').RequestHandler} */
export function handleNotFound() {
  throw new HttpError(StatusCodes.NOT_FOUND, 'Not found')
}

/** @param {string} allow @returns {import('express').RequestHandler} */
export function methodNotAllowed(allow) {
  return (_req, res) => {
    res.set('Allow', allow)
    throw new HttpError(StatusCodes.METHOD_NOT_ALLOWED, 'Method not allowed')
  }
}
