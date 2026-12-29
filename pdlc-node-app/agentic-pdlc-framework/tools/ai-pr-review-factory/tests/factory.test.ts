import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { review,defaultConfig,qualityGate } from "../src/factory.ts";
import { MockProvider } from "../src/provider.ts";
import { parseFindings,validate } from "../src/validation.ts";
import type { AgentResult, Provider, ReviewInput } from "../src/types.ts";
const risky:ReviewInput=JSON.parse(await readFile(new URL("../examples/risky-pr.json",import.meta.url),"utf8"));
const clean:ReviewInput=JSON.parse(await readFile(new URL("../examples/clean-pr.json",import.meta.url),"utf8"));
clean.ci={revision:clean.revision,base:"b",ids:{tests:11,lint:12,sast:13},coverage:{include:"src/**",exclude:null,lines:95,branches:90,functions:95}};
const dir=()=>mkdtemp(join(tmpdir(),"pr-test-"));
const config=await defaultConfig();
const allChecks={tests:"PASS",lint:"PASS",sast:"PASS"} as const;
test("mock catches grounded SQL injection and unsafe parse",async()=>{
  const result=await review(risky,{provider:new MockProvider(),runDir:await dir()});
  assert.equal(result.gate.status,"FAIL");
  assert.equal(result.gate.blockers,1);
  assert.equal(result.telemetry.calls,6);
  assert.equal(result.telemetry.knownCostUsd,0);
  assert.equal(result.gate.findings.some(f=>f.ruleId==="UNSAFE_PARSE"),true);
});
test("clean mock remains INCOMPLETE, not falsely approved",async()=>{
  const result=await review({...clean,checks:allChecks},{provider:new MockProvider(),runDir:await dir()});
  assert.equal(result.gate.status,"INCOMPLETE");
});
test("deterministic gate requires all checks and agent results",()=>{
  const results:AgentResult[]=config.agents.map(agent=>({agent,model:"test",status:"COMPLETE",findings:[],gaps:[],durationMs:1,usage:{inputTokens:1,outputTokens:1,costUsd:0}}));
  assert.equal(qualityGate({...clean,checks:allChecks},config,results).status,"PASS");
  assert.equal(qualityGate(clean,config,results).status,"INCOMPLETE");
  assert.equal(qualityGate({...clean,checks:{...allChecks,sast:"FAIL"}},config,results).status,"FAIL");
  assert.equal(qualityGate({...clean,checks:allChecks},config,results.slice(1)).status,"INCOMPLETE");
});
test("reject invented evidence",()=>{
  assert.throws(()=>parseFindings(JSON.stringify({findings:[{severity:"BLOCKER",ruleId:"fake",file:"src/users.js",line:99,evidence:"fake",message:"fake",recommendation:"fix"}],gaps:[]}),"security",risky.diff),/evidence/);
});
test("resume reuses results, changed inputs fail",async()=>{
  const runDir=await dir(),provider=new MockProvider();
  await review(clean,{provider,runDir});
  const report=await review(clean,{provider,runDir,resume:true});
  assert.equal(report.telemetry.calls,6);
  await assert.rejects(review({...clean,revision:"new",ci:{...clean.ci!,revision:"new"}},{provider,runDir,resume:true}),/matching/);
});
test("budget stops next request; accurately records overshoot",async()=>{
  const provider:Provider={id:"test",model:"test",async review(){return {text:'{"findings":[],"gaps":[]}',model:"test",usage:{inputTokens:10,outputTokens:5,costUsd:.11},finishReason:"stop"};}};
  const report=await review(clean,{provider,config:{...config,maxObservedCostUsd:.1},runDir:await dir()});
  assert.equal(report.telemetry.calls,1);
  assert.equal(report.telemetry.knownCostUsd,.11);
  assert.equal(report.gate.status,"INCOMPLETE");
});
test("missing telemetry stops additional requests",async()=>{
  const provider:Provider={id:"test",model:"test",async review(){throw Error("simulated upstream failure");}};
  const report=await review(clean,{provider,runDir:await dir()});
  assert.equal(report.telemetry.calls,1);
  assert.equal(report.telemetry.usageComplete,false);
  assert.equal(report.gate.status,"INCOMPLETE");
});
test("oversized input is rejected rather than truncated",()=>{
  assert.throws(()=>validate(risky,{...config,maxInputBytes:10}),/context byte limit/);
});
