import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { coverageEvidence, baseSources } from './evidence.mjs'

const required = ['tests','lint','sast']
export function evidence(runs, sha, names) {
  const labels = required.map(key => names[key] ?? key)
  if (new Set(labels).size !== required.length || labels.some(n => typeof n !== 'string' || !n.trim()))
    throw Error('Configure three distinct CI job names')
  return Object.fromEntries(required.map((key,i) => {
    const matches = runs.filter(r => r.head_sha === sha && r.app?.id === 15368 && r.name === labels[i])
    const run = matches.length === 1 && matches[0]
    const state = !run || run.status !== 'completed' ? 'UNKNOWN' :
      run.conclusion === 'success' ? 'PASS' : run.conclusion === 'failure' ? 'FAIL' : 'UNKNOWN'
    return [key,state]
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = join(process.env.RUNNER_TEMP,'input.json')
  const input = JSON.parse(readFileSync(file,'utf8'))
  const names = JSON.parse(process.env.CI_JOB_NAMES || '{}')
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'))
  if (input.revision !== event.pull_request.head.sha) throw Error('Mismatched CI revision')
  const base = event.pull_request.base.sha
  const repo = process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY
  async function content(path) {
    const response = await fetch(repo+'/contents/'+path+'?ref='+encodeURIComponent(input.revision),{
      headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github.raw+json'}
    })
    if (!response.ok) throw Error('Cannot verify CI recipe: HTTP '+response.status)
    return response.text()
  }
  let runs=[]
  const url = repo+
    '/commits/'+input.revision+'/check-runs?filter=latest&per_page=100'
  for (let attempt=0; attempt<31; attempt++) {
    const response = await fetch(url,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN}})
    if (!response.ok) throw Error('Check lookup failed: HTTP '+response.status)
    const data = await response.json()
    if (data.total_count > data.check_runs.length) throw Error('Incomplete check list')
    runs = data.check_runs
    input.checks = evidence(runs,input.revision,names)
    const states = Object.values(input.checks)
    if (!states.includes('UNKNOWN') || states.includes('FAIL') || attempt===30) break
    await new Promise(resolve=>setTimeout(resolve,10000))
  }
  const ids = Object.fromEntries(required.map(key=>[key,input.checks[key]==='UNKNOWN' ? null :
    runs.find(r=>r.head_sha===input.revision && r.app?.id===15368 && r.name===(names[key]??key))?.id]))
  let coverage=null
  if (input.checks.tests==='PASS') {
    try {
      const workflow='.github/workflows/ci.yml'
      const trusted=readFileSync(join(process.env.GITHUB_WORKSPACE,workflow),'utf8')
      const manifest=JSON.parse(await content('pdlc-node-app/package.json'))
      coverage=coverageEvidence(input.checks.tests,await content(workflow),trusted,manifest.scripts?.['test:coverage'])
    } catch { console.error('Coverage recipe unavailable; leaving evidence unknown') }
  }
  input.ci={revision:input.revision,base,ids,coverage}
  input.sources=[]
  const config=JSON.parse(readFileSync('factory.config.json','utf8'))
  for (const source of baseSources(input.diff,base)) {
    input.sources.push(source)
    if (Buffer.byteLength(JSON.stringify(input))>config.maxInputBytes) input.sources.pop()
  }
  writeFileSync(file,JSON.stringify(input))
}
