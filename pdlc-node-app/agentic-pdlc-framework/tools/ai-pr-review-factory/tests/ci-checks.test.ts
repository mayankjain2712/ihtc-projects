import test from 'node:test'
import assert from 'node:assert/strict'
import {evidence} from '../src/ci-checks.mjs'
const jobs = ['tests','lint','sast'].map(name=>({name,app:{id:15368},head_sha:'abc',status:'completed',conclusion:'success'}))
test('current CI results match the configured jobs',()=>{
  assert.deepEqual(evidence(jobs,'abc',{}),{tests:'PASS',lint:'PASS',sast:'PASS'})
  assert.equal(evidence([{...jobs[0],conclusion:'failure'}],'abc',{}).tests,'FAIL')
})
test('stale, duplicate, skipped or wrong app results never count as passes',()=>{
  assert.equal(evidence(jobs,'old',{}).tests,'UNKNOWN')
  assert.equal(evidence([...jobs,...jobs],'abc',{}).tests,'UNKNOWN')
  assert.equal(evidence([{...jobs[0],app:{id:2}}],'abc',{}).tests,'UNKNOWN')
  assert.equal(evidence([{...jobs[0],conclusion:'skipped'}],'abc',{}).tests,'UNKNOWN')
  assert.throws(()=>evidence(jobs,'abc',{lint:'tests'}))
})
