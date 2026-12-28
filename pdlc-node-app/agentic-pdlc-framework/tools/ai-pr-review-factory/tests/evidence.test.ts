import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir,symlink,writeFile,mkdtemp,readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appDir, baseSources,relatedSources, coverageEvidence } from '../src/evidence.mjs'
import { review, defaultConfig } from '../src/factory.ts'
import { buildPackets } from '../src/context.ts'
import { parseFindings } from '../src/validation.ts'
import type { Provider,ReviewInput } from '../src/types.ts'

process.env.PDLC_APP_DIR='pdlc-node-app/'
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
  const unknown=await run({...input,checks:{...checks,lint:'UNKNOWN'}})
  assert.equal(unknown.status,'INCOMPLETE')
  const pass=await run(input)
  assert.equal(pass.status,'PASS')
  assert.ok(pass.advisories.includes('testing: Optional example'))
  // Agent wording alone never blocks: a generic gap is advisory and the review still passes with warnings.
  const advisory=await run(input,['Missing required behavior'])
  assert.equal(advisory.status,'PASS_WITH_WARNINGS')
  assert.equal(advisory.advisoryGaps.length,1)
  // A gap that names a mandatory policy item stays blocking until the deterministic verifier passes.
  const mandatory=await run({...input,ci:{...ci,coverage:null}},['Coverage threshold evidence is missing'])
  assert.equal(mandatory.status,'INCOMPLETE')
  assert.equal(mandatory.unresolvedMandatory[0].rule,'coverage-thresholds')
  assert.equal((await run({...input,ci:{...ci,coverage:null}})).status,'INCOMPLETE')
  assert.equal((await run({...input,ci:{...ci,ids:{...ci.ids,tests:null}}})).status,'INCOMPLETE')
  await assert.rejects(run({...input,revision:'other'}),/Stale CI/)
})

test('base checkout accepts regular blobs only at the pinned revision',async()=>{
  const {execFileSync}=await import('node:child_process')
  const cwd=process.cwd(),repo=await mkdtemp(join(tmpdir(),'base-'))
  const git=(...args:string[])=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim()
  const src=join(repo,'pdlc-node-app/src')
  await mkdir(src,{recursive:true})
  const calc=join(src,'calc.js')
  await writeFile(calc,'base')
  git('init','-q')
  git('add','.')
  const base=git('write-tree')
  await mkdir(join(src,'dir.js'))
  await writeFile(join(src,'dir.js/file'),'data')
  await symlink('calc.js',join(src,'link.js'))
  git('add','.')
  const tree=git('write-tree')
  await writeFile(calc,'modified')
  try {
    process.chdir(repo)
    assert.equal(baseSources(diff,base)[0].text,'base')
    assert.deepEqual(baseSources(diff.replace('calc.js','link.js'),tree),[])
    assert.deepEqual(baseSources(diff.replace('calc.js','dir.js'),tree),[])
    assert.deepEqual(baseSources(diff,'HEAD'),[])
  } finally {process.chdir(cwd)}
})

test('framework packets include only bounded trusted excerpts outside citation refs',async()=>{
  const yaml=await readFile(new URL('../../../../../.github/workflows/ai-pr-review.yml',import.meta.url),'utf8')
  const patch=diff.replaceAll('src/main.js','agentic-pdlc-framework/tools/ai-pr-review-factory/src/provider.ts')
  const sources=relatedSources(patch,(p:string)=>p.endsWith('.yml')?yaml:'  max_tokens:limit')
  const data={...input,diff:patch,sources}
  const plan=buildPackets(data,config,true)
  const packet=plan.packets.get('security')!
  assert.match(packet.context,/ref: .*pull_request.base.sha/)
  assert.match(packet.context,/node src\/ci-checks.mjs/)
  assert.match(packet.context,/max_tokens:limit/)
  assert.doesNotMatch(packet.context,/OPENROUTER_API_KEY/)
  const limit=buildPackets({...data,sources:[]},config,true).fullBytes
  const small=buildPackets(data,{...config,maxInputBytes:limit},true)
  assert.equal(small.fullBytes,limit)
  assert.equal(small.packets.get('security')!.diff,patch)
})

test('app dir is validated and supports root and subfolder layouts',()=>{
  assert.equal(appDir(''),'')
  assert.equal(appDir('my-app/'),'my-app/')
  for (const bad of [null,'my-app','../x/','/abs/','a/b/','a b/','$&/']) assert.throws(()=>appDir(bad as string))
  const diff='diff --git a/src/main.js b/src/main.js\n--- a/src/main.js\n+++ b/src/main.js\n@@ -1 +1 @@\n import {x} from "./calc.js"\n'
  const read=(name:string)=>name==='src/calc.js'?'export const x=1':''
  assert.deepEqual(relatedSources(diff,read,12000,'').map(s=>s.path),['src/calc.js'])
})

test('unset PDLC_APP_DIR is rejected while an explicit empty value is the repo root',()=>{
  const saved=process.env.PDLC_APP_DIR
  try {
    delete process.env.PDLC_APP_DIR
    assert.throws(()=>appDir(),/PDLC_APP_DIR/)
    assert.throws(()=>baseSources('diff --git a/x b/x\n','a'.repeat(40)),/PDLC_APP_DIR/)
    process.env.PDLC_APP_DIR=''
    assert.equal(appDir(),'')
  } finally { process.env.PDLC_APP_DIR=saved }
})
