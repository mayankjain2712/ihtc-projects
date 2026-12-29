import test from "node:test";
import assert from "node:assert/strict";
import { defaultConfig, review } from "../src/factory.ts";
import { memoryReader } from "../src/collector.ts";
import { dir, input, scripted } from "./helpers.ts";

const config = await defaultConfig();
const file = "tests/a.test.js";
const text = "test('IHTC-9-AC-1 works', () => {\n  assert.ok(1)\n})";
const diff = input.diff + `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -0,0 +1,3 @@\n+${text.replaceAll("\n", "\n+")}\n`;
const pr = { ...input, diff, requirements: "IHTC-9-AC-1 works", headStatus: "fetched" as const };
const largeHead = text + "\n// " + "x".repeat(config.maxInputBytes);

for (const compact of [true, false]) {
  test(`large head tests prove criteria outside the PR and prompt budgets (compact=${compact})`, async () => {
    const { provider, calls } = scripted();
    const headReader = memoryReader({ [file]: largeHead }, pr.revision);
    const report = await review(pr, { provider: { ...provider, compact }, headReader, runDir: await dir() });
    assert.equal(report.gate.status, "PASS");
    assert.equal(calls.length, config.agents.length);
    assert.ok(calls.every(c => Buffer.byteLength(c.context) <= config.maxInputBytes && !c.context.includes("headTests")));
  });
}

test("caller head tests cannot supply missing proof or inflate the input", async () => {
  const forged = { ...pr, headTests: [{ file, text: largeHead }] };
  const report = await review(forged, { provider: scripted().provider, runDir: await dir() });
  assert.equal(report.gate.status, "INCOMPLETE");
});

test("an empty integrity message cannot mask a mismatched head revision", async () => {
  const { provider, calls } = scripted();
  const headReader = memoryReader({ [file]: text }, "other");
  const report = await review({ ...pr, integrityError: "" }, { provider, headReader, runDir: await dir() });
  assert.equal(report.gate.status, "INCOMPLETE");
  assert.match(report.gate.reasons.join(), /Head reader is bound to other/);
  assert.equal(calls.length, 0);
});

test("oversized PR input is rejected before reading head tests or calling a provider", async () => {
  const { provider, calls } = scripted();
  const headReader = memoryReader({}, pr.revision);
  headReader.read = () => assert.fail("unexpected head read");
  const oversized = { ...pr, requirements: "x".repeat(config.maxInputBytes) };
  await assert.rejects(review(oversized, { provider, headReader, runDir: await dir() }), /Input exceeds/);
  assert.equal(calls.length, 0);
});
