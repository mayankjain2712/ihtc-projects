import test from "node:test";
import assert from "node:assert/strict";
import { review } from "../src/factory.ts";
import { resolvePolicy } from "../src/policy.ts";
import { newLedger, sealLedger } from "../src/collector.ts";
import { CHECKS, ciFor, dir, files, input, noSleep, reader, scripted } from "./helpers.ts";

// Regression probes for the five blockers reported on the wiring PR. Each test names the finding it settles.
const small = resolvePolicy({ context: { initialMaxFiles: 1, initialMaxBytes: 5000 } });
const go = async (plan: Parameters<typeof scripted>[0], extra: Record<string, unknown> = {}, i = input) => {
  const s = scripted(plan);
  const report = await review(i, { provider: s.provider, policy: small, reader: reader(), runDir: await dir(), sleep: noSleep, ...extra });
  return { ...s, report };
};
const AC = "IHTC-9-AC-1";
const GOOD = `test('${AC} filters', () => {\n  assert.ok(pick())\n})`;
const ROUTE_GAP = "Missing route registration proof needed to verify HEAD uses the same handler.";

// Finding 1 (cli.ts): head test text supplied inside the input file is never evidence.
test("F1: head tests supplied by the caller's input file cannot prove a criterion", async () => {
  // The diff adds only the first line, so the claim "this is a passing test" rests entirely on the supplied text.
  const diff = input.diff + "diff --git a/tests/a.test.js b/tests/a.test.js\n--- /dev/null\n+++ b/tests/a.test.js\n@@ -0,0 +1 @@\n+" + GOOD.split("\n")[0] + "\n";
  const forged = { ...input, diff, requirements: AC + " fields", checks: CHECKS, headTests: [{ file: "tests/a.test.js", text: GOOD }] } as typeof input;
  const { report } = await go(() => ({}), {}, forged);
  assert.equal(report.gate.status, "INCOMPLETE");
  assert.match(report.gate.reasons.join(), /acceptance-test-mapping/);
});

// Finding 2 (factory.ts:139): a cache is bound to head, base and policy.
const cache = (revision: string, key?: string) => ({ ...newLedger(revision), key, items: [{ path: "src/old.js", kind: "base-version", reason: "x", text: "STALE", bytes: 5, sha256: "0".repeat(64), round: 0 }] });
test("F2: an evidence cache for another base, another policy or with altered text is ignored", async () => {
  const fresh = await go(() => ({}), { evidenceCache: cache(input.revision) });
  assert.ok(!fresh.report.evidence.sources.some(s => s.path === "src/old.js"), "a cache without a matching key is ignored");
  const other = await go(() => ({}), { evidenceCache: cache(input.revision, "wrong-key") });
  assert.ok(!other.report.evidence.sources.some(s => s.path === "src/old.js"));
});
test("F2: a cache written by the same base, head and policy is reused, with its text re-hashed", async () => {
  const first = await go(() => ({}));
  const ledger = sealLedger(JSON.parse(await (await import("node:fs/promises")).readFile(first.report.runDir + "/checkpoint.json", "utf8")).ledger);
  assert.ok(ledger.key, "the ledger records its identity");
  const again = await go(() => ({}), { evidenceCache: ledger });
  assert.deepEqual(again.report.evidence.sources.map(s => s.path).sort(), first.report.evidence.sources.map(s => s.path).sort());
  const tampered = { ...ledger, items: ledger.items.map((i: { text: string }) => ({ ...i, text: i.text + "!" })) };
  const bad = await go(() => ({}), { evidenceCache: tampered });
  assert.equal(bad.report.evidence.sources.length, first.report.evidence.sources.length, "tampered items are dropped, fresh ones collected");
});

// Finding 3 (factory.ts:288): technical gaps never start the loop; every other class does.
test("F3: a technical gap starts no evidence round, an advisory gap does and technical ones are not retrieved", async () => {
  const tech = await go(c => c.agent === "code" ? { gaps: ["Missing usage telemetry for the provider response."] } : {});
  assert.equal(tech.calls.length, 6);
  assert.equal(tech.report.evidence.rounds.length, 0);
  const mixed = await go(c => c.agent === "code" && c.n === 1 ? { gaps: ["Missing usage telemetry for the provider response.", ROUTE_GAP] } : {});
  assert.equal(mixed.calls.length, 7);
  assert.deepEqual(Object.keys(mixed.report.evidence.attempted).length, 1, "only the non-technical gap was retrieved for");
});

// Finding 4 (factory.ts:329): a re-run cannot silently drop a gap it was not asked about.
test("F4: a gap the re-run was not asked about survives it", async () => {
  const other = "Missing proof of the production deployment runbook.";
  const { report } = await go(c => c.agent === "code" && c.n === 1 ? { gaps: [ROUTE_GAP, other] } : {});
  const open = report.gate.gapDetails.filter(g => g.status === "OPEN").map(g => g.text);
  assert.deepEqual(open, [other], "the addressed gap resolved, the unrelated one is still open");
  assert.equal(report.gate.status, "PASS_WITH_WARNINGS");
});

// Finding 5 (factory.ts:365): exhausting the call budget never turns an open gap into PASS.
test("F5: the last allowed call cannot finish the review while a gap is still open", async () => {
  const { calls, report } = await go(c => c.agent === "code" ? { gaps: [c.n === 1 ? ROUTE_GAP : "Missing Express query parser configuration proof."] } : {},
    { config: { ...(await (await import("../src/factory.ts")).defaultConfig()), maxCalls: 7 } });
  assert.equal(calls.length, 7);
  assert.notEqual(report.gate.status, "PASS");
  assert.ok(report.gate.gapDetails.some(g => g.status === "OPEN"));
  assert.ok(report.gate.technicalGaps.some(g => /request limit/i.test(g.text)), "the cut is reported");
});
test("F5: mandatory evidence that is missing stays INCOMPLETE however the budget ends", async () => {
  const { report } = await go(() => ({}), { config: { ...(await (await import("../src/factory.ts")).defaultConfig()), maxCalls: 7 } },
    { ...input, requirements: AC + " fields", checks: CHECKS });
  assert.equal(report.gate.status, "INCOMPLETE");
});

// ---- Second review of the wiring PR: five more defects, each reproduced first ----------------------------
import { memoryReader } from "../src/collector.ts";
import { defaultConfig } from "../src/factory.ts";
import { LINE } from "./helpers.ts";

const cfg = await defaultConfig();
const OK = JSON.stringify({ findings: [], gaps: [], advisories: [] });
const BLOCKER = (msg = "real blocker") => ({ ref: 1, severity: "BLOCKER", ruleId: "X", evidence: LINE, message: msg, recommendation: "fix" });
const BAD = { ref: 999, severity: "WARNING", ruleId: "Y", evidence: "nope", message: "bad ref", recommendation: "r" };
/** A fake provider whose reply and cost come from a script, so retries and budgets are exercised without any paid call. */
function fake(plan: (agent: string, n: number) => { text: string; cost?: number }) {
  const calls: string[] = []; const count: Record<string, number> = {};
  const provider = { id: "fixture", model: "f", compact: true, async review({ agent }: { agent: string }) {
    calls.push(agent); count[agent] = (count[agent] ?? 0) + 1;
    const s = plan(agent, count[agent]);
    return { text: s.text, model: "f", usage: { inputTokens: 1, outputTokens: 1, costUsd: s.cost ?? 0.001 }, finishReason: "stop" as const };
  } };
  return { calls, provider: provider as never };
}
const run = async (f: ReturnType<typeof fake>, extra: Record<string, unknown> = {}, i = input) =>
  review(i, { provider: f.provider, policy: small, reader: reader(), runDir: await dir(), sleep: noSleep, ...extra });

test("D2: a head reader bound to another commit is never evidence for the reviewed revision", async () => {
  const GOOD2 = `test('${AC} x', () => {\n  assert.ok(1)\n})`;
  const diff = input.diff + "diff --git a/tests/a.test.js b/tests/a.test.js\n--- /dev/null\n+++ b/tests/a.test.js\n@@ -0,0 +1,3 @@\n+" + GOOD2.split("\n").join("\n+") + "\n";
  const i = { ...input, diff, requirements: AC + " x", checks: CHECKS, headStatus: "fetched" as const };
  const files2 = { "tests/a.test.js": GOOD2 };
  const wrong = await run(fake(() => ({ text: OK })), { headReader: memoryReader(files2, "f".repeat(40)) }, i);
  assert.equal(wrong.gate.status, "INCOMPLETE");
  assert.match(wrong.gate.reasons.join(), /Head reader is bound to f{40}/);
  const none = await run(fake(() => ({ text: OK })), { headReader: memoryReader(files2) }, i);
  assert.equal(none.gate.status, "INCOMPLETE", "a reader that names no commit cannot be verified");
  const right = await run(fake(() => ({ text: OK })), { headReader: memoryReader(files2, input.revision) }, i);
  assert.equal(right.gate.status, "PASS", "the same files bound to the reviewed revision prove the criterion");
});

test("D3: a gap is resolved only when its evidence actually reached the asking agent's prompt", async () => {
  const gap = "Missing route registration proof needed to verify HEAD uses the same handler.";
  const plan = (a: string, n: number) => ({ text: a === "code" && n === 1 ? JSON.stringify({ findings: [], gaps: [gap], advisories: [] }) : OK });
  const fits = await run(fake(plan));
  assert.equal(fits.gate.gapDetails.filter(g => g.status === "OPEN").length, 0, "evidence fits: resolved");
  const tiny = resolvePolicy({ context: { initialMaxFiles: 1, initialMaxBytes: 5000, perAgentBytes: 30 } });
  const omitted = await run(fake(plan), { policy: tiny });
  assert.equal(omitted.gate.gapDetails.filter(g => g.status === "OPEN").length, 1, "evidence omitted from the prompt: still open");
  assert.equal(omitted.gate.status, "PASS_WITH_WARNINGS");
});

test("D4: a valid BLOCKER survives a rejected response, an empty retry and a failed agent", async () => {
  const partly = JSON.stringify({ findings: [BLOCKER(), BAD], gaps: [], advisories: [] });
  const empty = await run(fake((a, n) => ({ text: a === "code" && n === 1 ? partly : OK })));
  assert.equal(empty.gate.status, "FAIL");
  assert.equal(empty.gate.blockers, 1);
  const allBad = await run(fake((a, n) => ({ text: a === "code" ? (n === 1 ? partly : "garbage") : OK })));
  assert.equal(allBad.gate.status, "FAIL", "the agent never completed, but its valid blocker still fails the gate");
  const clean = await run(fake(() => ({ text: JSON.stringify({ findings: [BAD], gaps: [], advisories: [] }) })));
  assert.equal(clean.gate.blockers, 0, "invalid items are still rejected, only valid blockers are kept");
});

test("D5: retries count every observed charge, including the current agent's earlier attempts", async () => {
  const f = fake(a => a === "code" ? { text: "garbage", cost: 0.3 } : { text: OK });
  const r = await run(f, { config: { ...cfg, maxObservedCostUsd: 0.5 } });
  assert.equal(f.calls.filter(c => c === "code").length, 2, "0.3 + 0.3 already exceeds 0.5: no third attempt");
  assert.equal(r.gate.status, "INCOMPLETE");
  assert.ok(r.gate.technicalGaps.some(g => /budget/i.test(g.text)));
  const roomy = fake(a => a === "code" ? { text: "garbage", cost: 0.3 } : { text: OK });
  await run(roomy, { config: { ...cfg, maxObservedCostUsd: 5 } });
  assert.equal(roomy.calls.filter(c => c === "code").length, 3, "with budget left the normal retries still happen");
});

test("matrix: missing mandatory evidence is never PASS or PASS_WITH_WARNINGS under any retry, partial reply or budget end", async () => {
  const noCi = { ...input, ci: undefined };
  const staleCi = { ...input, ci: ciFor("other-head") };
  const noTest = { ...input, requirements: AC + " needs a test", checks: CHECKS };
  const replies: [string, (a: string, n: number) => { text: string; cost?: number }][] = [
    ["clean", () => ({ text: OK })],
    ["gap then clean", (a, n) => ({ text: a === "code" && n === 1 ? JSON.stringify({ findings: [], gaps: [ROUTE_GAP], advisories: [] }) : OK })],
    ["partial then garbage", (a, n) => ({ text: a === "code" ? (n === 1 ? JSON.stringify({ findings: [BAD], gaps: [], advisories: [] }) : "garbage") : OK })],
    ["expensive", () => ({ text: OK, cost: 0.2 })],
  ];
  const budgets = [{ ...cfg }, { ...cfg, maxCalls: 7 }, { ...cfg, maxCalls: 3 }, { ...cfg, maxObservedCostUsd: 0.3 }];
  for (const [name, plan] of replies) for (const config of budgets) for (const [label, i] of [["no CI", noCi], ["stale CI", staleCi], ["no test", noTest]] as const) {
    // CI evidence for another revision is refused outright, before any model call.
    if (label === "stale CI") { await assert.rejects(run(fake(plan), { config }, i as typeof input), /Stale CI/); continue; }
    const r = await run(fake(plan), { config }, i as typeof input);
    assert.ok(["INCOMPLETE", "FAIL"].includes(r.gate.status), `${name} / calls ${config.maxCalls} / cost ${config.maxObservedCostUsd} / ${label}: ${r.gate.status}`);
  }
});
