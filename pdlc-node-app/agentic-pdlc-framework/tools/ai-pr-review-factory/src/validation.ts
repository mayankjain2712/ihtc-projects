import type { Agent, Config, Finding, ReviewInput } from "./types.ts";
import { addedLines } from "./diff.ts";

export const agents: Agent[] = ["code","security","architecture","testing","requirements","performance"];
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const nonempty = (x: unknown): x is string => typeof x === "string" && !!x.trim();
export function validate(input: ReviewInput, config: Config) {
  if (!object(input) || !nonempty(input.id) || !nonempty(input.revision) || !nonempty(input.diff)) throw Error("Input needs id, revision and unified diff");
  if (input.requirements !== undefined && typeof input.requirements !== "string") throw Error("requirements must be text");
  if (input.checks !== undefined && (!object(input.checks) || Object.values(input.checks).some(v=>typeof v!=="string" || !["PASS","FAIL","UNKNOWN"].includes(v)))) throw Error("Invalid checks");
  if (input.ci && input.ci.revision!==input.revision) throw Error("Stale CI evidence");
  if (input.sources!==undefined && (!Array.isArray(input.sources) || input.sources.some(s=>!s || !nonempty(s.path) || !nonempty(s.text)))) throw Error("Invalid reference sources");
  if (config.agentOutputTokens !== undefined) {
    if (!object(config.agentOutputTokens) || Object.entries(config.agentOutputTokens).some(
      ([key,n])=>!agents.includes(key as Agent) || !Number.isSafeInteger(n) || n<=0
    )) throw Error("Invalid agentOutputTokens");
  }
  if (config.routeContext !== undefined && typeof config.routeContext !== "boolean") throw Error("Invalid routeContext");
  if (!Array.isArray(config.agents) || !config.agents.length || new Set(config.agents).size !== config.agents.length || config.agents.some(a=>!agents.includes(a))) throw Error("Invalid agents");
  for (const k of ["maxInputBytes","maxCalls"] as const) if (!Number.isSafeInteger(config[k]) || config[k] <= 0) throw Error("Invalid "+k);
  if (!Number.isFinite(config.maxObservedCostUsd) || config.maxObservedCostUsd <= 0) throw Error("Invalid budget");
  if (!Array.isArray(config.requiredChecks) || config.requiredChecks.some(x=>!nonempty(x)) || !config.requiredChecks.length) throw Error("Invalid requiredChecks");
  const {sources=[],...original}=input;
  if (sources.length>20 || sources.reduce((n,s)=>n+Buffer.byteLength(s.text),0)>12000) throw Error("Reference source limit exceeded");
  if (Buffer.byteLength(JSON.stringify(original)) > config.maxInputBytes) throw Error("Input exceeds configured context byte limit; review a smaller PR instead of silently truncating it");
  if (!addedLines(input.diff).length) throw Error("No added lines supported by this review engine");
}

export type Correction = Pick<Finding,"ruleId"|"severity"|"message">;
type Lines = ReturnType<typeof addedLines>;

function locate(item: Record<string,unknown>, lines: Lines, compact: boolean) {
  if (compact) {
    if (!Number.isSafeInteger(item.ref)) throw Error("invalid reference");
    const source = lines[Number(item.ref)-1];
    if (!source) throw Error(`ref ${item.ref} unknown added line`);
    return source;
  }
  if (!nonempty(item.file) || !Number.isSafeInteger(item.line)) throw Error("invalid file or line");
  const source = lines.find(l=>l.file===item.file && l.line===item.line);
  if (!source) throw Error(`line ${item.line} unknown file or added line for evidence`);
  return source;
}

function excerpt(raw: string, source: Lines[number], ref?: number) {
  const quote = raw.trim();
  if (source.text.includes(quote)) return quote;
  // Only strip our own annotation from an exact copy of the same numbered line.
  if (ref !== undefined && source.text.trim() && quote === ("+"+ref+" "+source.text).trim()) {
    return source.text.trim();
  }
  const label = ref === undefined ? "" : `ref ${ref}, `;
  throw Error(`${label}line ${source.line} evidence does not match the added line`);
}

const fields = ["ruleId","evidence","message","recommendation"];
function validItem(item:unknown, compact:boolean): item is Record<string,unknown> & Omit<Finding,"agent"|"file"|"line"> {
  return object(item) && ["BLOCKER","WARNING","SUGGESTION"].includes(item.severity as string)
    && fields.every(k=>nonempty(item[k]))
    && (!compact || Object.keys(item).every(k=>["ref","severity",...fields].includes(k)));
}

function readBody(raw:string) {
  let body:unknown;
  try { body=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"")); }
  catch { throw Error("Invalid review JSON"); }
  if (!object(body) || !Array.isArray(body.findings) || !Array.isArray(body.gaps) || body.gaps.some(x=>!nonempty(x))) throw Error("Expected findings and gaps arrays");
  if (body.findings.length > 30 || body.gaps.length > 30) throw Error("Too many findings or gaps");
  const advisories=body.advisories===undefined ? [] : body.advisories;
  if (!Array.isArray(advisories) || advisories.length>30 || advisories.some(x=>!nonempty(x))) throw Error("Invalid advisories");
  return {items:body.findings as unknown[], gaps:body.gaps as string[], advisories:advisories as string[],
    extra:Object.keys(body).some(k=>!["findings","gaps","advisories"].includes(k))};
}

export function inspectFindings(raw:string, agent:Agent, diff:string, compact=false) {
  const {items,gaps,advisories,extra}=readBody(raw);
  if (compact && extra) throw Error("Unexpected review fields");
  const lines=addedLines(diff);
  const findings:Finding[]=[], problems:string[]=[], corrections:Correction[]=[];
  for (const [index,item] of items.entries()) {
    const label = "Finding "+(index+1);
    if (!validItem(item,compact)) {
      problems.push(label+" invalid finding structure");
      continue;
    }
    const {ruleId,severity,message,recommendation}=item;
    try {
      const source=locate(item,lines,compact);
      const evidence=excerpt(item.evidence,source,compact ? Number(item.ref) : undefined);
      findings.push({agent,ruleId,severity,message,recommendation,evidence,file:source.file,line:source.line});
    } catch (error) {
      problems.push(label+" "+(error instanceof Error ? error.message : "invalid evidence"));
      corrections.push({ruleId,severity,message});
    }
  }
  return {findings,gaps,advisories,problems,corrections};
}

export function parseFindings(raw:string, agent:Agent, diff:string, compact=false) {
  const {findings,gaps,advisories,problems}=inspectFindings(raw,agent,diff,compact);
  if (problems.length) throw Error(problems.join(". "));
  return {findings,gaps,advisories};
}
