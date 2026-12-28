import { createHash } from "node:crypto";
import { addedLines } from "./diff.ts";
import { proveCriterion } from "./proof.ts";
import type { Gap, GapClass, ReviewInput, AgentResult } from "./types.ts";
import type { Policy } from "./policy.ts";
import { matcher } from "./policy.ts";

const STOP = new Set(("the a an of to in on for is are be this that and or with not any all it its by as at from can has have was were " +
  "will would should may must which when how what into than then there their them these those such other more most some only also but " +
  "if so do does did done been being we you they missing proof evidence needed required verify confirm show shows shown").split(" "));

export function tokens(text: string): Set<string> {
  const words = text.toLowerCase().replace(/[^a-z0-9_./-]+/g, " ").split(" ")
    .map(t => t.replace(/^[.\-/]+|[.\-/]+$/g, "")).filter(t => t.length > 2 && !STOP.has(t)).map(t => t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t);
  return new Set(words);
}

export function similar(a: Set<string>, b: Set<string>, threshold = 0.7): boolean {
  if (!a.size || !b.size) return false;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared) >= threshold;
}

export const gapKey = (text: string) =>
  createHash("sha1").update([...tokens(text)].sort().join(" ")).digest("hex").slice(0, 10);

const AGENT_PREFIX = /^(code|security|architecture|testing|requirements|performance|engine):\s*/i;
export const stripAgent = (text: string) => text.replace(AGENT_PREFIX, "").trim();

const ID_ANY = /\b[A-Z][A-Z0-9]*-\d+-AC-\d+\b|\bAC-?\d+\b/gi;
/** Gaps about different acceptance criteria are different obligations and are never merged. */
const acceptanceKey = (text: string) => [...new Set((text.match(ID_ANY) ?? []).map(s => s.toUpperCase()))].sort().join(",");

/** Merge duplicate gaps from several agents or rounds into one entry that lists who raised it. */
export function dedupeGaps(raw: { text: string; agent: string }[]): Gap[] {
  const gaps: (Gap & { t: Set<string> })[] = [];
  for (const { text, agent } of raw) {
    const clean = stripAgent(text);
    if (!clean) continue;
    const t = tokens(clean);
    const ids = acceptanceKey(clean);
    const hit = gaps.find(g => acceptanceKey(g.text) === ids && (g.key === gapKey(clean) || similar(g.t, t)));
    if (hit) { if (!hit.raisedBy.includes(agent)) hit.raisedBy.push(agent); continue; }
    gaps.push({ key: gapKey(clean), text: clean, class: "ADVISORY", status: "OPEN", raisedBy: [agent], t });
  }
  return gaps.map(({ t, ...gap }) => (void t, gap));
}

export function rawGaps(results: AgentResult[], engine: string[]): { text: string; agent: string }[] {
  return [...engine.map(text => ({ text, agent: "engine" })),
    ...results.flatMap(r => r.gaps.map(text => ({ text, agent: r.agent })))];
}

export type MandatoryResult = {
  id: string; description: string; verifier: string; state: "VERIFIED" | "FAILED" | "PENDING"; detail: string;
  criteria?: { id: string; verified: boolean; reason?: string }[];
};

function acceptanceIds(text: string | undefined, policy: Policy): string[] {
  if (!text) return [];
  return [...new Set(text.match(new RegExp(policy.acceptanceCriteria.idPattern, "g")) ?? [])];
}

const noCi = (input: ReviewInput, policy: Policy) => policy.gate.requireCiEvidence && !input.ci;
const validId = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0;

function verifyChecks(input: ReviewInput, policy: Policy) {
  if (noCi(input, policy) && !policy.gate.requiredChecks.some(c => input.checks?.[c] === "FAIL")) {
    return { state: "PENDING" as const, detail: "No CI evidence from the trusted GitHub CI reader for this head" };
  }
  const states = policy.gate.requiredChecks.map(c => [c, input.checks?.[c] ?? "UNKNOWN"] as const);
  const failed = states.filter(([, s]) => s === "FAIL").map(([c]) => c);
  const pending = states.filter(([, s]) => s !== "PASS" && s !== "FAIL").map(([c]) => c);
  const missingIds = input.ci ? policy.gate.requiredChecks.filter(c => !validId(input.ci!.ids?.[c])) : [];
  if (failed.length) return { state: "FAILED" as const, detail: "Failed: " + failed.join(", ") };
  if (pending.length || missingIds.length) {
    return { state: "PENDING" as const, detail: "Pending or unavailable: " + [...new Set([...pending, ...missingIds])].join(", ") };
  }
  return { state: "VERIFIED" as const, detail: states.map(([c]) => c).join(", ") + " passed" };
}

function verifyCoverage(input: ReviewInput, policy: Policy) {
  if (!input.ci) {
    return policy.gate.requireCiEvidence ? { state: "PENDING" as const, detail: "No CI coverage evidence for this head" }
      : { state: "VERIFIED" as const, detail: "Not applicable outside CI" };
  }
  const c = input.ci.coverage, t = policy.gate.coverage;
  const ok = input.ci.revision === input.revision && input.checks?.tests === "PASS" && !!c &&
    c.lines >= t.lines && c.branches >= t.branches && c.functions >= t.functions;
  return ok ? { state: "VERIFIED" as const, detail: `Thresholds ${t.lines}/${t.branches}/${t.functions} enforced for this revision` }
    : { state: "PENDING" as const, detail: "Coverage threshold evidence unavailable for this revision" };
}

function verifyRevision(input: ReviewInput, policy: Policy) {
  if (input.integrityError) return { state: "PENDING" as const, detail: "Incomplete diff or changed PR: " + input.integrityError };
  if (input.expectedRevision && input.expectedRevision !== input.revision) {
    return { state: "PENDING" as const, detail: "Stale review: reviewed " + input.revision + ", PR head is " + input.expectedRevision };
  }
  if (input.ci && input.ci.revision !== input.revision) return { state: "PENDING" as const, detail: "Stale CI evidence" };
  if (policy.gate.requireCiEvidence && !input.ci && !input.expectedRevision) {
    return { state: "PENDING" as const, detail: "Nothing binds the reviewed revision to the pull request head" };
  }
  return { state: "VERIFIED" as const, detail: "Reviewed revision matches the pull request head" };
}

/** Test files as proof sources: the exact head files when read from the head SHA, else the PR's added lines. */
function testSources(input: ReviewInput, policy: Policy) {
  const test = new RegExp(policy.acceptanceCriteria.testPathPattern);
  // Once head files were fetched they are the only source: an unreadable file must not fall back to diff fragments.
  if (input.headStatus === "fetched" || input.headTests) return (input.headTests ?? []).filter(f => test.test(f.file));
  const byFile = new Map<string, string[]>();
  for (const l of addedLines(input.diff).filter(l => test.test(l.file))) byFile.set(l.file, [...(byFile.get(l.file) ?? []), l.text]);
  return [...byFile].map(([file, rows]) => ({ file, text: rows.join("\n") }));
}

/** A criterion is proven only by an enabled test with assertions in this PR whose CI run passed for this exact head. */
function verifyCriteria(input: ReviewInput, policy: Policy, _extraTestText: string) {
  const ids = acceptanceIds(input.requirements, policy);
  const rule = policy.acceptanceCriteria;
  if (!ids.length) {
    const needed = rule.requireCriteria;
    return { state: needed ? "PENDING" as const : "VERIFIED" as const, criteria: [],
      detail: needed ? "No acceptance criterion ids found" : "No acceptance criterion ids in the requirements" };
  }
  // Proof lives in head test files. If they could not be fetched, the evidence is unavailable, not assumed.
  if (rule.requireTestEvidence && input.headStatus === "failed") {
    const criteria = ids.map(id => ({ id, verified: false, reason: "head files unavailable" }));
    return { state: "PENDING" as const, criteria, detail: "Head commit files could not be fetched; acceptance tests cannot be verified" };
  }
  const bound = input.ci ? input.ci.revision === input.revision : !policy.gate.requireCiEvidence;
  const executed = input.checks?.tests === "PASS" && bound &&
    !(input.expectedRevision && input.expectedRevision !== input.revision);
  const files = testSources(input, policy);
  const test = new RegExp(rule.testPathPattern);
  const added = addedLines(input.diff).filter(l => test.test(l.file)).map(l => ({ file: l.file, text: l.text, line: l.line }));
  const byLine = !!(input.headStatus === "fetched" || input.headTests);
  const criteria = ids.map(id => {
    if (!rule.requireTestEvidence) return { id, verified: true };
    // Policy: the id must be on an added test line, inside the same enabled test block that asserts.
    const proof = proveCriterion(files, id, added, byLine);
    if (!proof.verified) return { id, verified: false, reason: proof.reason };
    return executed ? { id, verified: true, reason: proof.reason + "; tests passed for this head" }
      : { id, verified: false, reason: "test passing for this head SHA is not confirmed" };
  });
  const missing = criteria.filter(c => !c.verified);
  return { state: missing.length ? "PENDING" as const : "VERIFIED" as const, criteria,
    detail: missing.length ? "Unproven: " + missing.map(c => `${c.id} (${c.reason})`).join("; ") : `${ids.length} criteria proven by enabled, asserting tests that passed for this head` };
}

/** Deterministic checks of trusted-policy evidence. Agent output can never change these results. */
export function verifyMandatory(input: ReviewInput, policy: Policy, extraTestText = ""): MandatoryResult[] {
  return policy.mandatoryEvidence.map(item => {
    const base = { id: item.id, description: item.description, verifier: item.verifier };
    switch (item.verifier) {
      case "ci-checks": return { ...base, ...verifyChecks(input, policy) };
      case "coverage": return { ...base, ...verifyCoverage(input, policy) };
      case "revision": return { ...base, ...verifyRevision(input, policy) };
      default: return { ...base, ...verifyCriteria(input, policy, extraTestText) };
    }
  });
}

export type Classification = { class: GapClass; status: "OPEN" | "RESOLVED"; rule?: string; reason?: string };

/**
 * Class comes from trusted policy and acceptance criteria only. A gap that names a
 * mandatory item stays MANDATORY until the deterministic verifier passes; no agent
 * wording can lower it, and a gap that matches nothing mandatory can never block.
 */
export function classifyGap(gap: Pick<Gap, "text">, policy: Policy, mandatory: MandatoryResult[]): Classification {
  const criteria = mandatory.find(m => m.verifier === "acceptance-tests")?.criteria ?? [];
  const named = [...acceptanceIds(gap.text, policy),
    ...[...gap.text.matchAll(/\bAC-?(\d+)\b/gi)].flatMap(m => criteria.filter(c => c.id.endsWith("-AC-" + m[1])).map(c => c.id))];
  const known = [...new Set(named)].map(id => criteria.find(c => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c);
  // Any unproven criterion named in the gap keeps it mandatory. Only when every named criterion
  // has test evidence is the extra proof a reviewer asked for advisory (still visible).
  const unproven = known.find(c => !c.verified);
  if (unproven) return { class: "MANDATORY", status: "OPEN", rule: "ac:" + unproven.id };
  if (known.length) return { class: "ADVISORY", status: "OPEN", rule: "ac:" + known[0].id, reason: known.map(c => c.id).join(", ") + " has test evidence; extra proof requested is advisory" };
  for (const item of policy.mandatoryEvidence) {
    if (!new RegExp(item.match, "i").test(gap.text)) continue;
    const result = mandatory.find(m => m.id === item.id);
    return result?.state === "VERIFIED"
      ? { class: "MANDATORY", status: "RESOLVED", rule: item.id, reason: "Verified: " + result.detail }
      : { class: "MANDATORY", status: "OPEN", rule: item.id };
  }
  if (matcher(policy.gapClasses.technical).some(r => r.test(gap.text))) return { class: "TECHNICAL", status: "OPEN" };
  if (matcher(policy.gapClasses.informational).some(r => r.test(gap.text))) return { class: "INFORMATIONAL", status: "OPEN" };
  return { class: "ADVISORY", status: "OPEN" };
}

export function classifyAll(gaps: Gap[], policy: Policy, mandatory: MandatoryResult[]): Gap[] {
  return gaps.map(g => {
    const c = classifyGap(g, policy, mandatory);
    return { ...g, class: c.class, status: c.status, rule: c.rule, reason: c.reason,
      resolvedBy: c.status === "RESOLVED" ? ["verifier"] : g.resolvedBy };
  });
}
