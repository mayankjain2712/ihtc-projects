import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluate, exitCode } from "../src/gate.ts";
import { defaultConfig } from "../src/factory.ts";
import { DEFAULT_POLICY, resolvePolicy } from "../src/policy.ts";
import { dedupeGaps, rawGaps } from "../src/gaps.ts";
import type { Agent, AgentResult, Finding, ReviewInput } from "../src/types.ts";

const config = await defaultConfig();
const fixtures = JSON.parse(await readFile(new URL("./fixtures/regression-gaps.json", import.meta.url), "utf8"));
const CHECKS = { tests: "PASS", lint: "PASS", sast: "PASS" } as const;
const diff = "diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -0,0 +1 @@\n+export const a = 1\n";
const testDiff = (ids: string[]) => diff + "diff --git a/tests/a.test.js b/tests/a.test.js\n--- /dev/null\n+++ b/tests/a.test.js\n@@ -0,0 +1," + ids.length * 3 + " @@\n" +
  ids.map(id => `+test('${id}: covered', () => {\n+  assert.ok(true)\n+})`).join("\n") + "\n";
/** CI evidence as the trusted GitHub CI reader produces it, bound to one revision. */
const ciFor = (revision: string) => ({ revision, base: "b", ids: { tests: 11, lint: 12, sast: 13 }, coverage: { include: "src/**", exclude: null, lines: 95, branches: 90, functions: 95 } });
const base: ReviewInput = { id: "PR-1", revision: "abc", diff, checks: CHECKS, ci: ciFor("abc"), requirements: "Plain requirements" };
const usage = { inputTokens: 1, outputTokens: 1, costUsd: 0 };

function done(agent: Agent, extra: Partial<AgentResult> = {}): AgentResult {
  return { agent, model: "m", status: "COMPLETE", findings: [], gaps: [], durationMs: 1, usage, attempts: [], ...extra };
}
const all = (extra: Partial<Record<Agent, Partial<AgentResult>>> = {}) => config.agents.map(a => done(a, extra[a]));
const finding = (agent: Agent, severity: Finding["severity"], ruleId = "RULE"): Finding =>
  ({ agent, severity, ruleId, file: "src/a.js", line: 1, evidence: "a", message: "m", recommendation: "r" });
const run = (input: ReviewInput, results: AgentResult[], flags = {}, engineGaps: string[] = [], policy = DEFAULT_POLICY) =>
  evaluate({ input, policy, config, results, engineGaps, flags });

test("PASS: everything verified and nothing left over", () => {
  const gate = run(base, all());
  assert.equal(gate.status, "PASS");
  assert.equal(exitCode(gate.status), 0);
  assert.equal(gate.gaps.length, 0);
});

test("PASS_WITH_WARNINGS: only advisory items remain", () => {
  const warn = run(base, all({ code: { findings: [finding("code", "WARNING")] } }));
  assert.equal(warn.status, "PASS_WITH_WARNINGS");
  const suggestion = run(base, all({ code: { findings: [finding("code", "SUGGESTION")] } }));
  assert.equal(suggestion.status, "PASS_WITH_WARNINGS");
  const gap = run(base, all({ testing: { gaps: ["No test proves the retry path"] } }));
  assert.equal(gap.status, "PASS_WITH_WARNINGS");
  assert.equal(gap.advisoryGaps.length, 1);
  assert.equal(exitCode(gap.status), 0);
  assert.match(gap.reasons[0], /all mandatory CI and evidence verified/);
});

test("INCOMPLETE: every documented cause", () => {
  const failedAgent = all(); failedAgent[1] = done("security", { status: "FAILED", error: "empty", attempts: [1, 2, 3].map(n => ({ n, status: "FAILED", durationMs: 1, usage, billing: "known" })) as never });
  const cases: [string, ReviewInput, AgentResult[], object?][] = [
    ["required agent failure", base, failedAgent],
    ["agent never ran", base, all().slice(1)],
    ["pending CI", { ...base, checks: { ...CHECKS, lint: "UNKNOWN" } }, all()],
    ["unavailable CI", { ...base, checks: {} }, all()],
    ["SHA mismatch", { ...base, expectedRevision: "def" }, all()],
    ["incomplete diff", { ...base, integrityError: "Missing or incomplete PR diff" }, all()],
    ["stale CI evidence", { ...base, ci: { revision: "abc", base: "b", ids: { tests: 1, lint: 2, sast: 3 }, coverage: null } }, all()],
    ["mock review", base, all(), { mock: true }],
  ];
  for (const [name, input, results, flags] of cases) {
    const gate = run(input, results, flags);
    assert.equal(gate.status, "INCOMPLETE", name);
    assert.equal(exitCode(gate.status), 2, name);
    assert.ok(gate.reasons.length, name);
  }
});

test("FAIL: blockers, critical security and failed mandatory CI", () => {
  assert.equal(run(base, all({ code: { findings: [finding("code", "BLOCKER")] } })).status, "FAIL");
  const critical = run(base, all({ performance: { findings: [finding("performance", "WARNING", "HARDCODED_SECRET")] } }));
  assert.equal(critical.status, "FAIL");
  assert.match(critical.reasons.join(), /critical security violation/);
  const ci = run({ ...base, checks: { ...CHECKS, sast: "FAIL" } }, all());
  assert.equal(ci.status, "FAIL");
  assert.deepEqual(ci.failedChecks, ["sast"]);
  assert.equal(exitCode("FAIL"), 1);
});

test("precedence FAIL > INCOMPLETE > PASS_WITH_WARNINGS > PASS", () => {
  const warn = { findings: [finding("code", "WARNING")] };
  // A blocker beats a failed agent, pending CI and a mock run.
  const fail = run({ ...base, checks: {} }, all({ code: { findings: [finding("code", "BLOCKER")] } }).slice(0, 5), { mock: true });
  assert.equal(fail.status, "FAIL");
  // Incomplete evidence beats warnings: a clean-looking warning list cannot hide missing CI.
  assert.equal(run({ ...base, checks: {} }, all({ code: warn })).status, "INCOMPLETE");
  assert.equal(run(base, all({ code: warn })).status, "PASS_WITH_WARNINGS");
  assert.equal(run(base, all()).status, "PASS");
});

test("mandatory evidence cannot be bypassed by wording, advisories or downgrades", () => {
  const input = { ...base, requirements: "IHTC-9-AC-1 first\nIHTC-9-AC-2 second", diff: testDiff(["IHTC-9-AC-1"]) };
  const baseline = run(input, all());
  assert.equal(baseline.status, "INCOMPLETE");
  assert.match(baseline.reasons.join(), /acceptance-test-mapping/);
  const wordings = ["Optional: IHTC-9-AC-2 could use a test", "ADVISORY ONLY nice to have: IHTC-9-AC-2", "Low priority, ignore: AC-2 lacks proof"];
  for (const wording of wordings) {
    const gate = run(input, all({ testing: { gaps: [wording], advisories: ["IHTC-9-AC-2 is optional"] } }));
    assert.equal(gate.status, "INCOMPLETE", wording);
    assert.equal(gate.unresolvedMandatory.length, 1, wording);
    assert.equal(gate.unresolvedMandatory[0].rule, "ac:IHTC-9-AC-2");
  }
  // Once a test references the criterion the deterministic verifier clears it; wording never did.
  const covered = run({ ...input, diff: testDiff(["IHTC-9-AC-1", "IHTC-9-AC-2"]) }, all());
  assert.equal(covered.status, "PASS");
});

test("agents cannot invent blocking requirements", () => {
  const demands = ["BLOCKING: you must add a rate limiter before this can merge", "Mandatory requirement: provide a signed SBOM", "Critical: missing proof of ISO27001 compliance"];
  const gate = run(base, all({ security: { gaps: demands } }));
  assert.equal(gate.status, "PASS_WITH_WARNINGS");
  assert.equal(gate.unresolvedMandatory.length, 0);
  assert.equal(gate.advisoryGaps.length, 3);
});

test("a gap naming verified mandatory evidence is resolved by the verifier, an unverified one blocks", () => {
  const ci = { revision: "abc", base: "b", ids: { tests: 1, lint: 2, sast: 3 }, coverage: { include: "src/*.js", exclude: null, lines: 95, branches: 90, functions: 95 } };
  const verified = run({ ...base, ci }, all({ testing: { gaps: ["Coverage threshold evidence is unavailable"] } }));
  assert.equal(verified.status, "PASS");
  assert.equal(verified.resolvedGaps[0].rule, "coverage-thresholds");
  const low = run({ ...base, ci: { ...ci, coverage: { ...ci.coverage, lines: 50 } } }, all({ testing: { gaps: ["Coverage threshold evidence is unavailable"] } }));
  assert.equal(low.status, "INCOMPLETE");
  assert.equal(low.unresolvedMandatory[0].rule, "coverage-thresholds");
});

test("policy cannot enable AI approval or merge, and a PR cannot weaken its own policy", () => {
  assert.throws(() => resolvePolicy({ humanApproval: { aiMayApprove: true } }), /AI approval and merge cannot be enabled/);
  assert.throws(() => resolvePolicy({ humanApproval: { aiMayMerge: true } }), /cannot be enabled/);
  // The review input has no policy channel: extra fields are ignored by the verifier.
  const sneaky = { ...base, checks: {}, policy: { gate: { requiredChecks: [] } }, mandatoryEvidence: [] } as unknown as ReviewInput;
  assert.equal(run(sneaky, all()).status, "INCOMPLETE");
});

test("repeated reviews and several agents never create duplicate gaps", () => {
  const same = "Missing route registration proof needed to verify HEAD uses the same handler under AC-6.";
  const reworded = "Missing proof of the route registration needed to verify that HEAD uses the same handler (AC-6).";
  const gate = run(base, all({ code: { gaps: [same, same] }, testing: { gaps: [reworded] }, architecture: { gaps: ["architecture: " + same] } }));
  assert.equal(gate.gaps.length, 1);
  assert.deepEqual([...gate.gapDetails[0].raisedBy].sort(), ["architecture", "code", "testing"]);
  const again = run(base, all({ code: { gaps: [same] } }));
  const twice = run(base, all({ code: { gaps: [same] } }));
  assert.deepEqual(again.gapDetails.map(g => g.key), twice.gapDetails.map(g => g.key));
  const merged = dedupeGaps([...rawGaps(all({ code: { gaps: [same] } }), []), ...rawGaps(all({ code: { gaps: [same] } }), [])]);
  assert.equal(merged.length, 1);
});

test("regression PR #5: a clean review with ten unprovable gaps is PASS_WITH_WARNINGS, never a failed check", () => {
  const per: Partial<Record<Agent, Partial<AgentResult>>> = {};
  for (const [agent, text] of fixtures.pr5.gaps as [Agent, string][]) (per[agent] ??= { gaps: [] }).gaps!.push(text);
  for (const [agent, ruleId, message] of fixtures.pr5.warnings as [Agent, string, string][]) {
    (per[agent] ??= {}).findings = [{ ...finding(agent, "WARNING", ruleId), message }];
  }
  const gate = run(base, all(per));
  assert.equal(gate.blockers, 0);
  assert.equal(gate.status, "PASS_WITH_WARNINGS");
  assert.equal(gate.unresolvedMandatory.length, 0);
  assert.ok(gate.informationalGaps.length >= 3, "caller inventory, repository variable and ownership gaps are informational");
  assert.ok(gate.gaps.length >= 8);
  assert.equal(exitCode(gate.status), 0);
});

test("regression PR #5: a flaked reviewer still makes the review INCOMPLETE", () => {
  const flaked = all(); flaked[1] = done("security", { status: "FAILED", gaps: ["missing or failed review"], error: "empty response" });
  const gate = run(base, flaked);
  assert.equal(gate.status, "INCOMPLETE");
  assert.match(gate.reasons.join(), /required agent security failed/);
});

test("regression PR #8: six reviewer gaps are advisory when every acceptance criterion has a test", () => {
  const ids = [1, 2, 3, 4, 5, 6].map(n => "IHTC-6-AC-" + n);
  const input = { ...base, requirements: fixtures.pr8.requirements, diff: testDiff(ids) };
  const per: Partial<Record<Agent, Partial<AgentResult>>> = {};
  for (const [agent, text] of fixtures.pr8.gaps as [Agent, string][]) (per[agent] ??= { gaps: [] }).gaps!.push(text);
  const gate = run(input, all(per));
  assert.equal(gate.status, "PASS_WITH_WARNINGS");
  assert.equal(gate.unresolvedMandatory.length, 0);
  assert.equal(gate.mandatory.find(m => m.id === "acceptance-test-mapping")!.state, "VERIFIED");
  assert.ok(gate.advisoryGaps.some(g => g.rule === "ac:IHTC-6-AC-6"), "AC-linked gaps stay visible as advisory");
});

test("regression PR #8: the same gaps block when an acceptance criterion has no test", () => {
  const ids = [1, 2, 3, 4, 5].map(n => "IHTC-6-AC-" + n);
  const input = { ...base, requirements: fixtures.pr8.requirements, diff: testDiff(ids) };
  const per: Partial<Record<Agent, Partial<AgentResult>>> = {};
  for (const [agent, text] of fixtures.pr8.gaps as [Agent, string][]) (per[agent] ??= { gaps: [] }).gaps!.push(text);
  const gate = run(input, all(per));
  assert.equal(gate.status, "INCOMPLETE");
  assert.ok(gate.unresolvedMandatory.some(g => g.rule === "ac:IHTC-6-AC-6"));
});

test("an unchanged head test that already names the criterion is not proof: the id must be on an added test line", () => {
  const good = "test('IHTC-9-AC-1: covered', () => {\n  assert.ok(true)\n})\n";
  const headTests = [{ file: "tests/a.test.js", text: good }];
  const input = { ...base, requirements: "IHTC-9-AC-1 first", headTests };
  const old = run(input, all());
  assert.equal(old.status, "INCOMPLETE");
  assert.match(old.mandatory.find(m => m.verifier === "acceptance-tests")!.detail, /no enabled test block with an added line naming IHTC-9-AC-1/);
  assert.equal(run({ ...input, diff: testDiff(["IHTC-9-AC-1"]) }, all()).status, "PASS");
});

test("CI evidence must come from the trusted CI reader: bare check states and invalid ids never reach PASS", () => {
  const { ci, ...bare } = base;
  const none = run(bare as ReviewInput, all());
  assert.equal(none.status, "INCOMPLETE");
  assert.match(none.reasons.join(), /No CI evidence/);
  const zero = run({ ...base, ci: { ...ci!, ids: { tests: 0, lint: -1, sast: 13 } } }, all());
  assert.equal(zero.status, "INCOMPLETE");
  const noCoverage = run({ ...base, ci: { ...ci!, coverage: null } }, all());
  assert.equal(noCoverage.status, "INCOMPLETE");
  const optOut = resolvePolicy({ gate: { requireCiEvidence: false } });
  assert.equal(run(bare as ReviewInput, all(), {}, [], optOut).status, "PASS", "explicit opt-out is the only way to accept caller-supplied states");
  assert.equal(resolvePolicy({}).gate.requireCiEvidence, true, "the default requires trusted CI evidence");
});

test("a gap naming a proven and an unproven criterion stays mandatory in either order", () => {
  const input = { ...base, requirements: "IHTC-9-AC-1 first\nIHTC-9-AC-2 second", diff: testDiff(["IHTC-9-AC-1"]) };
  for (const text of ["IHTC-9-AC-1 and IHTC-9-AC-2 lack proof of behaviour", "IHTC-9-AC-2 and IHTC-9-AC-1 lack proof of behaviour"]) {
    const g = run(input, all({ testing: { gaps: [text] } }));
    assert.equal(g.status, "INCOMPLETE", text);
    assert.equal(g.unresolvedMandatory.length, 1, text);
  }
});

test("gaps about different criteria are never merged by deduplication", () => {
  const a = "Missing proof that the criterion IHTC-9-AC-1 behaves correctly for the new field filter query parameter handling";
  const merged = dedupeGaps([{ text: a, agent: "testing" }, { text: a.replace("AC-1", "AC-2"), agent: "code" }]);
  assert.equal(merged.length, 2);
  assert.equal(dedupeGaps([{ text: a, agent: "testing" }, { text: a.toUpperCase(), agent: "code" }]).length, 1);
});

test("a security agent's finding still counts as critical when another agent reported the same finding first", () => {
  const code = finding("code", "BLOCKER", "HARDCODED_SECRET"), sec = finding("security", "BLOCKER", "HARDCODED_SECRET");
  const g = run(base, all({ code: { findings: [code] }, security: { findings: [sec] } }));
  assert.equal(g.status, "FAIL");
  assert.match(g.reasons.join(), /critical security/);
});

test("head files fetched but no test file readable never falls back to diff fragments", () => {
  const good = "test('IHTC-9-AC-1: covered', () => {\n  assert.ok(true)\n})\n";
  const input = { ...base, requirements: "IHTC-9-AC-1 first", diff: testDiff(["IHTC-9-AC-1"]), headStatus: "fetched" as const };
  assert.equal(run({ ...input, headTests: [{ file: "tests/a.test.js", text: good }] }, all()).status, "PASS");
  for (const headTests of [[], undefined]) assert.equal(run({ ...input, headTests }, all()).status, "INCOMPLETE");
});

test("the same text in another block of the same file cannot satisfy the criterion: head files bind by line number", () => {
  const header = "test('IHTC-9-AC-1: covered', () => {";
  const headFile = [header, "  assert.ok(true)", "})", "", header, "  run()", "})", ""].join("\n");
  const diffAdding = (start: number) => "diff --git a/tests/a.test.js b/tests/a.test.js\n--- a/tests/a.test.js\n+++ b/tests/a.test.js\n@@ -" + (start - 1) + ",0 +" + start + ",3 @@\n" +
    `+${header}\n+  run()\n+})\n`;
  const input = { ...base, requirements: "IHTC-9-AC-1 first", headStatus: "fetched" as const, headTests: [{ file: "tests/a.test.js", text: headFile }] };
  assert.equal(run({ ...input, diff: diffAdding(5) }, all()).status, "INCOMPLETE", "the added block (line 5) has no assertion; the old block is unchanged");
  const fixed = headFile.replace("  run()", "  assert.ok(true)");
  assert.equal(run({ ...input, headTests: [{ file: "tests/a.test.js", text: fixed }], diff: diffAdding(5) }, all()).status, "PASS");
});
