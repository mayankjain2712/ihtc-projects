import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { URL } from 'node:url'

test('IHTC-4-AC-11: README documents the PATCH example and every error response', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('curl -X POST http://127.0.0.1:3000/api/tasks'))
  const example = readme.split('curl -X PATCH')[1].split('```')[0]
  assert.ok(example.includes('Content-Type: application/json'))
  assert.ok(example.includes('{"title": "Complete PR review validation", "completed": true}'))
  assert.match(readme, /curl -X PATCH http:\/\/127\.0\.0\.1:3000\/api\/tasks\/1/)
  assert.match(readme, /`400 Bad Request`: `{"error": "\.\.\."}`/)
  assert.match(readme, /`404 Not Found`: `{"error": "Task not found"}`/)
  assert.match(readme, /`405 Method Not Allowed`: `{"error": "Method not allowed"}`/)
  assert.match(readme, /`413 Payload Too Large`: `{"error": "Request body too large"}`/)
  assert.match(readme, /`415 Unsupported Media Type`: `{"error": "Content-Type must be application\/json"}`/)
  assert.match(readme, /`500 Internal Server Error`: `{"error": "Internal server error"}`/)
  assert.match(readme, /`507 Insufficient Storage`: `{"error": "Task store capacity reached"}`/)
})

test('IHTC-6: README documents fields selection with curl examples, field names and errors', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  const heading = '### Example: `GET /api/tasks/:id?fields=`'
  assert.ok(readme.includes(heading), 'fields example heading is missing')
  const section = readme.split(heading)[1].split('### Validation')[0]
  assert.match(section, /curl 'http:\/\/127\.0\.0\.1:3000\/api\/tasks\/1'\n/)
  assert.match(section, /curl 'http:\/\/127\.0\.0\.1:3000\/api\/tasks\/1\?fields=id'/)
  assert.match(section, /curl -i 'http:\/\/127\.0\.0\.1:3000\/api\/tasks\/1\?fields=owner'/)
  assert.match(section, /Without `fields` the full task, including `id`, is returned/)
  assert.match(section, /curl 'http:\/\/127\.0\.0\.1:3000\/api\/tasks\/1\?fields=title,completed'/)
  assert.match(section, /`id`, `title` and `completed`/)
  assert.match(section, /case-sensitive/)
  assert.match(section, /Without it the full task is returned/)
  assert.match(section, /`400 Bad Request`: `{"error": "Invalid fields parameter"}`/)
  assert.match(section, /before the task lookup/)
})
