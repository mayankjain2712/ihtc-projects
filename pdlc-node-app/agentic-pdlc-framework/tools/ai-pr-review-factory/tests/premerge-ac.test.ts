import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/gate.ts";
import { defaultConfig } from "../src/factory.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import type { Agent, AgentResult, ReviewInput } from "../src/types.ts";
import { proveCriterion } from "../src/proof.ts";
import { CHECKS, input } from "./helpers.ts";

const config = await defaultConfig();
const usage = { inputTokens: 1, outputTokens: 1, costUsd: 0 };
const done = (agent: Agent): AgentResult => ({ agent, model: "m", status: "COMPLETE", findings: [], gaps: [], durationMs: 1, usage, attempts: [] });
const everyone = () => config.agents.map(done);
const gate = (i: ReviewInput, policy = DEFAULT_POLICY) => evaluate({ input: i, policy, config, results: everyone(), engineGaps: [], flags: {} });


const AC = "IHTC-9-AC-1";
const testDiff = (body: string) => "diff --git a/tests/a.test.js b/tests/a.test.js\n--- /dev/null\n+++ b/tests/a.test.js\n@@ -0,0 +1,9 @@\n" +
  body.split("\n").map(l => "+" + l).join("\n") + "\n";
const withTest = (body: string, extra: Partial<ReviewInput> = {}): ReviewInput =>
  ({ ...input, requirements: AC + " fields filter", diff: input.diff + testDiff(body), checks: CHECKS, ...extra });
const GOOD = `test('${AC} filters fields', () => {\n  assert.deepEqual(pick(a, ['x']), {x: 1})\n})`;


test("AC proof: an enabled test with an assertion, whose CI run passed for this head, is proof", () => {
  assert.equal(gate(withTest(GOOD)).status, "PASS");
});

test("AC proof: a test that is skipped, has no assertion, or names another criterion is not proof", () => {
  const bad: Record<string, string> = {
    skipped: GOOD.replace("test(", "test.skip("),
    todo: GOOD.replace("test(", "test.todo("),
    "skip option": GOOD.replace("', () =>", "', { skip: true }, () =>"),
    "no assertion": `test('${AC} filters fields', () => {\n  pick(a, ['x'])\n})`,
    "assertion only in a comment": `test('${AC} x', () => {\n  // assert.ok(1)\n})`,
    "other criterion": GOOD.replace(AC, "IHTC-9-AC-2")
  };
  for (const [name, body] of Object.entries(bad)) {
    const g = gate(withTest(body));
    assert.equal(g.status, "INCOMPLETE", name);
    assert.match(g.reasons.join(), /acceptance-test-mapping/, name);
  }
  assert.equal(proveCriterion([{ file: "t.js", text: GOOD }], AC).verified, true);
});

test("AC proof: a passing-looking test is not proof unless CI executed it for this exact head", () => {
  assert.equal(gate(withTest(GOOD, { checks: { ...CHECKS, tests: "UNKNOWN" } })).status, "INCOMPLETE");
  const stale = { revision: "old", base: "b", ids: { tests: 1, lint: 2, sast: 3 }, coverage: null };
  const g = gate(withTest(GOOD, { ci: stale }));
  assert.equal(g.status, "INCOMPLETE");
  assert.match(g.reasons.join(), /Stale CI evidence|acceptance-test-mapping/);
  assert.equal(gate(withTest(GOOD, { expectedRevision: "newer-head" })).status, "INCOMPLETE");
  assert.equal(gate(withTest(GOOD, { checks: { ...CHECKS, tests: "FAIL" } })).status, "FAIL");
});

test("AC proof: the head file wins over the diff, so a skipped test cannot hide behind an added line", () => {
  const skippedAtHead = [{ file: "tests/a.test.js", text: GOOD.replace("test(", "test.skip(") }];
  assert.equal(gate(withTest(GOOD, { headTests: skippedAtHead })).status, "INCOMPLETE");
  assert.equal(gate(withTest(GOOD, { headTests: [{ file: "tests/a.test.js", text: GOOD }] })).status, "PASS");
});

test("AC proof: an existing base test that mentions the id does not prove the new head", () => {
  const g = evaluate({ input: { ...input, requirements: AC + " x", checks: CHECKS }, policy: DEFAULT_POLICY, config, results: everyone(), engineGaps: [], flags: {},
    extraTestText: `test('${AC}', () => { assert.ok(1) })` });
  assert.equal(g.status, "INCOMPLETE");
});

