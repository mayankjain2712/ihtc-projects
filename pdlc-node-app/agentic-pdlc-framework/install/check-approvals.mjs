import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function gaps(repo, ruleset, env, owners, minimum=1) {
  const missing = []
  const rules = ruleset.rules ?? []
  const pr = rules.find(r=>r.type==='pull_request')?.parameters
  const checks = rules.find(r=>r.type==='required_status_checks')?.parameters
  const refs = ruleset.conditions?.ref_name
  if (repo.allow_auto_merge !== false) missing.push('disable auto-merge')
  if (ruleset.enforcement !== 'active' || ruleset.target !== 'branch' ||
      ruleset.bypass_actors?.length !== 0 || refs?.exclude?.length !== 0 ||
      !refs?.include?.includes('~DEFAULT_BRANCH')) missing.push('active default branch ruleset without bypass')
  // minimum 0 is the DEMO profile: no approval count, but stale approvals are still dismissed.
  const demo = minimum === 0
  if (!(pr?.required_approving_review_count >= minimum && pr.dismiss_stale_reviews_on_push &&
        (demo || (pr.require_code_owner_review && pr.require_last_push_approval)) && pr.required_review_thread_resolution))
    missing.push(demo ? 'stale approval dismissal and resolved discussions' : 'independent current approval and resolved discussions')
  if (!checks?.strict_required_status_checks_policy ||
      !checks.required_status_checks?.some(c=>c.context==='PDLC live AI review' && c.integration_id===15368))
    missing.push('required PDLC live AI review')
  if (!/^\*[ \t]+@\S+/m.test(owners)) missing.push('default human CODEOWNERS entry')
  if (!env.protection_rules?.some(r=>r.type==='required_reviewers' && r.prevent_self_review &&
      r.reviewers?.length)) missing.push('production reviewers and self-review prevention')
  return missing
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo,minimum='1'] = process.argv.slice(2)
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !/^\d+$/.test(minimum))
    throw Error('Provide owner/repository and optional minimum approvals (0 for the DEMO profile)')
  const api = path=>JSON.parse(execFileSync('gh',['api','repos/'+repo+path],{encoding:'utf8'}))
  const rule = api('/rulesets?per_page=100').find(r=>r.name==='PDLC human approval')
  if (!rule) throw Error('Missing PDLC human approval ruleset')
  const owners = Buffer.from(api('/contents/.github/CODEOWNERS').content,'base64').toString()
  const problems = gaps(api(''),api('/rulesets/'+rule.id),api('/environments/production'),owners,Number(minimum))
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exitCode=1
  } else console.log('Protection settings found. Confirm owners and production reviewers are human.')
}
