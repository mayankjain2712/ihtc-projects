import { parseArgs } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { review, exitCode } from "./factory.ts";
import { OpenRouterProvider, MockProvider } from "./provider.ts";
import { loadPolicy } from "./policy.ts";
import { gitReader, sealLedger, type Ledger } from "./collector.ts";
try {
  const {values}=parseArgs({options:{input:{type:"string"},config:{type:"string"},policy:{type:"string"},mock:{type:"boolean"},live:{type:"boolean"},
    out:{type:"string"},resume:{type:"boolean"},repo:{type:"string"},base:{type:"string"},"expected-revision":{type:"string"},head:{type:"string"},"head-status":{type:"string"},
    "evidence-cache":{type:"string"},help:{type:"boolean"}}});
  if(values.help){
    console.log("npm run review -- --input <json> (--mock | --live) [--config <json>] [--policy <yaml>] [--repo <dir> --base <sha>] [--head <sha>] [--head-status fetched|failed|not-attempted] [--expected-revision <sha>] [--evidence-cache <json>] [--out <dir>] [--resume]");
  }else{
    if(!values.input || !!values.mock===!!values.live) throw Error("Provide --input and exactly one of --mock or --live");
    if(values.resume&&!values.out) throw Error("--resume requires --out");
    if(!!values.repo!==!!values.base) throw Error("--repo and --base must be given together");
    const input=JSON.parse(await readFile(values.input,"utf8"));
    if (values["expected-revision"]) input.expectedRevision=values["expected-revision"];
    if (values.live && process.env.GITHUB_ACTIONS==="true" && !input.ci && !input.integrityError) throw Error("Missing GitHub CI evidence");
    const config=values.config?JSON.parse(await readFile(values.config,"utf8")):undefined;
    const policy=await loadPolicy(values.policy);
    const reader=values.repo&&values.base?gitReader(values.repo,values.base):undefined;
    // The head commit is read as untrusted data only when it is the exact revision under review.
    if (values.head && !values.repo) throw Error("--head requires --repo and --base");
    const headOk=!!values.head && values.head===input.revision;
    if (values.head && !headOk) input.integrityError??="Head commit "+values.head+" does not match reviewed revision "+input.revision;
    const hs=values["head-status"];
    if (hs && !["fetched","failed","not-attempted"].includes(hs)) throw Error("Invalid --head-status");
    // "fetched" must be backed by a usable head reader; anything else is a failure, never silently diff-only.
    // A head commit that is not in the repository is a failed fetch, whatever the strings say.
    let headReader=headOk&&values.repo?gitReader(values.repo,values.head!):undefined;
    const headMissing=!!headReader&&(()=>{ try { headReader!.list(); return false; } catch { return true; } })();
    if (headMissing) headReader=undefined;
    input.headStatus=hs==="failed"||headMissing||(hs==="fetched"&&!headOk) ? "failed" : hs==="fetched" ? "fetched" : (headOk ? "fetched" : "not-attempted");
    let evidenceCache:Ledger|undefined;
    if (values["evidence-cache"]) {
      try { evidenceCache=JSON.parse(await readFile(values["evidence-cache"],"utf8")); } catch(e) { if ((e as NodeJS.ErrnoException).code!=="ENOENT") throw e; }
    }
    const report=await review(input,{provider:values.live?new OpenRouterProvider():new MockProvider(),config,policy,reader,headReader,evidenceCache,runDir:values.out,resume:values.resume});
    if (values["evidence-cache"]) {
      const state=JSON.parse(await readFile(report.runDir+"/checkpoint.json","utf8"));
      if (state.ledger) await writeFile(values["evidence-cache"],JSON.stringify(sealLedger(state.ledger)),{mode:0o600});
    }
    const g=report.gate;
    console.log(JSON.stringify({qualityGate:g.status,reasons:g.reasons,blockers:g.blockers,warnings:g.warnings,
      unresolvedMandatory:g.unresolvedMandatory.map(x=>x.text),advisoryGaps:g.advisoryGaps.length,resolvedGaps:g.resolvedGaps.length,
      gaps:g.gaps,telemetry:report.telemetry,report:report.runDir+"/report.md"},null,2));
    process.exitCode=exitCode(g.status);
  }
}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=2;}
