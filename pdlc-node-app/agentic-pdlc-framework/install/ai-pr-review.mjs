import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const git = (...args) => execFileSync('git', args, { encoding:'utf8' }).trim()
const mode = process.argv[2] ?? '--install'
if (!['--check','--install','--stage'].includes(mode)) throw Error('Use --check, --install or --stage')
process.chdir(git('rev-parse','--show-toplevel'))
const remote = git('remote').split('\n').includes('origin') ? git('remote','get-url','origin') : ''
const repo = remote.match(/^(?:https:\/\/(?:[^/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)\/?(?:\.git)?$/i)?.[1]
if (!repo) {
  console.log('Skipped AI PR workflow: no GitHub.com origin')
  process.exit(0)
}
const workflow = '.github/workflows/ai-pr-review.yml'
const template = new URL('.github/workflows/ai-pr-review.yml',import.meta.url)
const suffix = 'agentic-pdlc-framework/tools/ai-pr-review-factory/'
// The app may live at the repo root or in exactly one subfolder (monorepo).
// Every path segment must be a real directory, never a symlink.
const realTool = prefix => {
  const parts = (prefix+suffix).split('/').filter(Boolean)
  return parts.every((_,i)=>{
    const stat = lstatSync(parts.slice(0,i+1).join('/'),{throwIfNoEntry:false})
    return stat?.isDirectory() && !stat.isSymbolicLink()
  })
}
const candidates = ['',...readdirSync('.',{withFileTypes:true}).filter(d=>d.isDirectory() && !d.isSymbolicLink())
  .map(d=>d.name+'/').sort()].filter(realTool)
const preserved = existsSync('.github/workflows/ai-pr-review.yaml') && !existsSync(workflow)
if (candidates.length > 1) throw Error('Ambiguous app folders: '+candidates.map(c=>c||'./').join(', '))
if (!candidates.length && !preserved) throw Error('Cannot find '+suffix+' at the repo root or in one subfolder')
const appDir = candidates[0] ?? ''
// Rendered into YAML and shell contexts: allow only plain path characters.
// Keep identical to appDir() in the review tool's src/evidence.mjs (contract-tested).
if (!/^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)?$/.test(appDir)) throw Error('Unsafe app folder name: '+appDir)
const tool = appDir + suffix
const rendered = Buffer.from(readFileSync(template,'utf8').replaceAll('__APP_DIR__',()=>appDir))
const runtime = [
  'package.json','factory.config.json','.gitignore','skills/review-contract.md',
  ...['architecture','code','performance','requirements','security','testing'].map(a=>'agents/'+a+'.md'),
  'policy.yaml',
  ...['cli.ts','ci-checks.mjs','collector.ts','context.ts','diff.ts','evidence.mjs','factory.ts','gaps.ts','gate.ts','github-mcp.mjs','header.ts','policy.ts','proof.ts','provider.ts','reliability.ts','types.ts','validation.ts','yaml-lite.ts'].map(f=>'src/'+f)
].map(file=>tool+file)
for (const path of ['.github',dirname(workflow),workflow]) {
  if (lstatSync(path,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Refusing symlink: '+path)
}
const tracked = new Set(git('ls-files','--',workflow,...runtime).split('\n'))
const inHead = new Set(git('rev-parse','--revs-only','HEAD') ?
  git('ls-tree','-r','--name-only','HEAD','--',workflow,...runtime).split('\n') : [])
if (!existsSync(workflow) && existsSync('.github/workflows/ai-pr-review.yaml')) {
  console.log('Preserved existing ai-pr-review.yaml')
  process.exit(0)
}
if (existsSync(workflow) && !readFileSync(workflow).equals(rendered)) {
  console.log('Preserved custom workflow. Verify manually:',workflow)
  process.exit(0)
}
if (!existsSync(workflow)) {
  if (tracked.has(workflow) || inHead.has(workflow)) {
    throw Error('Workflow deletion detected. Resolve it before installation.')
  }
  if (mode === '--check') console.log('Workflow not yet installed')
  else {
    mkdirSync(dirname(workflow),{recursive:true})
    writeFileSync(workflow,rendered,{flag:'wx'})
    console.log('Installed',workflow)
  }
} else console.log('Workflow already installed')
const pending = [workflow,...runtime].filter(file=>!tracked.has(file))
if (mode === '--stage' && pending.length) {
  for (const file of pending) {
    if (!lstatSync(file).isFile()) throw Error('Expected regular file: '+file)
    if (inHead.has(file)) throw Error('Resolve staged deletion: '+file)
  }
  git('add','--',...pending)
  console.log('Staged new review files:',pending)
}
if (mode !== '--stage') {
  const metadata = path => {
    try {
      return JSON.parse(execFileSync('gh',['api','repos/'+repo+'/actions/'+path],
        { encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:8000 }))
    } catch { return null }
  }
  const flag = metadata('variables/AI_PR_REVIEW_LIVE')
  const model = metadata('variables/OPENROUTER_MODEL')
  const key = metadata('secrets/OPENROUTER_API_KEY')
  console.log(repo, 'Live flag:',flag?.value ?? 'unknown or unset',
    'Model:',model?.value ? 'configured':'unknown or unset',
    'Key metadata:',key?.name ? 'present':'unknown or unset')
}
