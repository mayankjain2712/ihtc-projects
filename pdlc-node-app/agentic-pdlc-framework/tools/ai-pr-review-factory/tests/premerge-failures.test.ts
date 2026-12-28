import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { exitCode } from "../src/gate.ts";
import { defaultConfig, review } from "../src/factory.ts";
import { DEFAULT_POLICY, resolvePolicy } from "../src/policy.ts";
import { memoryReader, readHeadTests } from "../src/collector.ts";
import { ProviderRejected } from "../src/reliability.ts";
import type { Agent, ReviewInput } from "../src/types.ts";
import { CHECKS, dir, files, input, noSleep, reader, scripted } from "./helpers.ts";

const config = await defaultConfig();
const small = resolvePolicy({ context: { initialMaxFiles: 1, initialMaxBytes: 5000 } });
const go = async (plan: Parameters<typeof scripted>[0], extra: Record<string, unknown> = {}, i: ReviewInput = input) => {
  const s = scripted(plan);
  const report = await review(i, { provider: s.provider, policy: small, reader: reader(), runDir: await dir(), sleep: noSleep, ...extra });
  return { ...s, report };
};

const AC = "IHTC-9-AC-1";

test("failure: missing mandatory evidence (an acceptance criterion with no test) blocks", async () => {
  const { report } = await go(() => ({}), {}, { ...input, requirements: AC + " needs a test", checks: CHECKS });
  assert.equal(report.gate.status, "INCOMPLETE");
  assert.match(report.gate.reasons.join(), /acceptance-test-mapping/);
});

test("failure: a stale SHA is INCOMPLETE and no model is called", async () => {
  const { calls, report } = await go(() => ({}), {}, { ...input, integrityError: "PR head moved from abc123 to def456" });
  assert.equal(calls.length, 0);
  assert.equal(report.gate.status, "INCOMPLETE");
  const stale = await go(() => ({}), {}, { ...input, expectedRevision: "def456" });
  assert.equal(stale.report.gate.status, "INCOMPLETE");
  assert.match(stale.report.gate.reasons.join(), /Stale review/);
});

test("failure: missing CI evidence is INCOMPLETE, failed CI is FAIL", async () => {
  const missing = await go(() => ({}), {}, { ...input, checks: {} });
  assert.equal(missing.report.gate.status, "INCOMPLETE");
  assert.match(missing.report.gate.reasons.join(), /required-ci-checks/);
  const failed = await go(() => ({}), {}, { ...input, checks: { ...CHECKS, lint: "FAIL" } });
  assert.equal(failed.report.gate.status, "FAIL");
  assert.equal(failed.calls.length, 0, "no model spend when required CI already failed");
});

test("failure: duplicate evidence gaps collapse into one and are retrieved only once", async () => {
  const text = "Missing route registration proof for HEAD.";
  const { report, calls } = await go(c => (c.agent === "code" || c.agent === "security" ? { gaps: [text, text.toUpperCase(), "Proof of route registration for HEAD is missing."] } : {}));
  assert.equal(report.gate.gaps.length, 1);
  assert.deepEqual([...report.gate.gapDetails[0].raisedBy].sort(), ["code", "security"]);
  assert.equal(Object.keys(report.evidence.attempted).length, 1);
  assert.ok(calls.length <= 8);
});

