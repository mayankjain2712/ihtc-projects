import test from "node:test";
import assert from "node:assert/strict";
import { review } from "../src/factory.ts";
import { backoffMs, ProviderRejected } from "../src/reliability.ts";
import { resolvePolicy } from "../src/policy.ts";
import { dir, input, scripted } from "./helpers.ts";

const run = async (plan: Parameters<typeof scripted>[0]) => {
  const { provider, calls } = scripted(plan);
  const sleeps: number[] = [];
  const report = await review(input, { provider, policy: resolvePolicy({}), runDir: await dir(), sleep: async ms => { sleeps.push(ms); } });
  return { report, calls, sleeps };
};

test("empty then invalid then valid succeeds on the third attempt with 1s and 2s backoff", async () => {
  const { report, sleeps } = await run(c => c.agent !== "code" ? {} : c.n === 1 ? { raw: "  " } : c.n === 2 ? { raw: "nope" } : {});
  const code = report.agents.find(a => a.agent === "code")!;
  assert.equal(code.status, "COMPLETE");
  assert.deepEqual(code.attempts!.map(a => a.status), ["RETRY", "RETRY", "OK"]);
  assert.deepEqual(sleeps, [1000, 2000]);
  assert.deepEqual(code.attempts!.map(a => a.backoffMs), [1000, 2000, undefined]);
  assert.equal(report.telemetry.retries, 2);
});

test("three bad responses fail the agent, are reported and make the review INCOMPLETE", async () => {
  const { report, calls } = await run(c => c.agent === "security" ? { raw: "" } : {});
  const sec = report.agents.find(a => a.agent === "security")!;
  assert.equal(sec.status, "FAILED");
  assert.equal(sec.attempts!.length, 3);
  assert.equal(calls.filter(c => c.agent === "security").length, 3);
  assert.equal(report.gate.status, "INCOMPLETE");
  assert.ok(report.gate.reasons.some(r => /security/.test(r)));
});

test("an HTTP rejection is retried but a timeout is not", async () => {
  const rejected = await run(c => c.agent === "code" && c.n === 1 ? { throws: new ProviderRejected("HTTP 503") } : {});
  assert.equal(rejected.report.agents.find(a => a.agent === "code")!.status, "COMPLETE");
  const timeout = await run(c => c.agent === "code" ? { throws: new Error("timeout") } : {});
  assert.equal(timeout.calls.filter(c => c.agent === "code").length, 1, "billing unknown, so no retry");
  assert.equal(timeout.report.gate.status, "INCOMPLETE");
});

test("backoff doubles and is capped", () => {
  const p = { retries: 2, backoffMs: 1000, backoffFactor: 2, maxBackoffMs: 8000 };
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(n => backoffMs(n, p)), [1000, 2000, 4000, 8000, 8000, 8000]);
});

test("a repeated review does not duplicate gaps", async () => {
  const gap = "Missing proof of the production deployment runbook.";
  const { report } = await run(c => c.agent === "code" || c.agent === "testing" ? { gaps: [gap, gap.toLowerCase()] } : {});
  assert.equal(report.gate.gaps.length, 1);
  assert.deepEqual([...report.gate.gapDetails[0].raisedBy].sort(), ["code", "testing"]);
});

test("a build integrity error yields INCOMPLETE without any model call", async () => {
  const { provider, calls } = scripted();
  const report = await review({ ...input, integrityError: "Head SHA changed" }, { provider, policy: resolvePolicy({}), runDir: await dir() });
  assert.equal(calls.length, 0);
  assert.equal(report.gate.status, "INCOMPLETE");
  assert.ok(report.gate.reasons.join(" ").includes("Head SHA changed"));
});
