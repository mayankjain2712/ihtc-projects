import { parseArgs } from "node:util";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { review } from "./factory.ts";
import { OpenRouterProvider, MockProvider } from "./provider.ts";
const {values}=parseArgs({options:{live:{type:"boolean"}}});
const provider=values.live?new OpenRouterProvider():new MockProvider();
const cases=[
  {file:"risky-pr.json",expected:["security:src/users.js:2","code:src/users.js:3"]},
  {file:"clean-pr.json",expected:[]}
];
let tp=0,fp=0,fn=0,complete=true;
const directory=await mkdtemp(join(tmpdir(),"pr-eval-"));
for(const c of cases){
  const input=JSON.parse(await readFile(new URL("../examples/"+c.file,import.meta.url),"utf8"));
  const report=await review(input,{provider,runDir:join(directory,c.file)});
  const actual=[...new Set(report.gate.findings.filter(f=>f.severity!=="SUGGESTION").map(f=>f.agent+":"+f.file+":"+f.line))];
  tp+=actual.filter(a=>c.expected.includes(a)).length;
  fp+=actual.filter(a=>!c.expected.includes(a)).length;
  fn+=c.expected.filter(a=>!actual.includes(a)).length;
  if(report.agents.length!==6||report.agents.some(a=>a.status!=="COMPLETE"))complete=false;
  console.log(c.file,{expected:c.expected,actual,gate:report.gate.status});
}
console.log(JSON.stringify({provider:provider.id,complete,truePositives:tp,falsePositives:fp,falseNegatives:fn,precision:tp+fp?tp/(tp+fp):null,recall:tp+fn?tp/(tp+fn):null,reportDirectory:directory,caveat:"Two synthetic cases only; location+agent matching is coarse, not semantic validation."},null,2));
process.exitCode=complete&&fp===0&&fn===0?0:1;
