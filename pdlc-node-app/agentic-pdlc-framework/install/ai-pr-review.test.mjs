import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, cpSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const workflow = '.github/workflows/ai-pr-review.yml'
const tool = 'agentic-pdlc-framework/tools/ai-pr-review-factory'
function fixture(t, host='github.com', app='') {
  const cwd = mkdtempSync(join(tmpdir(),'pdlc-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const git = (...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim()
  git('init','-q')
  git('remote','add','origin','git@'+host+':org/project.git')
  const path = file=>join(cwd,file)
  const base = app ? app+'/' : ''
  cpSync(new URL('../tools/ai-pr-review-factory/',import.meta.url),path(base+tool),
    {recursive:true,filter:f=>!f.endsWith('/runs')&&!f.endsWith('/.env')})
  const run = mode=>execFileSync(process.execPath,[new URL('ai-pr-review.mjs',import.meta.url).pathname,mode],
    {cwd,encoding:'utf8',env:{...process.env,PATH:'/usr/bin:/bin',GH_HOST:'localhost',GH_CONFIG_DIR:cwd,GH_TOKEN:''}})
  return {git,path,run,base}
}
test('first PR stages only required files and repeat installation is clean',t=>{
  const {git,path,run}=fixture(t)
  writeFileSync(path(tool+'/.env'),'TEST=example')
  writeFileSync(path('unrelated'),'test')
  run('--check')
  assert.ok(!existsSync(path(workflow)))
  run('--install')
  assert.equal(git('ls-files'),'')
  run('--stage')
  const files = git('ls-files').split('\n')
  assert.ok(files.includes(workflow) && files.includes(tool+'/src/github-mcp.mjs'))
  assert.ok(!files.some(f=>/unrelated|\.env|examples|tests/.test(f)))
  git('-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','bootstrap')
  run('--stage')
  assert.equal(git('diff','--cached','--name-only'),'')
})
test('preserve custom workflow',t=>{
  const {git,path,run}=fixture(t)
  mkdirSync(path('.github/workflows'),{recursive:true})
  writeFileSync(path(workflow),'custom')
  run('--stage')
  assert.equal(readFileSync(path(workflow),'utf8'),'custom')
  assert.equal(git('ls-files'),'')
})
test('skip non-GitHub origin',t=>{
  const {path,run}=fixture(t,'gitlab.com')
  run('--stage')
  assert.ok(!existsSync(path(workflow)))
})
test('monorepo app folder gets a rendered workflow and prefixed runtime',t=>{
  const {git,path,run,base}=fixture(t,'github.com','my-app')
  run('--stage')
  const yaml = readFileSync(path(workflow),'utf8')
  assert.ok(!yaml.includes('__APP_DIR__'))
  assert.ok(yaml.includes('working-directory: my-app/'+tool))
  assert.ok(yaml.includes('tool=my-app/'+tool+'/src'))
  assert.ok(yaml.includes('path: my-app/'+tool+'/runs/review/report.*'))
  assert.ok(/^    env:\n      PDLC_APP_DIR: 'my-app\/'$/m.test(yaml))
  assert.ok(git('ls-files').split('\n').includes(base+tool+'/src/github-mcp.mjs'))
})
test('root app renders an empty app dir',t=>{
  const {path,run}=fixture(t)
  run('--install')
  const yaml = readFileSync(path(workflow),'utf8')
  assert.ok(yaml.includes('working-directory: '+tool) && yaml.includes('tool='+tool+'/src'))
  assert.ok(yaml.includes('path: '+tool+'/runs/review/report.*') && yaml.includes("PDLC_APP_DIR: ''"))
})
test('repo workflow matches the template rendered for its app folder',()=>{
  const template = readFileSync(new URL('.github/workflows/ai-pr-review.yml',import.meta.url),'utf8')
  const root = new URL('../../../.github/workflows/ai-pr-review.yml',import.meta.url)
  assert.ok(existsSync(root),'root workflow must exist in this repo')
  assert.equal(readFileSync(root,'utf8'),template.replaceAll('__APP_DIR__','pdlc-node-app/'))
})
test('ambiguous, missing and unsafe app folders fail closed',t=>{
  const a=fixture(t,'github.com','app-a')
  cpSync(a.path('app-a'),a.path('app-b'),{recursive:true})
  assert.throws(()=>a.run('--install'),/Error: Ambiguous app folders: app-a\/, app-b\//)
  assert.ok(!existsSync(a.path(workflow)) && a.git('ls-files')==='')
  const both=fixture(t); cpSync(both.path('agentic-pdlc-framework'),both.path('sub/agentic-pdlc-framework'),{recursive:true})
  assert.throws(()=>both.run('--install'),/Ambiguous/)
  const none=fixture(t); rmSync(none.path('agentic-pdlc-framework'),{recursive:true})
  assert.throws(()=>none.run('--install'),/Error: Cannot find/)
  assert.ok(!existsSync(none.path(workflow)))
  const bad=fixture(t,'github.com','bad name$&')
  assert.throws(()=>bad.run('--install'),/Unsafe/)
})
test('underscore app folders and preserved yaml workflows are accepted',t=>{
  const u=fixture(t,'github.com','my_app')
  u.run('--install')
  assert.ok(readFileSync(u.path(workflow),'utf8').includes("PDLC_APP_DIR: 'my_app/'"))
  const k=fixture(t); rmSync(k.path('agentic-pdlc-framework'),{recursive:true})
  mkdirSync(k.path('.github/workflows'),{recursive:true})
  writeFileSync(k.path('.github/workflows/ai-pr-review.yaml'),'custom')
  assert.match(k.run('--install'),/Preserved existing/)
})
test('symlinked tool folders are not candidates',t=>{
  const f=fixture(t,'github.com','real-app')
  symlinkSync(f.path('real-app'),f.path('linked-app'))
  f.run('--install')
  assert.ok(readFileSync(f.path(workflow),'utf8').includes("PDLC_APP_DIR: 'real-app/'"))
})
test('app folder pattern matches the review runtime validator',()=>{
  const re = file=>readFileSync(new URL(file,import.meta.url),'utf8').match(/\^\(\?:\[A-Za-z0-9_\][^\n]*?\)\?\$/)?.[0]
  const installer = re('ai-pr-review.mjs')
  assert.ok(installer)
  assert.equal(installer,re('../tools/ai-pr-review-factory/src/evidence.mjs'))
})
