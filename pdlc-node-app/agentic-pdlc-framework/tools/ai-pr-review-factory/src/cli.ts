import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { review } from "./factory.ts";
import { OpenRouterProvider, MockProvider } from "./provider.ts";
try {
  const {values}=parseArgs({options:{input:{type:"string"},config:{type:"string"},mock:{type:"boolean"},live:{type:"boolean"},out:{type:"string"},resume:{type:"boolean"},help:{type:"boolean"}}});
  if(values.help){
    console.log("npm run review -- --input <json> (--mock | --live) [--config <json>] [--out <dir>] [--resume]");
  }else{
    if(!values.input || !!values.mock===!!values.live) throw Error("Provide --input and exactly one of --mock or --live");
    if(values.resume&&!values.out) throw Error("--resume requires --out");
    const input=JSON.parse(await readFile(values.input,"utf8"));
    if (values.live && process.env.GITHUB_ACTIONS==="true" && !input.ci) throw Error("Missing GitHub CI evidence");
    const config=values.config?JSON.parse(await readFile(values.config,"utf8")):undefined;
    const report=await review(input,{provider:values.live?new OpenRouterProvider():new MockProvider(),config,runDir:values.out,resume:values.resume});
    console.log(JSON.stringify({qualityGate:report.gate.status,blockers:report.gate.blockers,warnings:report.gate.warnings,gaps:report.gate.gaps,telemetry:report.telemetry,report:report.runDir+"/report.md"},null,2));
    process.exitCode=report.gate.status==="PASS"?0:report.gate.status==="FAIL"?1:2;
  }
}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=2;}
