import { createServer } from 'node:http'
import express from 'express'
import { handleError, handleNotFound, methodNotAllowed } from './errors.js'
import { registerTaskRoutes } from './task-routes.js'
import { createTaskStore } from './tasks.js'

/** @param {import('express').Express} app @param {string} path @param {object} payload */
function registerInfoRoute(app, path, payload) {
  const body = JSON.stringify(payload)
  app.route(path)
    .get((req, res) => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(req.method === 'HEAD' ? undefined : body)
    })
    .all(methodNotAllowed('GET, HEAD'))
}

/** Exact path matching and no extra headers, as before Express. @param {import('express').Express} app */
function configure(app) {
  app.enable('strict routing')
  app.enable('case sensitive routing')
  app.disable('x-powered-by')
  app.disable('etag')
}

/** @param {import('./tasks.js').TaskStore} [store] */
export function createApp(store = createTaskStore()) {
  const app = express()
  configure(app)
  registerInfoRoute(app, '/', { name: 'pdlc-node-app', health: '/health' })
  registerInfoRoute(app, '/health', { status: 'ok' })
  registerTaskRoutes(app, store)
  app.use(handleNotFound)
  app.use(handleError)
  return createServer(app)
}
