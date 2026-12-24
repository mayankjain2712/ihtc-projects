import test from 'node:test'
import assert from 'node:assert/strict'
import { collect } from '../src/github-mcp.mjs'

const pr = { head:{sha:'abc'}, base:{sha:'def'}, body:'AC1', changed_files:1 }
const event = { number:7, repository:{owner:{login:'org'},name:'app'}, pull_request:pr }
const diff = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -0,0 +1 @@\n+ok\n'
async function simulate(current=pr, patch=diff) {
  const requests:any[]=[]
  const replies = [{},patch,JSON.stringify(current)].map((text,i) =>
    JSON.stringify({id:i+1,result:{content:[{text}]}}))
  const input = await collect(event, (msg:any)=>requests.push(msg), replies.values())
  assert.deepEqual(requests.slice(2).map(r=>r.params.arguments.method),['get_diff','get'])
  return input
}
test('MCP reads PR revision, body and diff without assuming CI success',async()=>{
  assert.deepEqual(await simulate(),{id:'PR-7',revision:'abc',requirements:'AC1',diff,checks:{}})
})
test('MCP rejects stale head and incomplete file lists',async()=>{
  await assert.rejects(simulate({...pr,head:{sha:'other'}}),/changed/)
  await assert.rejects(simulate(pr,''),/incomplete/)
})
