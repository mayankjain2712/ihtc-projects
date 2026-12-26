import { TextDecoder } from 'node:util'
import { StatusCodes } from 'http-status-codes'
import get from 'lodash/get.js'
import getRawBody from 'raw-body'
import { HttpError } from './errors.js'

export const MAX_BODY_BYTES = 16 * 1024
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

/** @param {unknown} err @returns {HttpError} */
function toBodyError(err) {
  if (get(err, 'type') === 'entity.too.large') {
    return new HttpError(StatusCodes.REQUEST_TOO_LONG, 'Request body too large')
  }
  return new HttpError(StatusCodes.BAD_REQUEST, 'Invalid request stream')
}

/** @param {Buffer} buffer @returns {unknown} */
function parseJsonBuffer(buffer) {
  try {
    return JSON.parse(utf8Decoder.decode(buffer))
  } catch {
    throw new HttpError(StatusCodes.BAD_REQUEST, 'Invalid JSON body')
  }
}

/** @param {string | undefined} header */
function requireJsonContentType(header) {
  const [mime, charset, extra] = (header ?? '').toLowerCase().split(';')
  const validCharset = charset === undefined || /^charset=(?:utf-8|"\\?u\\?t\\?f\\?-\\?8")$/.test(charset.trim())
  if (mime.trim() !== 'application/json' || !validCharset || extra !== undefined) {
    throw new HttpError(StatusCodes.UNSUPPORTED_MEDIA_TYPE, 'Content-Type must be application/json')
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
  requireJsonContentType(req.headers['content-type'])
  const options = { length: req.headers['content-length'], limit: MAX_BODY_BYTES }
  let buffer
  try {
    buffer = await getRawBody(req, options)
  } catch (err) {
    res.set('Connection', 'close')
    throw toBodyError(err)
  }
  req.body = parseJsonBuffer(buffer)
  next()
}
