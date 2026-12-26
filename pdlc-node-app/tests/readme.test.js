import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { URL } from 'node:url'

test('IHTC-4-AC-11: README documents the PATCH example and every error response', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(readme, /curl -X PATCH http:\/\/127\.0\.0\.1:3000\/api\/tasks\/1/)
  assert.match(readme, /`400 Bad Request`: `{"error": "\.\.\."}`/)
  assert.match(readme, /`404 Not Found`: `{"error": "Task not found"}`/)
  assert.match(readme, /`405 Method Not Allowed`: `{"error": "Method not allowed"}`/)
  assert.match(readme, /`413 Payload Too Large`: `{"error": "Request body too large"}`/)
  assert.match(readme, /`415 Unsupported Media Type`: `{"error": "Content-Type must be application\/json"}`/)
  assert.match(readme, /`500 Internal Server Error`: `{"error": "Internal server error"}`/)
  assert.match(readme, /`507 Insufficient Storage`: `{"error": "Task store capacity reached"}`/)
})
