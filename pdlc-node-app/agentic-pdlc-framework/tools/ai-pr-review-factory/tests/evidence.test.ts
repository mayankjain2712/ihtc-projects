import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { relatedSources, coverageEvidence } from '../src/evidence.mjs'
import { review, defaultConfig } from '../src/factory.ts'
import { buildPackets } from '../src/context.ts'
import { parseFindings } from '../src/validation.ts'
import type { Provider,ReviewInput } from '../src/types.ts'

const path='pdlc-node-app/src/main.js'
const diff=`diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -0,0 +1 @@
+import { add } from "./calc.js"
`
const checks={tests:'PASS',lint:'PASS',sast:'PASS'} as const
const workflow=await readFile(new URL('../../../../../.github/workflows/ci.yml',import.meta.url),'utf8')
const script=JSON.parse(await readFile(new URL('../../../../package.json',import.meta.url),'utf8')).scripts['test:coverage']
const coverage=coverageEvidence('PASS',workflow,workflow,script)
const ci={revision:'abc',base:'base',ids:{tests:1,lint:2,sast:3},coverage}
const input:ReviewInput={id:'pr',revision:'abc',requirements:'add',diff,checks,ci}
const config=await defaultConfig()

test('coverage requires the successful test job and pinned threshold recipe',()=>{
  assert.equal(coverage?.branches,85)
  assert.equal(coverageEvidence('UNKNOWN',workflow,workflow,script),null)
  assert.equal(coverageEvidence('PASS',workflow+' changed',workflow,script),null)
  assert.equal(coverageEvidence('PASS',workflow,workflow,script+' || true'),null)
  assert.equal(coverageEvidence('PASS',workflow,workflow,script.replace('lines=90','lines=50')),null)
})

test('only bounded direct source imports outside the diff supply non-citable context',()=>{
  const read=(name:string)=>{assert.equal(name,'pdlc-node-app/src/calc.js');return 'export const add=1'}
  const sources=relatedSources(diff,read)
  assert.equal(sources.length,1)
  assert.deepEqual(relatedSources(diff,read,2),[])
  assert.deepEqual(relatedSources(diff.replace('./calc.js','../.env'),read),[])
  assert.deepEqual(relatedSources(diff+diff.replaceAll('main.js','calc.js'),read),[])
  const packet=buildPackets({...input,sources},config,true).packets.get('testing')!
  assert.match(packet.context,/export const add=1/)
  assert.match(packet.context,/"branches":85/)
  assert.ok(!packet.diff.includes('export const'))
  assert.throws(()=>parseFindings(JSON.stringify({findings:[],gaps:[],advisories:[null]}),'testing',diff,true))
})

async function run(data:ReviewInput,gaps:string[]=[]) {
  const provider:Provider={id:'fixture',model:'fixture',compact:true,async review(){
    return {text:JSON.stringify({findings:[],gaps,advisories:['Optional example']}),
      model:'fixture',usage:{inputTokens:1,outputTokens:1,costUsd:0},finishReason:'stop'}
  }}
  return (await review(data,{provider,runDir:await mkdtemp(join(tmpdir(),'gate-'))})).gate
}

test('optional suggestions stay visible while mandatory gaps, unknown coverage and stale CI block',async()=>{
  const pass=await run(input)
  assert.equal(pass.status,'PASS')
  assert.ok(pass.advisories.includes('testing: Optional example'))
  assert.equal((await run(input,['Missing required behavior'])).status,'INCOMPLETE')
  assert.equal((await run({...input,ci:{...ci,coverage:null}})).status,'INCOMPLETE')
  assert.equal((await run({...input,ci:{...ci,ids:{...ci.ids,tests:null}}})).status,'INCOMPLETE')
  await assert.rejects(run({...input,revision:'other'}),/Stale CI/)
})
