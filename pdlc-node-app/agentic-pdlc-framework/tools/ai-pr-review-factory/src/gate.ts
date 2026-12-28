import type { AgentResult, Config, Finding, Gap, GateStatus, ReviewInput } from "./types.ts";
import type { Policy } from "./policy.ts";
import { classifyAll, dedupeGaps, rawGaps, verifyMandatory, type MandatoryResult } from "./gaps.ts";

export type GateFlags = { mock?: boolean };
export type LedgerGap = Pick<Gap, "key" | "text" | "class" | "raisedBy" | "resolvedBy" | "reason" | "rule">;

function uniqueFindings(results: AgentResult[]): Finding[] {
  const seen = new Set<string>(), out: Finding[] = [];
  for (const f of results.flatMap(r => r.findings)) {
    const key = JSON.stringify([f.file, f.line, f.ruleId, f.severity]);
    if (!seen.has(key)) { seen.add(key); out.push(f); }
  }
  return out;
}

/** Decision precedence: FAIL > INCOMPLETE > PASS_WITH_WARNINGS > PASS. Pure and deterministic. */
export function evaluate(args: {
  input: ReviewInput; policy: Policy; config: Config; results: AgentResult[];
  engineGaps?: string[]; flags?: GateFlags; resolved?: LedgerGap[]; extraTestText?: string;
}) {
  const { input, policy, config, results, flags = {} } = args;
  const mandatory = verifyMandatory(input, policy, args.extraTestText);
  const classified = classifyAll(dedupeGaps(rawGaps(results, args.engineGaps ?? [])), policy, mandatory);
  const history = (args.resolved ?? []).filter(r => !classified.some(g => g.key === r.key))
    .map(r => ({ ...r, status: "RESOLVED" as const }));
  const open = classified.filter(g => g.status === "OPEN");
  const resolved = [...classified.filter(g => g.status === "RESOLVED"), ...history];
  const findings = uniqueFindings(results);
  const blockers = findings.filter(f => f.severity === "BLOCKER");
  const critical = results.flatMap(r => r.findings).filter(f => (f.severity === "BLOCKER" && policy.gate.criticalSecurity.agents.includes(f.agent)) ||
    policy.gate.criticalSecurity.ruleIds.includes(f.ruleId));
  const failedChecks = policy.gate.requiredChecks.filter(c => input.checks?.[c] === "FAIL");
  const fail: string[] = [];
  if (blockers.length) fail.push(`${blockers.length} confirmed blocker(s)`);
  if (critical.length) fail.push("critical security violation(s): " + [...new Set(critical.map(f => f.ruleId))].join(", "));
  if (failedChecks.length) fail.push("failed mandatory CI check(s): " + failedChecks.join(", "));
  const incomplete: string[] = [];
  for (const agent of config.agents) {
    const r = results.find(x => x.agent === agent);
    if (!r || r.status !== "COMPLETE") incomplete.push(`required agent ${agent} ${r ? "failed" : "did not run"} after ${r?.attempts?.length ?? 0} attempt(s)`);
  }
  for (const m of mandatory) if (m.state === "PENDING") incomplete.push(`mandatory evidence not verified: ${m.id} (${m.detail})`);
  for (const g of open.filter(x => x.class === "MANDATORY")) incomplete.push(`unresolved mandatory gap [${g.rule}]: ${g.text}`);
  if (flags.mock) incomplete.push("mock review is not a live AI review");
  const warnings = findings.filter(f => f.severity !== "BLOCKER");
  const advisory = open.filter(g => g.class !== "MANDATORY");
  let status: GateStatus, reasons: string[];
  if (fail.length) { status = "FAIL"; reasons = fail; }
  else if (incomplete.length) { status = "INCOMPLETE"; reasons = incomplete; }
  else if (warnings.length || advisory.length) {
    status = "PASS_WITH_WARNINGS";
    reasons = [`no blockers, all mandatory CI and evidence verified, all required agents completed; ${warnings.length} warning/suggestion finding(s) and ${advisory.length} non-mandatory gap(s) remain`];
  } else { status = "PASS"; reasons = ["all mandatory checks passed with no unresolved findings or evidence gaps"]; }
  const advisories = [...new Set(results.flatMap(r => (r.advisories ?? []).map(a => r.agent + ": " + a)))];
  return {
    status, reasons, findings, advisories, blockers: blockers.length,
    warnings: findings.filter(f => f.severity === "WARNING").length, failedChecks,
    gaps: open.map(g => g.text), gapDetails: [...open, ...resolved] as Gap[],
    unresolvedMandatory: open.filter(g => g.class === "MANDATORY"),
    advisoryGaps: open.filter(g => g.class === "ADVISORY"), informationalGaps: open.filter(g => g.class === "INFORMATIONAL"),
    technicalGaps: open.filter(g => g.class === "TECHNICAL"), resolvedGaps: resolved, mandatory: mandatory as MandatoryResult[]
  };
}

export const exitCode = (status: GateStatus) => status === "FAIL" ? 1 : status === "INCOMPLETE" ? 2 : 0;
