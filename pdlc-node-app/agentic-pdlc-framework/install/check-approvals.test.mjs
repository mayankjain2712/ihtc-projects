import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gaps } from './check-approvals.mjs'
const policy = JSON.parse(readFileSync(new URL('config/human-review.ruleset.json',import.meta.url)))
const env = {protection_rules:[{type:'required_reviewers',prevent_self_review:true,reviewers:[{}]}]}
const check = (rules=policy,production=env,min=1)=>gaps({allow_auto_merge:false},rules,production,'* @org/team',min)
test('configured protections meet baseline',()=>assert.deepEqual(check(),[]))
test('stale review, bypass and insufficient count blocked',()=>{
  const altered=structuredClone(policy)
  altered.rules[0].parameters.dismiss_stale_reviews_on_push=false
  altered.bypass_actors.push({})
  assert.equal(check(altered).length,2)
  assert.equal(check(policy,env,2).length,1)
})
test('absent environment or AI gate is not verified',()=>{
  assert.equal(check({...policy,rules:policy.rules.slice(0,1)},{}).length,2)
})
