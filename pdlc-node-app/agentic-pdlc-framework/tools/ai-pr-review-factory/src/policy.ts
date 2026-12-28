import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseYaml } from "./yaml-lite.ts";
import type { Agent } from "./types.ts";

/** One named human-approval posture. PRODUCTION is the default; DEMO relaxes only the approval count. */
export type ApprovalProfile = { minimumApprovals: number; requireCodeOwners: boolean; dismissStaleReviews: boolean; requireLastPushApproval: boolean };
export type Verifier = "ci-checks" | "coverage" | "revision" | "acceptance-tests";
export type MandatoryItem = { id: string; verifier: Verifier; description: string; match: string };
export type Policy = {
  version: number;
  gate: { requiredChecks: string[]; coverage: { lines: number; branches: number; functions: number };
    criticalSecurity: { agents: Agent[]; ruleIds: string[] }; requireCiEvidence: boolean };
  acceptanceCriteria: { idPattern: string; requireTestEvidence: boolean; testPathPattern: string; requireCriteria: boolean };
  mandatoryEvidence: MandatoryItem[];
  gapClasses: { technical: string[]; informational: string[] };
  context: { maxBytes: number; initialMaxBytes: number; perAgentBytes: number; maxFiles: number; initialMaxFiles: number; maxBytesPerFile: number; routeGlobs: string[];
    configGlobs: string[]; standardsFiles: string[]; testDirs: string[]; sourceExtensions: string[]; routing: Record<string, Agent[]> };
  evidence: { maxIterations: number; maxCostUsd: number; hints: { pattern: string; kinds: string[] }[] };
  reliability: { retries: number; backoffMs: number; backoffFactor: number; maxBackoffMs: number };
  humanApproval: { profile: string; profiles: Record<string, ApprovalProfile>; requiredStatusChecks: string[]; integrationId: number;
    manualMergeOnly: true; aiMayApprove: false; aiMayMerge: false };
};

const AGENTS: Agent[] = ["code", "security", "architecture", "testing", "requirements", "performance"];

/** Built-in default. policy.yaml mirrors it; a test keeps the two identical. */
export const DEFAULT_POLICY: Policy = {
  version: 1,
  gate: { requiredChecks: ["tests", "lint", "sast"], coverage: { lines: 90, branches: 85, functions: 90 },
    criticalSecurity: { agents: ["security"], ruleIds: ["HARDCODED_SECRET", "SQL_INJECTION", "COMMAND_INJECTION", "AUTH_BYPASS"] }, requireCiEvidence: true },
  acceptanceCriteria: { idPattern: "\\b[A-Z][A-Z0-9]*-\\d+-AC-\\d+\\b", requireTestEvidence: true,
    testPathPattern: "(^|/)(tests?|__tests__)/", requireCriteria: false },
  mandatoryEvidence: [
    { id: "required-ci-checks", verifier: "ci-checks", description: "Every required CI check passed for this head", match: "required (ci )?checks?|ci check id" },
    { id: "coverage-thresholds", verifier: "coverage", description: "Coverage thresholds verified for this revision", match: "coverage (threshold|evidence)" },
    { id: "revision-integrity", verifier: "revision", description: "Reviewed revision equals the pull request head and the diff is complete",
      match: "stale (review|revision|ci)|sha mismatch|revision mismatch|incomplete diff" },
    { id: "acceptance-test-mapping", verifier: "acceptance-tests", description: "Each acceptance criterion id is referenced by an added test",
      match: "acceptance criteri(on|a) .*(not|no|missing).*test" }
  ],
  gapClasses: {
    technical: ["missing or failed review", "usage telemetry", "output (budget|cap)", "budget threshold", "request limit", "stopping further requests", "correction failed", "interrupted", "re-run failed", "refused every request"],
    informational: ["architecture context", "intended responsibilit", "allowed dependenc", "documented constraint", "caller inventory", "repository (variable|permission|setting)", "standalone", "ownership", "eligible to own"]
  },
  context: { maxBytes: 60000, initialMaxBytes: 30000, perAgentBytes: 40000, maxFiles: 24, initialMaxFiles: 12, maxBytesPerFile: 6000,
    routeGlobs: ["**/app.js", "**/app.ts", "**/server.js", "**/*routes*.js", "**/*routes*.ts", "**/router*.js"],
    configGlobs: ["package.json", "tsconfig.json", "eslint*.js", ".github/workflows/*.yml"],
    standardsFiles: ["config/project.yaml", "AGENTS.md", ".cursor/rules/05-code-review.mdc"],
    testDirs: ["tests", "test", "__tests__"], sourceExtensions: [".js", ".mjs", ".cjs", ".ts"],
    routing: {
      "base-version": AGENTS, "route-registration": ["code", "security", "architecture", "testing"],
      "app-config": ["code", "security", "architecture", "testing"], "imported-dependency": ["code", "security", "architecture", "performance"],
      "related-test": ["testing", "requirements"], standards: ["code", "architecture", "requirements"],
      "head-version": ["code", "security", "architecture", "testing", "performance"]
    } },
  evidence: { maxIterations: 2, maxCostUsd: 0.2, hints: [
    { pattern: "query.?parser|query parameter|express", kinds: ["app-config", "route-registration"] },
    { pattern: "route|handler|head\\b|registration", kinds: ["route-registration"] },
    { pattern: "baseline|pre-change|previous behavio", kinds: ["base-version"] },
    { pattern: "\\btests?\\b|coverage", kinds: ["related-test"] },
    { pattern: "architecture|layer|responsibilit|depend", kinds: ["standards", "imported-dependency"] },
    { pattern: "workflow|ci job", kinds: ["app-config"] }
  ] },
  reliability: { retries: 2, backoffMs: 1000, backoffFactor: 2, maxBackoffMs: 8000 },
  humanApproval: { profile: "PRODUCTION", requiredStatusChecks: ["PDLC live AI review"], integrationId: 15368,
    manualMergeOnly: true, aiMayApprove: false, aiMayMerge: false,
    profiles: {
      PRODUCTION: { minimumApprovals: 1, requireCodeOwners: true, dismissStaleReviews: true, requireLastPushApproval: true },
      DEMO: { minimumApprovals: 0, requireCodeOwners: false, dismissStaleReviews: true, requireLastPushApproval: false }
    } }
};

type Plain = Record<string, unknown>;
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);
const isPlain = (x: unknown): x is Plain => !!x && typeof x === "object" && !Array.isArray(x);

function merge(base: unknown, over: unknown): unknown {
  if (!isPlain(base) || !isPlain(over)) return over === undefined ? base : over;
  const out: Plain = { ...base };
  for (const key of Object.keys(over)) {
    if (UNSAFE.has(key)) throw Error("Invalid policy: forbidden key " + key);
    out[key] = merge(base[key], over[key]);
  }
  return out;
}

const str = (x: unknown) => typeof x === "string" && x.trim() !== "";
const strs = (x: unknown) => Array.isArray(x) && x.every(str);
const int = (x: unknown, min = 0) => Number.isSafeInteger(x) && (x as number) >= min;
const pattern = (x: unknown) => { try { new RegExp(x as string, "i"); return str(x); } catch { return false; } };

export function validatePolicy(p: Policy): Policy {
  const bad = (name: string): never => { throw Error("Invalid policy: " + name); };
  if (p.version !== 1) bad("version");
  if (!strs(p.gate.requiredChecks) || !p.gate.requiredChecks.length) bad("gate.requiredChecks");
  if (typeof p.gate.requireCiEvidence !== "boolean") bad("gate.requireCiEvidence");
  if (typeof p.acceptanceCriteria.requireTestEvidence !== "boolean" || typeof p.acceptanceCriteria.requireCriteria !== "boolean") bad("acceptanceCriteria flags must be booleans");
  for (const k of ["lines", "branches", "functions"] as const) {
    if (typeof p.gate.coverage[k] !== "number" || !(p.gate.coverage[k] >= 0 && p.gate.coverage[k] <= 100)) bad("gate.coverage." + k);
  }
  if (!strs(p.gate.criticalSecurity.agents) || p.gate.criticalSecurity.agents.some(a => !AGENTS.includes(a))) bad("gate.criticalSecurity.agents");
  if (!strs(p.gate.criticalSecurity.ruleIds)) bad("gate.criticalSecurity.ruleIds");
  if (!pattern(p.acceptanceCriteria.idPattern) || !pattern(p.acceptanceCriteria.testPathPattern)) bad("acceptanceCriteria patterns");
  for (const item of p.mandatoryEvidence) {
    if (!str(item.id) || !pattern(item.match) || !["ci-checks", "coverage", "revision", "acceptance-tests"].includes(item.verifier)) bad("mandatoryEvidence " + item.id);
  }
  for (const v of ["ci-checks", "coverage", "revision", "acceptance-tests"]) if (!p.mandatoryEvidence.some(i => i.verifier === v)) bad("mandatoryEvidence must include the " + v + " verifier");
  if (new Set(p.mandatoryEvidence.map(i => i.id)).size !== p.mandatoryEvidence.length) bad("mandatoryEvidence ids must be unique");
  if (![...p.gapClasses.technical, ...p.gapClasses.informational].every(pattern)) bad("gapClasses");
  for (const k of ["maxBytes", "initialMaxBytes", "perAgentBytes", "maxFiles", "initialMaxFiles", "maxBytesPerFile"] as const) if (!int(p.context[k], 1)) bad("context." + k);
  if (p.context.initialMaxBytes > p.context.maxBytes || p.context.initialMaxFiles > p.context.maxFiles) bad("context initial budget exceeds total budget");
  for (const k of ["routeGlobs", "configGlobs", "standardsFiles", "testDirs", "sourceExtensions"] as const) if (!strs(p.context[k])) bad("context." + k);
  for (const [kind, list] of Object.entries(p.context.routing)) if (!str(kind) || !strs(list) || list.some(a => !AGENTS.includes(a))) bad("context.routing." + kind);
  if (!int(p.evidence.maxIterations) || p.evidence.maxIterations > 2) bad("evidence.maxIterations (0 to 2)");
  if (typeof p.evidence.maxCostUsd !== "number" || !(p.evidence.maxCostUsd >= 0)) bad("evidence.maxCostUsd");
  if (p.evidence.hints.some(h => !pattern(h.pattern) || !strs(h.kinds))) bad("evidence.hints");
  if (!int(p.reliability.retries) || p.reliability.retries > 2) bad("reliability.retries (0 to 2)");
  if (!int(p.reliability.backoffMs) || !(p.reliability.backoffFactor >= 1) || !int(p.reliability.maxBackoffMs)) bad("reliability backoff");
  const h = p.humanApproval;
  if (!strs(h.requiredStatusChecks) || !h.requiredStatusChecks.length || !int(h.integrationId, 1)) bad("humanApproval (the quality gate check is mandatory)");
  if (h.aiMayApprove !== false || h.aiMayMerge !== false || h.manualMergeOnly !== true) bad("humanApproval: AI approval and merge cannot be enabled; merge is manual only");
  for (const [name, a] of Object.entries(h.profiles ?? {})) {
    if (!int(a.minimumApprovals) || a.minimumApprovals > 6 || a.dismissStaleReviews !== true ||
        typeof a.requireCodeOwners !== "boolean" || typeof a.requireLastPushApproval !== "boolean") bad("humanApproval.profiles." + name);
  }
  const prod = Object.hasOwn(h.profiles ?? {}, "PRODUCTION") ? h.profiles.PRODUCTION : undefined;
  if (!prod || prod.minimumApprovals < 1 || prod.requireCodeOwners !== true || prod.requireLastPushApproval !== true) bad("humanApproval.profiles.PRODUCTION (needs 1+ independent approval, code owners, last-push approval)");
  if (!Object.hasOwn(h.profiles, h.profile)) bad("humanApproval.profile (unknown profile " + h.profile + ")");
  return p;
}

export function resolvePolicy(overrides?: unknown): Policy {
  return validatePolicy(merge(structuredClone(DEFAULT_POLICY), overrides ?? {}) as Policy);
}

export async function loadPolicy(path?: string): Promise<Policy> {
  const file = path ? path : fileURLToPath(new URL("../policy.yaml", import.meta.url));
  let text: string;
  try { text = await readFile(file, "utf8"); }
  catch (error) {
    if (!path && (error as NodeJS.ErrnoException).code === "ENOENT") return resolvePolicy();
    throw error;
  }
  return resolvePolicy(parseYaml(text));
}

/** Effective approval settings. An explicit name overrides the policy's profile; PRODUCTION is the default. */
export function approvalProfile(policy: Policy, name?: string): ApprovalProfile & { name: string } {
  const chosen = name ?? policy.humanApproval.profile;
  const found = Object.hasOwn(policy.humanApproval.profiles, chosen) ? policy.humanApproval.profiles[chosen] : undefined;
  if (!found) throw Error("Unknown approval profile: " + chosen);
  return { name: chosen, ...found };
}

export const matcher = (patterns: string[]) => patterns.map(p => new RegExp(p, "i"));
