# PDLC Node app

A Node.js 24 JSON API built on Express 5, with lodash, http-status-codes and
raw-body. Use this directory as the Git and IDE root. The PDLC framework is bundled locally.

## Local development

```sh
npm ci
npm run verify
npm start
```

Open http://127.0.0.1:3000/ or request `GET /health` for `{"status":"ok"}`.
Use `npm run dev` for automatic reload. PORT overrides the default port. HOST accepts only 127.0.0.1, localhost
(mapped to 127.0.0.1), or ::1. Anyone who can reach this unauthenticated
server can read and modify any task. Use a trusted local machine only and
do not expose the listener through proxies or port forwarding.
The test suite uses a temporary loopback port. Coverage measures `src`, except `src/server.js`.

## Tasks API

All task endpoints accept and return `application/json` using an in-memory store.

- `POST /api/tasks` — Create a task (`{"title": "...", "completed": false}`). Returns `201`.
- `GET /api/tasks?limit=100&offset=0` — List tasks in creation order. `limit` is 1–100 (default 100) and `offset` defaults to 0. Returns `200` with an array; the `X-Total-Count` header holds the total number of tasks.
- `GET /api/tasks/:id[?fields=...]` — Fetch a single task by ID, optionally selecting properties. Returns `200`, `400` or `404`.
- `PATCH /api/tasks/:id` — Partially update a task's `title`, `completed`, or both. Returns `200` with the complete updated task.

### Example: `PATCH /api/tasks/:id`

```sh
# On a fresh server, create task 1 first.
curl -X POST http://127.0.0.1:3000/api/tasks \
  -H 'Content-Type: application/json' \
  -d '{"title":"Review"}'

curl -X PATCH http://127.0.0.1:3000/api/tasks/1 \
  -H 'Content-Type: application/json' \
  -d '{"title": "Complete PR review validation", "completed": true}'
```

Response (`200 OK`):

```json
{
  "id": "1",
  "title": "Complete PR review validation",
  "completed": true
}
```

### Example: `GET /api/tasks/:id?fields=`

`fields` is optional. It is a comma-separated list of the case-sensitive names `id`, `title` and `completed`. Without it the full task is returned on a successful GET. With valid `fields`, a `200 OK` GET response contains only the requested properties. Selection never changes the stored task.

```sh
# Use the id returned by POST /api/tasks (on a fresh server it is 1).
curl 'http://127.0.0.1:3000/api/tasks/1'
# {"id":"1","title":"Review PR","completed":false}

curl 'http://127.0.0.1:3000/api/tasks/1?fields=title,completed'
# {"title":"Review PR","completed":false}

curl 'http://127.0.0.1:3000/api/tasks/1?fields=id'
# {"id":"1"}

curl -i 'http://127.0.0.1:3000/api/tasks/1?fields=owner'
# 400 {"error":"Invalid fields parameter"}
```

- Names can be in any order. Whitespace around a name is trimmed and `%2C` is accepted for a comma. The query is decoded once.
- When `fields` is supplied, `id` is returned only if it is selected. Without `fields` the full task, including `id`, is returned.
- `400 Bad Request`: `{"error": "Invalid fields parameter"}` for an empty or whitespace-only value, an empty list entry, a duplicate name, a repeated `fields` parameter, a wrong-case name, a wildcard or an unknown name. One bad name rejects the whole request.
- `fields` is checked before the task lookup, so an invalid value returns `400` even when the task does not exist. A valid or omitted `fields` for an unknown ID returns `404`.
- `HEAD` returns the same status and headers as `GET`, with no body.

### Validation & Error Responses

- `title` is trimmed and must be 1–200 Unicode code points after trimming.
- `completed` accepts only JSON booleans (`true` or `false`).
- `POST /api/tasks` requires `title`; `completed` is optional (defaults to `false`).
- `PATCH /api/tasks/:id` requires at least one of `title` or `completed`; unknown fields are rejected.
- Updates are atomic: if any field is invalid, the task is unchanged.
- `400 Bad Request`: `{"error": "..."}` for malformed JSON, empty objects, unknown fields, arrays, `null`, or invalid field values (validated before lookup).
- `404 Not Found`: `{"error": "Task not found"}` when the payload is valid but `:id` does not exist.
- `405 Method Not Allowed`: `{"error": "Method not allowed"}` with an `Allow` header. `HEAD` is supported wherever `GET` is.
- `413 Payload Too Large`: `{"error": "Request body too large"}` when the body exceeds 16 KB (16384 bytes). The connection is closed.
- `415 Unsupported Media Type`: `{"error": "Content-Type must be application/json"}` when `POST` or `PATCH` does not use `application/json` with at most an optional UTF-8 charset.
- `507 Insufficient Storage`: `{"error": "Task store capacity reached"}` when the store already holds 10,000 tasks.
- `500 Internal Server Error`: `{"error": "Internal server error"}` for unexpected failures.

## PDLC

[Project settings](config/project.yaml) define the stack, commands and approval
policy. [Integration settings](config/integrations.yaml) leave remote services
disabled. No API key is needed to run the app, tests or mock review.

- In Claude Code, start with `/scan`, `/test` or `/review`.
- Use `npm run review:eval` to exercise two synthetic PRs. Expected verdicts
  are FAIL and INCOMPLETE. Mock mode cannot authorize a merge.
- Once a branch has commits, use `/ai-pr-review main HEAD` against the local base.
- Use [the approval guide](agentic-pdlc-framework/skills/human-approval.md)
  for human review, release approval and administrator setup.

## GitHub activation

Publish the initial baseline on main before opening feature PRs. Configure the
actual repository owner and name in both config files and enable sourceControl.github.
Push CI runs tests, lint and sast on each branch head. PR jobs separately
test the merge result. The review workflow uses the Actions token for GitHub MCP.
See [live review configuration](agentic-pdlc-framework/mcp/github-mcp.md#automatic-pr-review)
for the OpenRouter secret and variables. Live mode sends code and PR text to
external providers. Enable it only for authorized repositories.

The AI check stays red in mock mode. Enable required checks only after the live
integration works. Configure human CODEOWNERS, the ruleset and environment
reviewers in GitHub. The production job is disabled until a deployment script
exists, the environment is protected, and PDLC_PRODUCTION_ENABLED is true.

### IHTC-4 scope and architecture

Authentication and authorization are not required for PATCH /api/tasks/:id in IHTC-4.
The in-memory example has no user identity or ownership model. This story does
not authorize a production deployment.

`createApp(store?)` returns an unstarted Node HTTP server wrapping Express 5.
Each default instance owns a fresh store. Only `src/server.js` starts listening.
The HTTP layer owns routing, status codes, pagination and bounded JSON decoding
(raw-body). The store owns validation, creation order and atomic updates. It
uses individual lodash helpers and has no dependency on Express. Invalid writes
throw TaskValidationError before lookup. Missing reads and updates return null,
as does creation at capacity. Reads and successful writes return copies.
The item route decodes IDs after matching so malformed percent escapes cannot
override a PATCH validation error.
