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

test("summarized packets tell the agent the omission is intentional, full packets do not",()=>{
  const {packets}=buildPackets(input,config,true);
  const notice=/Intentionally summarized[^\n]*Do not report[^\n]*app\/tests\/main\.test\.js/;
  for(const agent of ["architecture","performance"] as const) assert.match(packets.get(agent)!.context,notice);
  assert.doesNotMatch(packets.get("testing")!.context,/Do not report[^\n]*main\.test\.js/);
  assert.match(packets.get("testing")!.context,/Do not report[^\n]*package-lock\.json/);
  assert.doesNotMatch(packets.get("security")!.context,/Intentionally summarized/);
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

test("summary-only packets, docs ownership, workflow and git metadata",()=>{
  const docs=file("README.md",Array(80).fill("details"))
  const raw=file(".github/workflows/ci.yml",["on: push"])+
    "diff --git a/a b/b\nrename from a\nrename to b\n"+
    "diff --git a/c b/c\nold mode 100644\nnew mode 100755\n"+
    "diff --git a/d b/d\nBinary files a/d and b/d differ\n"
  const plan=buildPackets({...input,diff:raw+docs},config,true)
  for (const [agent,p] of plan.packets) assert.equal(p.diff,agent==="performance"?raw:raw+docs)
  const agents=config.agents.filter(a=>a!=="requirements")
  assert.equal(buildPackets({...input,diff:docs},{...config,agents},true).packets.get("performance")!.diff,docs)
  assert.equal(buildPackets({...input,diff:lock},config,true).packets.get("testing")!.diff,"")
})

test("offline plan matches routed bytes, byte limit and checkpoint identity",async()=>{
  const runDir=await dir(), path=join(runDir,"input.json")
  const {writeFile}=await import("node:fs/promises")
  const {execFileSync}=await import("node:child_process")
  const {fileURLToPath}=await import("node:url")
  await writeFile(path,JSON.stringify(input))
  const plan=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL("../src/plan.ts",import.meta.url)),path],{env:{},encoding:"utf8"}))
  const result=await review(input,{provider,runDir})
  assert.deepEqual(plan.bytes,result.telemetry.contextBytes)
  assert.equal(plan.plannedBytes,result.telemetry.plannedBytes)
  const full=buildPackets(input,config,true).fullBytes
  assert.doesNotThrow(()=>buildPackets(input,{...config,maxInputBytes:full},true))
  assert.throws(()=>buildPackets(input,{...config,maxInputBytes:full-1},true))
  await assert.rejects(review(input,{config:{...config,routeContext:false},provider,runDir,resume:true}),/matching/)
  await assert.rejects(review({...input,requirements:"changed"},{provider,runDir,resume:true}),/matching/)
})

test("testing retry retains routed refs and output cap",async()=>{
  const seen:string[]=[]
  const stub:Provider={...provider,async review(args){
    const response=await provider.review({...args,agent:"testing"})
    if(args.agent==="testing"){
      assert.equal(args.outputLimit,9)
      seen.push(args.context.split("\nRejected findings")[0])
      const finding={ref:1,severity:"WARNING",ruleId:"test",message:"Check",recommendation:"Test",
        evidence:seen.length===1?"sha512":"run()"}
      response.text=JSON.stringify({findings:[finding],gaps:[]})
    }
    return response
  }}
  const report=await review(input,{provider:stub,runDir:await dir(),config:{...config,maxCalls:7,agentOutputTokens:{testing:9}}})
  assert.equal(report.gate.status,"PASS")
  assert.equal(seen.length,2)
  assert.equal(seen[0],seen[1])
  assert.ok(!seen[0].includes("sha512"))
  assert.equal(report.gate.findings[0].file,"app/src/main.js")
})
