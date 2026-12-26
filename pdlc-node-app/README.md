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
Use `npm run dev` for automatic reload. HOST and PORT override the defaults.
The test suite uses a temporary loopback port. Coverage measures `src`, except `src/server.js`.

## Tasks API

All task endpoints accept and return `application/json` using an in-memory store.

- `POST /api/tasks` — Create a task (`{"title": "...", "completed": false}`). Returns `201`.
- `GET /api/tasks?limit=100&offset=0` — List tasks in creation order. `limit` is 1–100 (default 100) and `offset` defaults to 0. Returns `200` with an array; the `X-Total-Count` header holds the total number of tasks.
- `GET /api/tasks/:id` — Fetch a single task by ID. Returns `200` or `404`.
- `PATCH /api/tasks/:id` — Partially update a task's `title`, `completed`, or both. Returns `200` with the complete updated task.

### Example: `PATCH /api/tasks/:id`

```sh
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

### Validation & Error Responses

- `title` is trimmed and must be 1–200 characters after trimming.
- `completed` accepts only JSON booleans (`true` or `false`).
- `POST /api/tasks` requires `title`; `completed` is optional (defaults to `false`).
- `PATCH /api/tasks/:id` requires at least one of `title` or `completed`; unknown fields are rejected.
- Updates are atomic: if any field is invalid, the task is unchanged.
- `400 Bad Request`: `{"error": "..."}` for malformed JSON, empty objects, unknown fields, arrays, `null`, or invalid field values (validated before lookup).
- `404 Not Found`: `{"error": "Task not found"}` when the payload is valid but `:id` does not exist.
- `405 Method Not Allowed`: `{"error": "Method not allowed"}` with an `Allow` header. `HEAD` is supported wherever `GET` is.
- `413 Payload Too Large`: `{"error": "Request body too large"}` when the body exceeds 16 KB (16384 bytes). The connection is closed.
- `415 Unsupported Media Type`: `{"error": "Content-Type must be application/json"}` when `POST` or `PATCH` lacks an `application/json` media type.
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
