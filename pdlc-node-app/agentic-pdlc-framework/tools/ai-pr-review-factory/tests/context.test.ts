import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfig,review } from "../src/factory.ts";
import { buildPackets } from "../src/context.ts";
import type { Provider, ReviewInput } from "../src/types.ts";

const config=await defaultConfig();
const dir=()=>mkdtemp(join(tmpdir(),"context-test-"));
function file(path:string,lines:string[]) {
  return [`diff --git a/${path} b/${path}`,"--- a/"+path,"+++ b/"+path,
    "@@ -0,0 +1,"+lines.length+" @@",...lines.map(s=>"+"+s),""].join("\n");
}
const lock=file("app/package-lock.json",['"resolved": "file:other"', '"hasInstallScript": true',
  ...Array(60).fill('"integrity": "sha512-abc"')]);
const tests=file("app/tests/main.test.js",Array(40).fill("assert.ok(true)"));
const src=file("app/src/main.js",["run()"]);
const input:ReviewInput={id:"one",revision:"abc",diff:lock+src+tests,requirements:"Run.",
  checks:{tests:"PASS",lint:"PASS",sast:"PASS"}};

test("CI metadata, raw security coverage, lockfile signals and per-agent sizing",()=>{
  const {packets,bytes,fullBytes}=buildPackets(input,config,true);
  assert.equal(packets.get("security")!.diff,input.diff);
  assert.equal(packets.get("testing")!.diff,src+tests);
  assert.equal(packets.get("architecture")!.diff,src);
  assert.equal(packets.get("performance")!.diff,src);
  const code=packets.get("code")!;
  assert.match(code.context,/"otherSources":1/);
  assert.match(code.context,/"installScripts":1/);
  assert.doesNotMatch(code.context,/sha512/);
  for(const packet of packets.values()) {
    assert.match(packet.context,/"revision":"abc"/);
    assert.match(packet.context,/"sast":"PASS"/);
    assert.ok(packet.diff.includes(src));
  }
  assert.ok(bytes.code.bytes<fullBytes);
  assert.equal(bytes.security.bytes,fullBytes);
});

test("never suppress unowned, unusual or deleted files, and allow full-context rollback",()=>{
  for(const policy of [{...config,routeContext:false},{...config,agents:["code"] as const}]) {
    const plan=buildPackets(input,{...policy,agents:[...policy.agents]},true);
    assert.equal(plan.packets.get("code")!.diff,input.diff);
  }
  const deletion=lock.replace("+++ b/app/package-lock.json","+++ /dev/null").replaceAll("\n+\"","\n-\"");
  const diff=deletion+file("unknown.generated",Array(50).fill("raw"))+src;
  const plan=buildPackets({...input,diff},config,true);
  for(const packet of plan.packets.values()) assert.equal(packet.diff,diff);
});

const provider:Provider={id:"fixture",model:"fixture",compact:true,async review({agent}) {
  const findings=agent==="code"?[{ref:1,severity:"BLOCKER",ruleId:"run",evidence:"run()",
    message:"unexpected call",recommendation:"remove"}]:[];
  return {text:JSON.stringify({findings,gaps:[]}),model:"fixture",finishReason:"stop",
    usage:{inputTokens:1,outputTokens:1,costUsd:0}};
}};

test("routed line refs resolve to original source coordinates, not the omitted lockfile",async()=>{
  const result=await review(input,{provider,runDir:await dir()});
  assert.equal(result.gate.status,"FAIL");
  assert.equal(result.gate.findings[0].file,"app/src/main.js");
  assert.equal(result.gate.findings[0].line,1);
  assert.equal(result.telemetry.calls,6);
  const hidden={...provider,async review(args:Parameters<Provider["review"]>[0]){
    const response=await provider.review(args);
    response.text=response.text.replace("run()","sha512");
    return response;
  }};
  const rejected=await review(input,{provider:hidden,runDir:await dir()});
  assert.equal(rejected.gate.status,"INCOMPLETE");
  assert.equal(rejected.gate.findings.length,0);
});

test("failed mandatory checks stop paid requests, unknown evidence stays incomplete",async()=>{
  const failed=await review({...input,checks:{...input.checks,lint:"FAIL"}},{provider,runDir:await dir()});
  assert.equal(failed.telemetry.calls,0);
  assert.equal(failed.gate.status,"FAIL");
  const unknown=buildPackets({...input,checks:{}},config,true);
  assert.match(unknown.packets.get("code")!.context,/"lint":"UNKNOWN"/);
});

test("agent caps cannot increase shared output budgets and overruns block PASS",async()=>{
  const limits:number[]=[];
  const capped={...provider,reviewMaxTokens:60,async review({outputLimit}:Parameters<Provider["review"]>[0]){
    limits.push(outputLimit!);
    return {text:'{"findings":[],"gaps":[]}',model:"fixture",finishReason:"stop",
      usage:{inputTokens:1,outputTokens:2,costUsd:0}};
  }};
  const result=await review(input,{provider:capped,runDir:await dir(),
    config:{...config,agentOutputTokens:{code:1,security:100}}});
  assert.deepEqual(limits.slice(0,2),[1,11]);
  assert.equal(result.gate.status,"INCOMPLETE");
  assert.ok(result.gate.gaps.includes("Provider exceeded agent output cap"));
  await assert.rejects(review(input,{provider:capped,config:{...config,agentOutputTokens:{code:0}}}),/Invalid agentOutputTokens/);
});
