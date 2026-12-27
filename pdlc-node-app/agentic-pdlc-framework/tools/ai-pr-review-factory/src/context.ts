import { compactDiff } from "./diff.ts";
import type { Agent, Config, ReviewInput } from "./types.ts";

type Part = { raw:string; path:string; kind:"full"|"lock"|"test"|"doc" };
export type Packet = { context:string; diff:string; summarized:string[] };

// Suppress only ordinary text edits with matching old/new paths. Moves,
// deletions, mode changes, binary files and unfamiliar formats stay visible.
function classify(raw:string):Part {
  const full:Part = {raw,path:"",kind:"full"};
  const path = /^diff --git a\/([^\s"]+) b\/\1\n/.exec(raw)?.[1];
  if (!path || !raw.includes("\n@@ ") || raw.includes("\nold mode ")) return full;
  if (!raw.includes("\n--- a/"+path+"\n+++ b/"+path+"\n") &&
      !raw.includes("\n--- /dev/null\n+++ b/"+path+"\n")) return full;
  if (/(^|\/)package-lock\.json$/.test(path)) return {raw,path,kind:"lock"};
  if (/(^|\/)(tests?|__tests__)\/.*\.[cm]?[jt]sx?$/.test(path)) return {raw,path,kind:"test"};
  if (/(^|\/)(README|CHANGELOG)\.md$/i.test(path)) return {raw,path,kind:"doc"};
  return full;
}

function summary({raw,path,kind}:Part) {
  const hunk = raw.slice(raw.indexOf("\n@@ "));
  const additions = hunk.match(/^\+.*$/gm) ?? [];
  const removals = hunk.match(/^-.*$/gm) ?? [];
  const counts = {path,kind,added:additions.length,removed:removals.length};
  if (kind !== "lock") return counts;
  const changed = [...additions,...removals];
  const versions = changed.filter(s=>/^[+-]\s*"version"\s*:/.test(s)).length;
  const integrity = changed.filter(s=>/^[+-]\s*"integrity"\s*:/.test(s)).length;
  const installScripts = changed.filter(s=>/"hasInstallScript"\s*:\s*true/.test(s)).length;
  const otherSources = changed.filter(s=>/"resolved"\s*:/.test(s) &&
    !/"resolved"\s*:\s*"https:\/\/registry\.npmjs\.org\//.test(s)).length;
  return {...counts,versions,integrity,installScripts,otherSources};
}

// Tells agents an omission is deliberate so they do not report it as missing evidence.
export function omissionNotice(paths:string[]) {
  return "\nIntentionally summarized for this agent (another agent reviews the full diff). "+
    "Do not report these files as a gap or missing evidence: "+paths.join(", ");
}

function summarize(part:Part, agent:Agent, enabled:Agent[]) {
  if (part.kind==="lock") return agent!=="security" && enabled.includes("security");
  if (part.kind==="test") return enabled.includes("testing") && ["architecture","performance"].includes(agent);
  if (part.kind==="doc") return enabled.includes("requirements") && agent==="performance";
  return false;
}

export function buildPackets(input:ReviewInput, config:Config, compact:boolean) {
  const parts = input.diff.split(/(?=^diff --git )/m).map(classify);
  const prefix = "Revision and CI (caller supplied)\n"+JSON.stringify({
    revision:input.revision,ci:input.ci,checks:Object.fromEntries(config.requiredChecks.map(key=>
      [key,input.checks?.[key] ?? "UNKNOWN"]))
  })+"\nRequirements\n"+(input.requirements ?? "");
  function referenced(context:string,diff:string) {
    if (!compact) return context;
    for (const source of input.sources ?? []) {
      const name=source.path.split("/").at(-1)!;
      if (!source.path.startsWith(".github/workflows/") && !diff.includes("/"+name)) continue;
      const extra="\nBase excerpt only (no citation refs): "+source.path+"\n"+source.text;
      if (Buffer.byteLength(context+extra)<=config.maxInputBytes) context+=extra;
    }
    return context;
  }
  const full = compact ? prefix+"\nDiff\n"+compactDiff(input.diff) : JSON.stringify(input);
  const packets = new Map<Agent,Packet>();
  for (const agent of config.agents) {
    let packet:Packet = {context:full,diff:input.diff,summarized:[]};
    if (compact && config.routeContext) {
      const omitted = parts.filter(part=>summarize(part,agent,config.agents));
      if (omitted.length) {
        const keep = parts.filter(part=>!summarize(part,agent,config.agents));
        const diff = keep.map(part=>part.raw).join("");
        const context = prefix+"\nChange summaries (counts of changed lines, no citation refs)\n"+
          JSON.stringify(omitted.map(summary))+omissionNotice(omitted.map(p=>p.path))+"\nDiff\n"+compactDiff(diff);
        if (Buffer.byteLength(context)<Buffer.byteLength(full)) {
          packet={context,diff,summarized:omitted.map(p=>p.path)};
        }
      }
    }
    packet.context=referenced(packet.context,packet.diff);
    if (Buffer.byteLength(packet.context)>config.maxInputBytes) throw Error("Annotated diff exceeds context byte limit");
    packets.set(agent,packet);
  }
  const bytes = Object.fromEntries([...packets].map(([agent,p])=>
    [agent,{bytes:Buffer.byteLength(p.context),summarized:p.summarized}]));
  const fullBytes=Buffer.byteLength(referenced(full,input.diff));
  const plannedBytes=Object.values(bytes).reduce((sum,entry)=>sum+entry.bytes,0);
  return {packets,bytes,fullBytes,plannedBytes,baselineBytes:fullBytes*packets.size};
}
