import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { dir } from '../tools/ai-pr-review-factory/tests/helpers.ts'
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
  const r = buildRuleset(resolvePolicy({ humanApproval: { requiredStatusChecks: ['PDLC live AI review', 'Extra gate'], profiles: { PRODUCTION: { minimumApprovals: 2 } } } }))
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

test('PRODUCTION is the default profile: one independent approval, stale dismissal, code owners', () => {
  const p = buildRuleset().rules[0].parameters
  assert.deepEqual([p.required_approving_review_count, p.dismiss_stale_reviews_on_push, p.require_code_owner_review, p.require_last_push_approval], [1, true, true, true])
  assert.equal(resolvePolicy({}).humanApproval.profile, 'PRODUCTION')
})

test('DEMO profile: zero approvals, manual merge, quality gate still mandatory', () => {
  const r = buildRuleset(resolvePolicy({}), 'DEMO')
  assert.equal(r.rules[0].parameters.required_approving_review_count, 0)
  assert.equal(r.rules[0].parameters.dismiss_stale_reviews_on_push, true)
  assert.equal(r.rules[1].parameters.required_status_checks[0].context, 'PDLC live AI review')
  assert.equal(r.bypass_actors.length, 0)
  assert.equal(resolvePolicy({}).humanApproval.aiMayMerge, false)
  assert.equal(resolvePolicy({}).humanApproval.manualMergeOnly, true)
  assert.deepEqual(JSON.parse(file('config/human-review.demo.ruleset.json')), r)
  assert.deepEqual(gaps({ allow_auto_merge: false }, r, env, '* @org/team', 0), [])
  assert.ok(gaps({ allow_auto_merge: false }, r, env, '* @org/team', 1).length > 0, 'DEMO never passes the PRODUCTION check')
  assert.ok(gaps({ allow_auto_merge: true }, r, env, '* @org/team', 0).includes('disable auto-merge'))
})

test('a policy cannot weaken PRODUCTION, drop the gate check or enable AI merge', () => {
  assert.throws(() => resolvePolicy({ humanApproval: { profiles: { PRODUCTION: { minimumApprovals: 0 } } } }), /PRODUCTION/)
  assert.throws(() => resolvePolicy({ humanApproval: { profiles: { DEMO: { dismissStaleReviews: false } } } }), /DEMO/)
  assert.throws(() => resolvePolicy({ humanApproval: { requiredStatusChecks: [] } }), /quality gate/)
  assert.throws(() => resolvePolicy({ humanApproval: { aiMayMerge: true } }), /manual only/)
  assert.throws(() => resolvePolicy({ humanApproval: { profile: 'NOPE' } }), /unknown profile/)
})

test('a policy-selected DEMO write leaves the production artifact unchanged', async () => {
  const cwd = await dir()
  const tool = 'tools/ai-pr-review-factory'
  for (const path of ['install/generate-ruleset.mjs','install/config',tool+'/src',tool+'/policy.yaml'])
    cpSync(new URL('../'+path, import.meta.url), join(cwd,path), { recursive:true })
  const policy = join(cwd,tool,'policy.yaml')
  writeFileSync(policy,readFileSync(policy,'utf8').replace('profile: PRODUCTION','profile: DEMO'))
  const run = (...args) => execFileSync(process.execPath,['install/generate-ruleset.mjs',...args],{cwd,stdio:'pipe'})
  run('--write')
  assert.equal(readFileSync(join(cwd,'install/config/human-review.ruleset.json'),'utf8'),file('config/human-review.ruleset.json'))
  run('--check')
  assert.throws(() => run('--write','--profile'))
})

test('the generated ruleset cannot omit or reassign the mandatory Actions check', () => {
  for (const humanApproval of [{requiredStatusChecks:['Extra gate']},{integrationId:1}])
    assert.throws(() => buildRuleset(resolvePolicy({ humanApproval })), /PDLC live AI review/)
})
