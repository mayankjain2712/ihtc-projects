import test from "node:test";
import assert from "node:assert/strict";
import { review } from "../src/factory.ts";
import { resolvePolicy } from "../src/policy.ts";
import { newLedger, sealLedger } from "../src/collector.ts";
import { CHECKS, dir, files, input, noSleep, reader, scripted } from "./helpers.ts";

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
