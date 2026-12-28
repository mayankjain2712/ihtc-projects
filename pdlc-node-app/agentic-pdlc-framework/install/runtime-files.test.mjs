import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

// Scenario 20: the installer must copy every file the review runtime needs, and nothing that is missing.
const tool = new URL('../tools/ai-pr-review-factory/', import.meta.url)
const installer = readFileSync(new URL('ai-pr-review.mjs', import.meta.url), 'utf8')
const list = installer.match(/\.\.\.\[([^\]]*)\]\.map\(f=>'src\/'\+f\)/)[1].match(/'([^']+)'/g).map(s => 'src/' + s.slice(1, -1))
const extra = ['policy.yaml', 'package.json', 'factory.config.json']

test('every installed runtime file exists in the tool', () => {
  for (const file of [...list, ...extra]) assert.ok(existsSync(new URL(file, tool)), file)
})

test('every local import of an installed runtime file is itself installed', () => {
  const installed = new Set(list)
  for (const file of list) {
    const source = readFileSync(new URL(file, tool), 'utf8')
    for (const [, ref] of source.matchAll(/from\s+["']\.\/([\w.-]+\.(?:ts|mjs))["']/g)) {
      assert.ok(installed.has('src/' + ref), `${file} imports ./${ref} which the installer does not copy`)
    }
  }
})

test('the installer copies the policy that the workflow reads from the base checkout', () => {
  assert.ok(installer.includes("'policy.yaml'"))
  const workflow = readFileSync(new URL('.github/workflows/ai-pr-review.yml', import.meta.url), 'utf8')
  assert.ok(workflow.includes('--policy policy.yaml'))
})
