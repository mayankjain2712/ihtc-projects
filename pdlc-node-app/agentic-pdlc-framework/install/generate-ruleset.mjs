// Generates the GitHub ruleset that makes the quality gate and human approval mandatory.
// It only prints or writes JSON. Applying it to GitHub is a human decision (see docs/quality-gate.md).
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolvePolicy, loadPolicy } from '../tools/ai-pr-review-factory/src/policy.ts'

export function buildRuleset(policy = resolvePolicy({})) {
  const h = policy.humanApproval
  return {
    name: 'PDLC human approval',
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [
      { type: 'pull_request', parameters: {
        required_approving_review_count: h.minimumApprovals,
        dismiss_stale_reviews_on_push: true,
        require_code_owner_review: h.requireCodeOwners,
        require_last_push_approval: true,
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
  const [flag, out = new URL('config/human-review.ruleset.json', import.meta.url).pathname] = process.argv.slice(2)
  const text = JSON.stringify(buildRuleset(await loadPolicy()), null, 2) + '\n'
  if (flag === '--write') { writeFileSync(out, text); console.log('Wrote', out) }
  else if (flag === '--check') {
    if (readFileSync(out, 'utf8') !== text) { console.error('Ruleset is out of date. Run: node generate-ruleset.mjs --write'); process.exit(1) }
    console.log('Ruleset matches policy.yaml')
  } else process.stdout.write(text)
}
