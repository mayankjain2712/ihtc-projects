import test from "node:test";
import assert from "node:assert/strict";
import { review, defaultConfig } from "../src/factory.ts";
import { resolvePolicy } from "../src/policy.ts";
import { memoryReader } from "../src/collector.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHECKS, LINE, ciFor, dir, input, noSleep, reader } from "./helpers.ts";

// Regression tests for the second review of the wiring PR. Each defect was reproduced before it was fixed.
const small = resolvePolicy({ context: { initialMaxFiles: 1, initialMaxBytes: 5000 } });
const AC = "IHTC-9-AC-1";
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


// ---- Third review of the wiring PR ---------------------------------------------------------------------
const ROUTE = "Missing route registration proof needed to verify HEAD uses the same handler.";
const gapOnce = JSON.stringify({ findings: [], gaps: [ROUTE], advisories: [] });
const MISMATCH = { ...BLOCKER("quote of another line"), ruleId: "Z", evidence: "not the added line" };

test("E1: a BLOCKER survives successful and failed evidence reruns", async () => {
  const first = JSON.stringify({ findings: [BLOCKER()], gaps: [ROUTE], advisories: [] });
  const okRerun = await run(fake((a, n) => ({ text: a === "code" && n === 1 ? first : OK })));
  assert.equal(okRerun.gate.status, "FAIL", "kept through a clean rerun");
  const failedRerun = await run(fake((a, n) => ({ text: a !== "code" ? OK : n === 1 ? gapOnce : n === 2 ? JSON.stringify({ findings: [BLOCKER(), BAD], gaps: [], advisories: [] }) : "garbage" })));
  assert.equal(failedRerun.agents.find(a => a.agent === "code")!.status, "COMPLETE", "the first pass stays the retained review");
  assert.equal(failedRerun.gate.blockers, 1, "a valid BLOCKER from the failed rerun is not dropped");
  assert.equal(failedRerun.gate.status, "FAIL");
});

test("E2: a base reader bound to a different commit than the CI evidence is refused", async () => {
  const wrong = await run(fake(() => ({ text: OK })), { reader: memoryReader({}, "e".repeat(40)) });
  assert.equal(wrong.gate.status, "INCOMPLETE");
  assert.match(wrong.gate.reasons.join(), /Base reader is bound to e{40}/);
  const right = await run(fake(() => ({ text: OK })), { reader: memoryReader({}, input.ci!.base) });
  assert.doesNotMatch(right.gate.reasons.join(), /Base reader/);
});

test("E3: the on-disk marker still names the agent while its retry is in flight, so a crash fails closed", async () => {
  const runDir = await dir(); let codeCalls = 0, marker = "";
  const provider = { id: "fixture", model: "f", compact: true, async review({ agent }: { agent: string }) {
    if (agent === "code" && ++codeCalls === 2) marker = JSON.parse(await readFile(runDir + "/checkpoint.json", "utf8")).inFlight;
    return { text: agent === "code" && codeCalls === 1 ? "garbage" : OK, model: "f", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.1 }, finishReason: "stop" as const };
  } } as never;
  await review(input, { provider, policy: small, reader: reader(), runDir, sleep: noSleep });
  assert.equal(marker, "code");
});

test("E4: a head commit that is not in the repository is a failed fetch and acceptance stays unverified", async () => {
  const repo = mkdtempSync(join(tmpdir(), "h-")), sh = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  sh("init", "-q"); sh("config", "user.email", "t@e.test"); sh("config", "user.name", "t"); writeFileSync(join(repo, "a"), "x"); sh("add", "-A"); sh("commit", "-qm", "b");
  const base = sh("rev-parse", "HEAD"), head = "f".repeat(40), out = join(repo, "out"), inp = join(repo, "in.json");
  writeFileSync(inp, JSON.stringify({ ...input, revision: head, ci: ciFor(head), requirements: AC + " x", checks: CHECKS }));
  spawnSync("node", [join(import.meta.dirname, "../src/cli.ts"), "--input", inp, "--mock", "--repo", repo, "--base", base, "--head", head, "--out", out], { stdio: "ignore" });
  const report = JSON.parse(await readFile(out + "/report.json", "utf8"));
  assert.equal(report.evidence.headFetch.status, "failed");
  assert.match(report.gate.mandatory.find((m: { verifier: string }) => m.verifier === "acceptance-tests").detail, /could not be fetched/);
  assert.notEqual(report.gate.status, "PASS");
});

test("E5: replayed rejected architecture output keeps its valid BLOCKER, and a failed required agent cannot pass", async () => {
  const rejected = JSON.stringify({ findings: [BLOCKER(), MISMATCH], gaps: [], advisories: [] });
  const f = fake(a => ({ text: a === "architecture" ? rejected : OK }));
  const r = await run(f);
  const arch = r.agents.find(a => a.agent === "architecture")!;
  assert.equal(arch.status, "FAILED");
  assert.match(arch.error!, /evidence does not match/);
  assert.equal(f.calls.filter(c => c === "architecture").length, 3, "bounded retries");
  assert.equal(r.gate.status, "FAIL");
  const noBlocker = await run(fake(a => ({ text: a === "architecture" ? JSON.stringify({ findings: [MISMATCH], gaps: [], advisories: [] }) : OK })));
  assert.equal(noBlocker.gate.status, "INCOMPLETE", "a required agent that never completed is never a pass");
});
