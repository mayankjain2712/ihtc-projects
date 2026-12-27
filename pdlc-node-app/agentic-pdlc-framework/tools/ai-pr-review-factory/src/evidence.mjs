import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'

// Repo-relative app folder with trailing slash, or '' when the app is the repo root.
// The workflow always sets PDLC_APP_DIR; an unset or unsafe value fails closed.
export function appDir(value = process.env.PDLC_APP_DIR) {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)?$/.test(value))
    throw Error('PDLC_APP_DIR must be empty or a single folder name ending in /')
  return value
}

// Only Git blobs on the trusted base. Never follow worktree symlinks, run PR
// code, or turn a filename supplied in a diff into an arbitrary filesystem read.
export function relatedSources(diff, read, limit = 12000, app = appDir()) {
  const factory = app + 'agentic-pdlc-framework/tools/ai-pr-review-factory/'
  const roots = [app + 'src/', factory + 'src/']
  const changed = new Set()
  const candidates = new Set()
  for (const block of diff.split(/(?=^diff --git )/m)) {
    const paths = /^diff --git a\/(\S+) b\/(\S+)$/m.exec(block)
    if (!paths) return []
    changed.add(paths[1])
    changed.add(paths[2])
    const file = paths[2]
    if (!file.startsWith(app) || !/\.[cm]?[jt]s$/.test(file)) continue
    for (const [,ref] of block.matchAll(/^[ +].*?\bfrom\s*["'](\.{1,2}\/[^"'\n]+)["']/gm)) {
      const path = posix.join(posix.dirname(file),ref)
      if (roots.some(root=>path.startsWith(root) && /^[\w-]+\.[cm]?[jt]s$/.test(path.slice(root.length)))) candidates.add(path)
    }
  }
  const result = []
  function include(path,text) {
    if (!text || text.includes('\0') || Buffer.byteLength(text)>limit) return
    limit -= Buffer.byteLength(text)
    result.push({path,text})
  }
  if ([...changed].some(path=>path.startsWith(factory) || path.startsWith('.github/workflows/'))) {
    const workflow='.github/workflows/ai-pr-review.yml'
    const yaml=read(workflow) || ''
    // Only selected base lines, never resolved credentials or arbitrary workflow paths.
    include(workflow,[...new Set(yaml.split('\n').filter(line=>
      /contents: read|checks: read|working-directory:|checkout@|ref: |persist-credentials:|^ +if: steps.runtime|node src\/ci-checks|human review/.test(line)
    ))].join('\n'))
    const provider=factory+'src/provider.ts'
    include(provider,read(provider)?.match(/^ +max_tokens:.*$/m)?.[0])
    const validator=factory+'src/validation.ts'
    include(validator,read(validator)?.match(/^function locate\([\s\S]*?^}/m)?.[0])
    candidates.add(factory+'src/diff.ts')
  }
  for (const path of [...candidates].slice(0,16)) {
    if (changed.has(path)) continue
    include(path,read(path))
  }
  return result
}

export function baseSources(diff, sha, app = appDir()) {
  if (!/^[a-f0-9]{40}$/.test(sha)) return []
  return relatedSources(diff,(path)=>{
    try {
      const spec = sha+':'+path
      const git = (...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:16384,stdio:['ignore','pipe','ignore']})
      if (!git('ls-tree',sha,'--',':(top,literal)'+path).startsWith('100644 blob ')) return ''
      return git('cat-file','blob',spec)
    } catch { return '' }
  },12000,app)
}

export function coverageEvidence(tests, headWorkflow, trustedWorkflow, script) {
  if (tests!=='PASS' || !headWorkflow || headWorkflow!==trustedWorkflow ||
      !trustedWorkflow.includes('run: npm run test:coverage && npm run test:pdlc')) return null
  for (const include of ['src/app.js','src/*.js']) {
    const exclude = include==='src/*.js' ? " --test-coverage-exclude='src/server.js'" : ''
    const command = "node --experimental-test-coverage --test-coverage-include='"+include+"'"+exclude+
      ' --test-coverage-lines=90 --test-coverage-branches=85 --test-coverage-functions=90 --test tests/*.test.js'
    if (script===command) return {include,exclude:exclude?'src/server.js':null,lines:90,branches:85,functions:90}
  }
  return null
}
