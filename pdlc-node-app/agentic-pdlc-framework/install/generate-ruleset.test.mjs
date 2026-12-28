import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildRuleset } from './generate-ruleset.mjs'
import { gaps } from './check-approvals.mjs'
import { resolvePolicy } from '../tools/ai-pr-review-factory/src/policy.ts'

const file = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const env = { protection_rules: [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [{}] }] }

test('committed ruleset equals the one generated from policy.yaml', () => {
  assert.deepEqual(JSON.parse(file('config/human-review.ruleset.json')), buildRuleset())
})

test('generated ruleset satisfies the approval checker', () => {
  assert.deepEqual(gaps({ allow_auto_merge: false }, buildRuleset(), env, '* @org/team'), [])
})

test('required checks and approvals follow the policy', () => {
  const r = buildRuleset(resolvePolicy({ humanApproval: { minimumApprovals: 2, requiredStatusChecks: ['PDLC live AI review', 'Extra gate'] } }))
  assert.equal(r.rules[0].parameters.required_approving_review_count, 2)
  assert.deepEqual(r.rules[1].parameters.required_status_checks.map(c => c.context), ['PDLC live AI review', 'Extra gate'])
})

test('the review workflow is read-only and can neither approve nor merge', () => {
  const wf = file('.github/workflows/ai-pr-review.yml')
  assert.match(wf, /permissions:\n {2}contents: read\n {2}checks: read\n {2}pull-requests: read/)
  assert.doesNotMatch(wf, /pull-requests: write|contents: write|gh pr (merge|review)|--approve|auto-?merge|\/reviews|\/merge/i)
  assert.match(wf, /status === 'PASS_WITH_WARNINGS'/)
  assert.match(wf, /Awaiting independent human review\. No automatic merge\./)
})
