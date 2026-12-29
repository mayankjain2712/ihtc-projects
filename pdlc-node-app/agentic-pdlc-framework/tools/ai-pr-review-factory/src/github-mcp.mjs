import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function collect(event, send, lines) {
  let id = 0
  async function request(method, params) {
    send({ jsonrpc: '2.0', id: ++id, method, params })
    for (;;) {
      const line = await lines.next()
      if (line.done) throw Error('GitHub MCP disconnected')
      const message = JSON.parse(line.value)
      if (message.id !== id) continue
      if (message.error || message.result?.isError) throw Error('MCP failed: ' + method)
      return message.result
    }
  }
  await request('initialize', {
    protocolVersion: '2025-06-18', capabilities: {},
    clientInfo: { name: 'pdlc-review', version: '1.0.0' }
  })
  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const pr = event.pull_request
  async function read(method) {
    const result = await request('tools/call', {
      name: 'pull_request_read',
      arguments: { owner: event.repository.owner.login, repo: event.repository.name,
        pullNumber: event.number, method }
    })
    return result.content.map(c => c.text).join('')
  }
  const diff = await read('get_diff')
  const current = JSON.parse(await read('get'))
  if (current.head?.sha !== pr.head.sha || current.base?.sha !== pr.base.sha)
    throw Error('PR changed during review. Rerun on the latest revision.')
  if (!diff.startsWith('diff --git ') || diff.match(/^diff --git /gm)?.length !== pr.changed_files)
    throw Error('Missing or incomplete PR diff')
  return { id: 'PR-' + event.number, revision: pr.head.sha, diff,
    requirements: pr.body || '', checks: {} }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const server = spawn('docker', ['run', '--rm', '-i', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN',
    '-e', 'GITHUB_READ_ONLY=1', '-e', 'GITHUB_TOOLSETS=pull_requests',
    'ghcr.io/github/github-mcp-server@sha256:d8f5526c0257d2a5c5fe06839cb289d663ad20d0d39e59d681f53131716f220e'], { stdio: ['pipe','pipe','inherit'] })
  try {
    const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
    let input
    try {
      input = await collect(event, msg => server.stdin.write(JSON.stringify(msg)+'\n'), lines)
    } catch (error) {
      // Report an incomplete read as INCOMPLETE instead of crashing without a report.
      const pr = event.pull_request
      input = { id: 'PR-' + event.number, revision: pr.head.sha, diff: '', checks: {},
        integrityError: error instanceof Error ? error.message : 'GitHub MCP read failed' }
    }
    writeFileSync(join(process.env.RUNNER_TEMP,'input.json'), JSON.stringify(input), { flag:'wx', mode:0o600 })
  } finally {
    server.stdin.end()
  }
}
