import { StatusCodes } from 'http-status-codes'
import lodash from 'lodash'
import getRawBody from 'raw-body'
import { HttpError } from './errors.js'

export const MAX_BODY_BYTES = 16 * 1024

/** @param {unknown} err @returns {HttpError} */
function toBodyError(err) {
  if (lodash.get(err, 'type') === 'entity.too.large') {
    return new HttpError(StatusCodes.REQUEST_TOO_LONG, 'Request body too large')
  }
  return new HttpError(StatusCodes.BAD_REQUEST, 'Invalid request stream')
}

/** @param {string} text @returns {unknown} */
function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpError(StatusCodes.BAD_REQUEST, 'Invalid JSON body')
  }
}

/**
 * Used instead of express.json(), which drains an oversized body before
 * responding. raw-body rejects as soon as the limit is crossed, and
 * Connection: close stops the client from holding the socket open.
 * @param {import('express').Request<any>} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {Promise<void>}
 */
export async function parseJsonBody(req, res, next) {
  const options = { length: req.headers['content-length'], limit: MAX_BODY_BYTES, encoding: 'utf8' }
  try {
    req.body = await getRawBody(req, options)
  } catch (err) {
    res.set('Connection', 'close')
    req.resume()
    throw toBodyError(err)
  }
  req.body = parseJson(req.body)
  next()
}
