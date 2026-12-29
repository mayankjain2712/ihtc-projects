import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {defaultConfig, review} from "../src/factory.ts";
import {parseFindings} from "../src/validation.ts";
import type {Provider, ReviewInput} from "../src/types.ts";

const input: ReviewInput = {
  id:"fixture", revision:"a1", requirements:"Test both branches",
  checks:{lint:"PASS",tests:"PASS",sast:"PASS"},ci:{revision:"a1",base:"b",ids:{tests:11,lint:12,sast:13},coverage:{include:"src/**",exclude:null,lines:95,branches:90,functions:95}},
  diff:"--- a/check.ts\n+++ b/check.ts\n@@ -8,2 +8,3 @@\n unchanged\n-old\n+validate(x);\n+save(x);"
};
const good={ref:1,ruleId:"VALIDATE",severity:"WARNING",message:"Missing invalid input test",
  evidence:"validate(x)",recommendation:"Add a negative test"};
const bad={...good,ref:2,ruleId:"SAVE",evidence:"PRIVATE_INVALID_EXCERPT"};
const corrected={...bad,evidence:"save(x)"};
const output=(...findings:object[])=>JSON.stringify({findings,gaps:[]});
const policy=await defaultConfig();
const temp=()=>mkdtemp(join(tmpdir(),"testing-review-"));

function stub(second:object[]=[], first:object[]=[good,bad]) {
  const calls:string[]=[];
  const provider:Provider={id:"stub",model:"stub",compact:true,async review({agent,context}) {
    const retry=calls.includes(agent);
    calls.push(agent);
    if (retry) assert.ok(!context.includes(bad.evidence));
    return {text:agent==="testing"?output(...(retry?second:first)):output(),model:"stub",
      usage:{inputTokens:10,outputTokens:5,costUsd:0.01},finishReason:"stop"};
  }};
  return {provider,calls};
}

test("testing citations may quote the exact annotated line but never another line",()=>{
  const result=parseFindings(output({...good,evidence:"+1 validate(x);"}),"testing",input.diff,true);
  assert.equal(result.findings[0].evidence,"validate(x);");
  assert.equal(result.findings[0].line,9);
  for(const evidence of ["+2 validate(x);", "+1 save(x);", "+1 ", "unchanged", "old"]) {
    assert.throws(()=>parseFindings(output({...good,evidence}),"testing",input.diff,true));
  }
});

test("failed citations retain valid findings and sanitized diagnostics in both reports",async()=>{
  const {provider,calls}=stub([], [good,bad,{...good,ref:999}]);
  const runDir=await temp();
  const report=await review(input,{provider,runDir,config:{...policy,maxCalls:6}});
  assert.deepEqual(calls,policy.agents);
  assert.equal(report.gate.status,"INCOMPLETE");
  assert.equal(report.gate.findings.length,1);
  for(const file of ["report.json","report.md","checkpoint.json"]){
    const content=await readFile(join(runDir,file),"utf8");
    assert.match(content,/Finding 2.*ref 2.*line 10.*evidence/i);
    assert.match(content,/Finding 3.*ref 999.*unknown/i);
    assert.ok(!content.includes(bad.evidence));
  }
});

test("legacy evidence never moves to a different line to make the quote match",()=>{
  const {ref,...legacy}=good;
  assert.throws(()=>parseFindings(output({...legacy,file:"check.ts",line:10}),"testing",input.diff),/line 10.*evidence/);
});

test("one budgeted correction follows all mandatory reviews and is counted on resume",async()=>{
  const {provider,calls}=stub([corrected]);
  const options={provider,runDir:await temp(),config:{...policy,maxCalls:7}};
  const report=await review(input,options);
  assert.deepEqual(calls,[...policy.agents,"testing"]);
  assert.equal(report.gate.status,"PASS_WITH_WARNINGS");
  assert.equal(report.gate.findings.length,2);
  assert.equal(report.telemetry.calls,7);
  assert.equal(report.telemetry.outputTokens,35);
  assert.ok(Math.abs(report.telemetry.knownCostUsd-0.07)<1e-8);
  const resumed=await review(input,{...options,resume:true});
  assert.equal(calls.length,7);
  assert.equal(resumed.telemetry.outputTokens,35);
});

test("empty, downgraded, or still invalid corrections cannot clear a rejected finding",async()=>{
  for(const retry of [[],[bad],[{...corrected,severity:"SUGGESTION"}]]) {
    const {provider,calls}=stub(retry);
    const report=await review(input,{provider,runDir:await temp(),config:{...policy,maxCalls:9}});
    assert.equal(calls.length,7);
    assert.equal(report.gate.status,"INCOMPLETE");
    assert.equal(report.gate.findings.length,1);
  }
});

test("verified blockers survive bad neighbors and exhausted output budgets",async()=>{
  const {provider,calls}=stub([corrected],[{...good,severity:"BLOCKER"},bad]);
  const report=await review(input,{provider:{...provider,reviewMaxTokens:30},runDir:await temp(),config:{...policy,maxCalls:7}});
  assert.equal(calls.length,6);
  assert.equal(report.gate.status,"FAIL");
  assert.equal(report.gate.blockers,1);
});

test("unknown correction usage stops safely and does not replay on resume",async()=>{
  const {provider,calls}=stub([corrected]);
  const original=provider.review;
  provider.review=async args=>{
    const response=await original(args);
    return calls.length===7 ? {...response,usage:null} : response;
  };
  const options={provider,runDir:await temp(),config:{...policy,maxCalls:7}};
  await review(input,options);
  const resumed=await review(input,{...options,resume:true});
  assert.equal(calls.length,7);
  assert.equal(resumed.gate.status,"INCOMPLETE");
  assert.equal(resumed.telemetry.usageComplete,false);
  assert.equal(resumed.gate.findings.length,1);
});

test("cost threshold prevents correction, without displacing mandatory calls",async()=>{
  const {provider,calls}=stub([corrected]);
  const config={...policy,maxCalls:7,maxObservedCostUsd:0.055};
  const report=await review(input,{provider,runDir:await temp(),config});
  assert.deepEqual(calls,policy.agents);
  assert.equal(report.gate.status,"INCOMPLETE");
  assert.ok(report.gate.gaps.some(g=>g.includes("Observed cost")));
});

test("legacy testing citations remain valid only with matching path, number and excerpt",async()=>{
  const {ref,...legacy}=good;
  const valid={...legacy,file:"check.ts",line:9};
  const {provider}=stub([], [valid,{...valid,file:"wrong.ts"},{...valid,line:10}]);
  const result=await review(input,{provider:{...provider,compact:false},runDir:await temp()});
  assert.equal(result.gate.status,"INCOMPLETE");
  assert.equal(result.gate.findings.length,1);
  const error=result.agents.find(a=>a.agent==="testing")?.error;
  assert.match(error ?? "", /Finding 2.*unknown file.*Finding 3.*evidence/);
  assert.ok(!error?.includes("wrong.ts"));
});
