import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, cpSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const workflow = '.github/workflows/ai-pr-review.yml'
const tool = 'agentic-pdlc-framework/tools/ai-pr-review-factory'
function fixture(t, host='github.com') {
  const cwd = mkdtempSync(join(tmpdir(),'pdlc-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const git = (...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim()
  git('init','-q')
  git('remote','add','origin','git@'+host+':org/project.git')
  const path = file=>join(cwd,file)
  cpSync(new URL('../tools/ai-pr-review-factory/',import.meta.url),path(tool),
    {recursive:true,filter:f=>!f.endsWith('/runs')&&!f.endsWith('/.env')})
  const run = mode=>execFileSync(process.execPath,[new URL('ai-pr-review.mjs',import.meta.url).pathname,mode],
    {cwd,encoding:'utf8',env:{...process.env,PATH:'/usr/bin:/bin',GH_HOST:'localhost',GH_CONFIG_DIR:cwd,GH_TOKEN:''}})
  return {git,path,run}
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
