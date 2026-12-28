// Generates the GitHub ruleset that makes the quality gate and human approval mandatory.
// It only prints or writes JSON. Applying it to GitHub is a human decision (see docs/quality-gate.md).
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolvePolicy, loadPolicy, approvalProfile } from '../tools/ai-pr-review-factory/src/policy.ts'

export function buildRuleset(policy = resolvePolicy({}), profile) {
  const h = policy.humanApproval, a = approvalProfile(policy, profile)
  return {
    name: 'PDLC human approval',
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [
      { type: 'pull_request', parameters: {
        required_approving_review_count: a.minimumApprovals,
        dismiss_stale_reviews_on_push: a.dismissStaleReviews,
        require_code_owner_review: a.requireCodeOwners,
        require_last_push_approval: a.requireLastPushApproval,
        required_review_thread_resolution: true
      } },
      { type: 'required_status_checks', parameters: {
        strict_required_status_checks_policy: true,
        required_status_checks: h.requiredStatusChecks.map(context => ({ context, integration_id: h.integrationId }))
      } },
      { type: 'non_fast_forward' },
      { type: 'deletion' }
    ]
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const at = args.indexOf('--profile')
  const profile = at < 0 ? undefined : args.splice(at, 2)[1]?.toUpperCase()
  const [flag, out = new URL(profile && profile !== 'PRODUCTION' ? `config/human-review.${profile.toLowerCase()}.ruleset.json` : 'config/human-review.ruleset.json', import.meta.url).pathname] = args
  const text = JSON.stringify(buildRuleset(await loadPolicy(), profile), null, 2) + '\n'
  if (flag === '--write') { writeFileSync(out, text); console.log('Wrote', out) }
  else if (flag === '--check') {
    if (readFileSync(out, 'utf8') !== text) { console.error('Ruleset is out of date. Run: node generate-ruleset.mjs --write'); process.exit(1) }
    console.log('Ruleset matches policy.yaml')
  } else process.stdout.write(text)
}
