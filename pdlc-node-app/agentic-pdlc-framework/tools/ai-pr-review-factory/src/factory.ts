import { readFile, mkdir, writeFile, rename, open, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { resolve, join } from "node:path";
import type { Agent, AgentResult, Config, Finding, Provider, ReviewInput } from "./types.ts";
import { validate, parseFindings } from "./validation.ts";

const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const read = (url:URL) => readFile(url,"utf8");
export async function defaultConfig(): Promise<Config> { return JSON.parse(await read(new URL("../factory.config.json",import.meta.url))); }

type State = { fingerprint:string; results:AgentResult[]; calls:number; inFlight:Agent|null };
async function atomic(file:string, value:unknown) {
  const temp = file+"."+randomUUID()+".tmp";
  await writeFile(temp,JSON.stringify(value,null,2),{mode:0o600});
  await rename(temp,file);
}
export function qualityGate(input:ReviewInput, config:Config, results:AgentResult[], extraGaps:string[] = []) {
  const findings:Finding[]=[]; const seen=new Set<string>();
  for (const f of results.flatMap(r=>r.findings)) {
    const key=JSON.stringify([f.file,f.line,f.ruleId,f.severity]);
    if (!seen.has(key)) { seen.add(key); findings.push(f); }
  }
  const gaps=[...extraGaps,...results.flatMap(r=>r.gaps.map(g=>r.agent+": "+g))];
  for (const agent of config.agents) {
    const r=results.find(r=>r.agent===agent);
    if (!r || r.status!=="COMPLETE") gaps.push(agent+": missing or failed review");
    if (r && !r.usage) gaps.push(agent+": missing usage telemetry");
  }
  for (const check of config.requiredChecks) if (!input.checks || !Object.hasOwn(input.checks,check) || input.checks[check]==="UNKNOWN") gaps.push("Required check missing: "+check);
  const failedChecks=config.requiredChecks.filter(c=>input.checks && Object.hasOwn(input.checks,c) && input.checks[c]==="FAIL");
  const blockers=findings.filter(f=>f.severity==="BLOCKER").length;
  const status = blockers || failedChecks.length ? "FAIL" : gaps.length ? "INCOMPLETE" : "PASS";
  return {status, findings, blockers, warnings:findings.filter(f=>f.severity==="WARNING").length, failedChecks, gaps:[...new Set(gaps)]};
}

/**
 * Pluggable orchestration API. The provider has no repository credentials or tools.
 * Runs sequentially to inspect actual usage before starting another request.
 * A checkpoint is written before and after every request.
 */
export async function review(input:ReviewInput, options:{provider:Provider; config?:Config; runDir?:string; resume?:boolean}) {
  const config=options.config ?? await defaultConfig();
  validate(input,config);
  const contract=await read(new URL("../skills/review-contract.md",import.meta.url));
  const prompts=Object.fromEntries(await Promise.all(config.agents.map(async a=>[a,await read(new URL("../agents/"+a+".md",import.meta.url))+"\n"+contract])));
  const provider=options.provider;
  const context=JSON.stringify(input);
  const fingerprint=hash(JSON.stringify({input,config,prompts,provider:provider.id,model:provider.model,maxOutputTokens:provider.maxOutputTokens,timeoutMs:provider.timeoutMs}));
  const dir=resolve(options.runDir ?? join("runs",randomUUID()));
  await mkdir(dir,{recursive:true,mode:0o700});
  const lockPath=join(dir,"run.lock"), statePath=join(dir,"checkpoint.json");
  const lock=await open(lockPath,"wx",0o600).catch(()=>{throw Error("Run directory is locked. If a previous process died, verify it is stopped before manually removing run.lock.");});
  try {
    let state:State={fingerprint,results:[],calls:0,inFlight:null};
    let previous:State|undefined;
    try { previous=JSON.parse(await readFile(statePath,"utf8")); } catch(e) { if ((e as NodeJS.ErrnoException).code!=="ENOENT") throw e; }
    if (options.resume) {
      if (!previous || previous.fingerprint!==fingerprint) throw Error("Resume requires matching input, provider, model, policy and prompt versions");
      state=previous;
      if (state.inFlight) {
        // We cannot know whether the interrupted request was charged. Fail closed.
        state.results.push({agent:state.inFlight,model:provider.model,status:"FAILED",findings:[],gaps:["Previous request interrupted; billing and result unknown"],usage:null,durationMs:0,error:"Interrupted request"});
        state.inFlight=null;
        await atomic(statePath,state);
      }
    } else if (previous) throw Error("Existing checkpoint; use --resume or a new run directory");
    await atomic(statePath,state);
    const extraGaps:string[]=[];
    const total=()=>state.results.reduce((s,r)=>s+(r.usage?.costUsd??0),0);
    const stop=()=>{
      if (state.results.some(r=>!r.usage)) return "Unknown usage: stopping further requests";
      if (total()>=config.maxObservedCostUsd) return "Observed budget threshold reached (a single request can overshoot)";
      if (state.calls>=config.maxCalls) return "Request limit reached";
      return "";
    };
    for(const agent of config.agents) {
      if(state.results.some(r=>r.agent===agent)) continue;
      const reason=stop();
      if(reason){extraGaps.push(reason);break;}
      state.inFlight=agent; state.calls++;
      await atomic(statePath,state);
      const start=Date.now();
      let result:AgentResult={agent,model:provider.model,status:"FAILED",findings:[],durationMs:0,usage:null,gaps:[]};
      try {
        const response=await provider.review({agent,system:prompts[agent],context,config});
        result.model=response.model;result.usage=response.usage;
        if(response.finishReason!=="stop") throw Error("Non-complete model response: "+response.finishReason);
        const parsed=parseFindings(response.text,agent,input.diff);
        result={...result,...parsed,status:"COMPLETE"};
      } catch(e) {
        result.error=e instanceof Error?e.message:"Agent failed";
      }
      result.durationMs=Date.now()-start;
      state.results.push(result);state.inFlight=null;
      await atomic(statePath,state);
      console.error(`[${agent}] ${result.status} | ${result.durationMs} ms | ${result.usage?result.usage.costUsd.toFixed(6)+" USD":"usage unknown"}`);
    }
    if(total()>=config.maxObservedCostUsd) extraGaps.push("Observed cost reached/exceeded budget threshold");
    if(!input.requirements?.trim() && config.agents.includes("requirements"))extraGaps.push("No requirements supplied");
    if(provider.id==="mock")extraGaps.push("Mock mode: fixture rules only, not a live AI review");
    const gate=qualityGate(input,config,state.results,extraGaps);
    const report={id:input.id,revision:input.revision,runDir:dir,provider:provider.id,gate,agents:state.results,telemetry:{
      calls:state.calls,inputTokens:state.results.reduce((s,r)=>s+(r.usage?.inputTokens??0),0),
      outputTokens:state.results.reduce((s,r)=>s+(r.usage?.outputTokens??0),0),
      knownCostUsd:total(),usageComplete:state.results.every(r=>!!r.usage),budgetThresholdUsd:config.maxObservedCostUsd
    },notes:["Check results are caller-supplied and must come from trusted CI in production.","No code was executed. Findings are advisory, not proof of safety. Human approval is external; no PR is published."]};
    await atomic(join(dir,"report.json"),report);
    const md = [
      "# PR Review: "+input.id, "Revision: "+input.revision, "Provider: "+provider.id,
      "## Quality gate: "+gate.status,
      "Blockers: "+gate.blockers+" | Warnings: "+gate.warnings,
      "## Findings",...gate.findings.map(f=>`- **${f.severity}** [${f.agent}/${f.ruleId}] ${f.file}:${f.line} — ${f.message}\n  - Evidence: ${f.evidence}\n  - Fix: ${f.recommendation}`),
      "## Evidence gaps",...gate.gaps.map(g=>"- "+g),...gate.failedChecks.map(c=>"- Failed check: "+c),
      "## Agent execution",...state.results.map(r=>`- ${r.agent}: ${r.status}; ${r.model}; ${r.durationMs}ms; ${r.usage? r.usage.inputTokens+" input / "+r.usage.outputTokens+" output / $"+r.usage.costUsd:"usage unknown"}${r.error?" — "+r.error:""}`),
      "## Telemetry", "Known cost: $"+total()+"; complete: "+report.telemetry.usageComplete, ...report.notes
    ].join("\n\n");
    await writeFile(join(dir,"report.md"),md,{mode:0o600});
    return report;
  } finally { await lock.close();await unlink(lockPath); }
}
