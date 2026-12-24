import type { Agent, Config, Finding, ReviewInput } from "./types.ts";
import { addedLines } from "./diff.ts";

export const agents: Agent[] = ["code","security","architecture","testing","requirements","performance"];
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const nonempty = (x: unknown): x is string => typeof x === "string" && !!x.trim();
export function validate(input: ReviewInput, config: Config) {
  if (!object(input) || !nonempty(input.id) || !nonempty(input.revision) || !nonempty(input.diff)) throw Error("Input needs id, revision and unified diff");
  if (input.requirements !== undefined && typeof input.requirements !== "string") throw Error("requirements must be text");
  if (input.checks !== undefined && (!object(input.checks) || Object.values(input.checks).some(v=>!["PASS","FAIL","UNKNOWN"].includes(String(v))))) throw Error("Invalid checks");
  if (!Array.isArray(config.agents) || !config.agents.length || new Set(config.agents).size !== config.agents.length || config.agents.some(a=>!agents.includes(a))) throw Error("Invalid agents");
  for (const k of ["maxInputBytes","maxCalls"] as const) if (!Number.isSafeInteger(config[k]) || config[k] <= 0) throw Error("Invalid "+k);
  if (!Number.isFinite(config.maxObservedCostUsd) || config.maxObservedCostUsd <= 0) throw Error("Invalid budget");
  if (!Array.isArray(config.requiredChecks) || config.requiredChecks.some(x=>!nonempty(x)) || !config.requiredChecks.length) throw Error("Invalid requiredChecks");
  if (Buffer.byteLength(JSON.stringify(input)) > config.maxInputBytes) throw Error("Input exceeds configured context byte limit; review a smaller PR instead of silently truncating it");
  if (!addedLines(input.diff).length) throw Error("No added lines supported by this review engine");
}

function resolveReference(item: unknown, lines: ReturnType<typeof addedLines>) {
  if (!object(item) || !Number.isSafeInteger(item.ref) ||
      Object.keys(item).some(key=>!["ref","severity","ruleId","evidence","message","recommendation"].includes(key))) {
    throw Error("Invalid finding reference");
  }
  const source = lines[Number(item.ref)-1];
  if (!source || !nonempty(item.evidence) || !source.text.includes(item.evidence.trim())) {
    throw Error("Finding evidence does not match added diff line");
  }
  return {...item, file:source.file, line:source.line};
}

export function parseFindings(raw: string, agent: Agent, diff: string, compact = false): {findings: Finding[]; gaps: string[]} {
  const body = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,""));
  if (!object(body) || !Array.isArray(body.findings) || !Array.isArray(body.gaps) || body.gaps.some(x=>!nonempty(x))) throw Error("Expected findings and gaps arrays");
  if (body.findings.length > 30 || body.gaps.length > 30) throw Error("Too many findings or gaps");
  const lines = addedLines(diff);
  const findings: Finding[] = [];
  if (compact && Object.keys(body).length !== 2) throw Error("Unexpected review fields");
  for (const item of body.findings) {
    const f = compact ? resolveReference(item,lines) : item;
    if (!object(f) || !["BLOCKER","WARNING","SUGGESTION"].includes(f.severity as string) || !["ruleId","file","evidence","message","recommendation"].every(k=>nonempty(f[k])) || !Number.isSafeInteger(f.line) || Number(f.line)<1) throw Error("Invalid finding structure");
    if (!compact && !lines.some(l=>l.file===f.file && l.line===f.line && l.text.includes(String(f.evidence).trim()))) throw Error("Finding evidence does not match added diff line");
    findings.push({agent, severity:f.severity,ruleId:f.ruleId,file:f.file,line:f.line,evidence:f.evidence,message:f.message,recommendation:f.recommendation} as Finding);
  }
  return {findings,gaps:body.gaps as string[]};
}
