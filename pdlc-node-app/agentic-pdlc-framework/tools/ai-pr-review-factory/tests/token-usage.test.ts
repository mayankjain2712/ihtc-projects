import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { review, defaultConfig } from "../src/factory.ts";
import { OpenRouterProvider } from "../src/provider.ts";
import { compactDiff } from "../src/diff.ts";
import { parseFindings } from "../src/validation.ts";
import type { ReviewInput } from "../src/types.ts";

const input: ReviewInput = JSON.parse(await readFile(new URL("../examples/risky-pr.json",import.meta.url),"utf8"));
input.ci = { revision: input.revision, base: "b", ids: { tests: 11, lint: 12, sast: 13 }, coverage: { include: "src/**", exclude: null, lines: 95, branches: 90, functions: 95 } };
const checks = { tests:"PASS", lint:"PASS", sast:"PASS" } as const;
const finding = {ref:2, severity:"WARNING", ruleId:"UNSAFE_PARSE", evidence:"JSON.parse", message:"May throw", recommendation:"Validate input"};
const answer = (item: object) => JSON.stringify({findings:[item], gaps:[]});

test("references survive multiple files, hunks, deleted and context lines", () => {
  const diff = input.diff + "\n@@ -9 +12 @@\n-old\n+new\n" +
    "diff --git a/foo b/foo\n--- a/foo\n+++ b/foo\n@@ -0,0 +1 @@\n+++counter\n";
  const text = compactDiff(diff);
  assert.match(text, /-old\n\+4 new/);
  assert.match(text, /\+5 \+\+counter/);
  const result = parseFindings(answer({...finding, ref:5, evidence:"counter"}),"testing",diff,true);
  assert.equal(result.findings[0].file,"foo");
  assert.equal(result.findings[0].line,1);
  for(const ref of [0, 1, 2.1, 99, "2"]) {
    assert.throws(()=>parseFindings(answer({...finding,ref}),"code",diff,true));
  }
  assert.throws(()=>parseFindings(answer({...finding, file:"wrong"}),"code",diff,true));
});

test("compact input retains source and file operations while removing duplicate paths", () => {
  const path = "some/long/path/to/a/file.ts";
  const diff = `diff --git a/${path} b/${path}\nindex 012abc..def123 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new`;
  assert.ok(compactDiff(diff).length < diff.length);
  assert.ok(compactDiff(diff).includes(path));
  const rename = "diff --git a/old b/new\nrename from old\nrename to new";
  assert.equal(compactDiff(rename),rename);
});

test("live transport limits output, preserves six independent reviews and reports usage", async t => {
  const env = {OPENROUTER_MAX_TOKENS:"1000", OPENROUTER_REVIEW_MAX_TOKENS:"1200", OPENROUTER_TIMEOUT_MS:"5000"};
  const before = Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{ for (const key of Object.keys(env)) {
    if (before[key] === undefined) delete process.env[key]; else process.env[key]=before[key];
  }});
  process.env.OPENROUTER_REVIEW_MAX_TOKENS="-1";
  assert.throws(()=>new OpenRouterProvider("test","test"),/OPENROUTER_REVIEW_MAX_TOKENS/);
  process.env.OPENROUTER_REVIEW_MAX_TOKENS=env.OPENROUTER_REVIEW_MAX_TOKENS;
  const requests:any[]=[];
  t.mock.method(globalThis,"fetch",async (_url:string,options:RequestInit)=>{
    const body=JSON.parse(String(options.body));
    requests.push(body);
    return Response.json({
      choices:[{message:{content:answer(finding)},finish_reason:"stop"}],
      usage:{prompt_tokens:50,completion_tokens:100,completion_tokens_details:{reasoning_tokens:40},cost:0}
    });
  });
  const runDir=await mkdtemp(join(tmpdir(),"usage-test-"));
  const provider=new OpenRouterProvider("test","test");
  const result=await review({...input,checks},{provider,runDir});
  assert.equal(result.gate.status,"PASS_WITH_WARNINGS");
  assert.equal(result.gate.blockers,0);
  assert.equal(requests.length,6);
  assert.deepEqual(requests.map(r=>r.max_tokens),[200,220,250,300,400,700]);
  for(const r of requests){
    assert.equal(r.reasoning.effort,"low");
    assert.equal(r.response_format.json_schema.strict,true);
    assert.match(r.messages[1].content,/\+2 .*JSON.parse/);
    assert.ok(r.messages[1].content.includes(input.requirements!));
  }
  assert.equal(result.telemetry.reasoningTokens,240);
  assert.equal(result.telemetry.nonReasoningTokens,360);
  assert.equal(result.gate.findings[0].line,3);
  process.env.OPENROUTER_REVIEW_MAX_TOKENS="5";
  const short=await review({...input,checks},{provider:new OpenRouterProvider("test","test"),runDir:await mkdtemp(join(tmpdir(),"small-test-"))});
  assert.equal(short.gate.status,"INCOMPLETE");
  assert.equal(short.telemetry.calls,0);
  assert.ok(short.gate.gaps.includes("Insufficient review output budget"));
  process.env.OPENROUTER_REVIEW_MAX_TOKENS="900";
  await assert.rejects(review({...input,checks},{provider:new OpenRouterProvider("test","test"),runDir,resume:true}),/matching/);
});

test("truncation and missing reasoning details never become a clean review or zero reasoning", async ()=>{
  const provider = {
    id:"fixture", model:"fixture", compact:true,
    async review() {
      return {text:'{"findings":[],"gaps":[]}', model:"fixture", finishReason:"length",
        usage:{inputTokens:10,outputTokens:20,costUsd:0}};
    }
  };
  const result=await review({...input,checks},{provider,runDir:await mkdtemp(join(tmpdir(),"trunc-test-")),sleep:async()=>{}});
  assert.equal(result.gate.status,"INCOMPLETE");
  assert.equal(result.telemetry.reasoningTokens,null);
  // maxCalls is 14: early agents use their two retries, but one call stays reserved for every
  // agent that has not run yet, so all six get a first attempt. Every attempt is billed and recorded.
  assert.deepEqual(result.agents.map(a=>a.attempts!.length),[3,3,3,3,1,1]);
  assert.equal(result.telemetry.calls,14);
  assert.equal(result.telemetry.outputTokens,280);
  assert.equal(result.telemetry.retries,8);
  assert.ok(result.agents.every(a=>a.status==="FAILED" && !!a.error));
});

test("numbering never silently truncates a large diff or exceeds the context limit", async ()=>{
  const diff="--- a/a\n+++ b/a\n@@ -0,0 +1,200 @@\n"+"+x\n".repeat(200);
  const large={...input,diff};
  const config={...await defaultConfig(),maxInputBytes:Buffer.byteLength(JSON.stringify(large))};
  const provider={id:"fixture",model:"test",compact:true,async review(){throw Error("unexpected request");}};
  await assert.rejects(review(large,{provider,config}),/context byte limit/);
});

test("compact evidence still blocks severe findings and missing CI evidence still prevents PASS", async ()=>{
  const provider={
    id:"fixture",model:"fixture",compact:true,
    async review(){
      return {text:answer({...finding,severity:"BLOCKER"}),model:"fixture",finishReason:"stop",
        usage:{inputTokens:5,outputTokens:2,costUsd:0}};
    }
  };
  const blocked=await review({...input,checks},{provider,runDir:await mkdtemp(join(tmpdir(),"block-test-"))});
  assert.equal(blocked.gate.status,"FAIL");
  assert.equal(blocked.gate.blockers,1);
  const noFindings={...provider,async review(){
    return {...await provider.review(),text:'{"findings":[],"gaps":[]}'};
  }};
  const missing=await review({...input,checks:{}},{provider:noFindings,runDir:await mkdtemp(join(tmpdir(),"ci-test-"))});
  assert.equal(missing.gate.status,"INCOMPLETE");
  const ci=missing.gate.mandatory.find(m=>m.id==="required-ci-checks")!;
  assert.equal(ci.state,"PENDING");
  assert.match(ci.detail,/sast/);
});
