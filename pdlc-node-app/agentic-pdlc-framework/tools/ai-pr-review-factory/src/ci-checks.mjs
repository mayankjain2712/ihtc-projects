import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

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

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = join(process.env.RUNNER_TEMP,'input.json')
  const input = JSON.parse(readFileSync(file,'utf8'))
  const names = JSON.parse(process.env.CI_JOB_NAMES || '{}')
  const url = process.env.GITHUB_API_URL+'/repos/'+process.env.GITHUB_REPOSITORY+
    '/commits/'+input.revision+'/check-runs?filter=latest&per_page=100'
  for (let attempt=0; attempt<31; attempt++) {
    const response = await fetch(url,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN}})
    if (!response.ok) throw Error('Check lookup failed: HTTP '+response.status)
    const data = await response.json()
    if (data.total_count > data.check_runs.length) throw Error('Incomplete check list')
    input.checks = evidence(data.check_runs,input.revision,names)
    const states = Object.values(input.checks)
    if (!states.includes('UNKNOWN') || states.includes('FAIL') || attempt===30) break
    await new Promise(resolve=>setTimeout(resolve,10000))
  }
  writeFileSync(file,JSON.stringify(input))
}
